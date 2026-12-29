import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import {
  assessFounderWorkload,
  canTransitionIdeaStage,
  evaluateIdea,
} from '@/lib/domain/idea-incubator';

const stageEnum = z.enum([
  'captured',
  'research',
  'validation',
  'evaluation',
  'ready_to_build',
  'converted',
  'parked',
  'rejected',
  'archived',
]);

const patchIdeaSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  summary: z.string().max(2000).optional(),
  category: z.string().max(80).optional(),
  stage: stageEnum.optional(),
  problem_statement: z.string().max(4000).optional(),
  proposed_solution: z.string().max(4000).optional(),
  target_audience: z.string().max(2000).optional(),
  market_research: z.string().max(8000).optional(),
  competitor_analysis: z.string().max(8000).optional(),
  unique_value_prop: z.string().max(2000).optional(),
  business_model: z.string().max(4000).optional(),
  technical_requirements: z.string().max(4000).optional(),
  estimated_resources: z.string().max(2000).optional(),
  estimated_cost: z.number().nonnegative().nullable().optional(),
  estimated_hours: z.number().nonnegative().nullable().optional(),
  risks_assumptions: z.string().max(4000).optional(),
  mvp_scope: z.string().max(4000).optional(),
  priority_override: z.enum(['high', 'medium', 'low']).nullable().optional(),
  evaluation_weights: z.record(z.string(), z.number().min(0).max(100)).nullable().optional(),
  score_overrides: z.record(z.string(), z.number().min(0).max(10).nullable()).nullable().optional(),
  add_experiment: z
    .object({
      type: z.enum([
        'interview',
        'survey',
        'landing_page',
        'prototype',
        'demand_test',
        'pricing',
        'competitor_comparison',
      ]),
      title: z.string().min(1).max(200),
      hypothesis: z.string().max(1000).default(''),
      success_criteria: z.string().max(1000).default(''),
      deadline: z.string().nullable().default(null),
    })
    .optional(),
  update_experiment: z
    .object({
      id: z.string().min(1),
      findings: z.string().max(2000).optional(),
      outcome: z.enum(['pending', 'validated', 'invalidated', 'inconclusive']).optional(),
      linked_task_id: z.string().nullable().optional(),
    })
    .optional(),
  add_feedback: z
    .object({
      source: z.string().min(1).max(160),
      quote: z.string().min(1).max(2000),
      sentiment: z.enum(['positive', 'neutral', 'negative']),
    })
    .optional(),
  add_decision: z
    .object({
      decision: z.string().min(1).max(240),
      rationale: z.string().max(2000).default(''),
    })
    .optional(),
  add_document: z
    .object({
      name: z.string().min(1).max(200),
      url: z.string().min(1).max(1000),
    })
    .optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');

  const idea = await repo.getById('startup_ideas', auth.user.id, id);
  if (!idea) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }

  const [projects, tasks, contentItems] = await Promise.all([
    repo.list('projects', auth.user.id),
    repo.list('tasks', auth.user.id),
    repo.list('content_items', auth.user.id).catch(() => []),
  ]);

  const linkedTaskSet = new Set(idea.linked_task_ids || []);
  const linkedTasks = tasks.filter((t) => linkedTaskSet.has(t.id));
  const convertedProject = idea.converted_project_id
    ? projects.find((p) => p.id === idea.converted_project_id) || null
    : null;

  return NextResponse.json({
    idea,
    evaluation: evaluateIdea(idea, projects),
    workload: assessFounderWorkload({
      projects,
      tasks,
      contentItems,
      dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 0,
      todayStr,
    }),
    linkedTasks,
    convertedProject,
    activeProjects: projects.filter((p) => p.status !== 'archived'),
    todayStr,
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = patchIdeaSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid idea update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.getById('startup_ideas', auth.user.id, id);
  if (!existing) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }

  const { add_experiment, update_experiment, add_feedback, add_decision, add_document, ...rest } =
    parsed.data;

  if (rest.stage && !canTransitionIdeaStage(existing.stage, rest.stage)) {
    return NextResponse.json(
      { error: `Cannot transition idea from "${existing.stage}" back to "${rest.stage}".` },
      { status: 409 }
    );
  }

  const patch: Record<string, unknown> = { ...rest };
  const now = new Date().toISOString();

  if (add_experiment) {
    patch.experiments = [
      {
        id: crypto.randomUUID(),
        ...add_experiment,
        findings: '',
        outcome: 'pending',
        linked_task_id: null,
        created_at: now,
      },
      ...(existing.experiments || []),
    ];
  }

  if (update_experiment) {
    patch.experiments = (existing.experiments || []).map((exp) =>
      exp.id === update_experiment.id
        ? {
            ...exp,
            ...(update_experiment.findings !== undefined ? { findings: update_experiment.findings } : {}),
            ...(update_experiment.outcome !== undefined ? { outcome: update_experiment.outcome } : {}),
            ...(update_experiment.linked_task_id !== undefined
              ? { linked_task_id: update_experiment.linked_task_id }
              : {}),
          }
        : exp
    );
  }

  if (add_feedback) {
    patch.feedback = [
      { id: crypto.randomUUID(), ...add_feedback, created_at: now },
      ...(existing.feedback || []),
    ];
  }

  if (add_decision) {
    patch.decision_history = [
      {
        id: crypto.randomUUID(),
        date: now.slice(0, 10),
        decision: add_decision.decision.trim(),
        rationale: add_decision.rationale.trim(),
      },
      ...(existing.decision_history || []),
    ];
  }

  if (add_document) {
    patch.linked_document_urls = [
      { name: add_document.name.trim(), url: add_document.url.trim() },
      ...(existing.linked_document_urls || []),
    ];
  }

  const updated = await repo.update('startup_ideas', auth.user.id, id, patch);
  return NextResponse.json({ idea: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('startup_ideas', auth.user.id, id);
  if (!ok) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
