import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import {
  assessFounderWorkload,
  evaluateIdea,
  extractIdeaDraftFromText,
} from '@/lib/domain/idea-incubator';

const createIdeaSchema = z.object({
  raw_text: z.string().min(1).max(4000).optional(),
  title: z.string().min(1).max(160).optional(),
  original_idea: z.string().min(1).max(4000).optional(),
  summary: z.string().max(2000).optional(),
  category: z.string().max(80).optional(),
  stage: z
    .enum([
      'captured',
      'research',
      'validation',
      'evaluation',
      'ready_to_build',
      'converted',
      'parked',
      'rejected',
      'archived',
    ])
    .optional(),
  problem_statement: z.string().max(4000).optional(),
  target_audience: z.string().max(2000).optional(),
  capture_source: z.string().max(60).optional(),
});

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const stage = url.searchParams.get('stage') || '';
  const category = url.searchParams.get('category') || '';
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const sort = url.searchParams.get('sort') || 'updated';
  const limitRaw = url.searchParams.get('limit');
  const offsetRaw = url.searchParams.get('offset');
  const limit = limitRaw ? Math.min(200, Math.max(1, Number.parseInt(limitRaw, 10) || 50)) : null;
  const offset = offsetRaw ? Math.max(0, Number.parseInt(offsetRaw, 10) || 0) : 0;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');

  const [ideas, projects, tasks, contentItems] = await Promise.all([
    repo.list('startup_ideas', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('projects', auth.user.id),
    repo.list('tasks', auth.user.id),
    repo.list('content_items', auth.user.id).catch(() => []),
  ]);

  const workload = assessFounderWorkload({
    projects,
    tasks,
    contentItems,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 0,
    todayStr,
  });

  const stageCounts: Record<string, number> = {};
  const categories = new Set<string>();
  const enrichedAll = ideas.map((idea) => {
    stageCounts[idea.stage] = (stageCounts[idea.stage] || 0) + 1;
    if (idea.category) categories.add(idea.category);
    return {
      ...idea,
      evaluation: evaluateIdea(idea, projects),
    };
  });

  let filtered = enrichedAll;
  if (stage && stage !== 'all') {
    filtered = filtered.filter((i) => i.stage === stage);
  }
  if (category && category !== 'all') {
    filtered = filtered.filter((i) => i.category.toLowerCase() === category.toLowerCase());
  }
  if (q) {
    filtered = filtered.filter((i) =>
      `${i.title} ${i.summary} ${i.original_idea} ${i.category} ${i.problem_statement} ${i.target_audience}`
        .toLowerCase()
        .includes(q)
    );
  }

  if (sort === 'score') {
    filtered = [...filtered].sort((a, b) => b.evaluation.overallScore - a.evaluation.overallScore);
  } else if (sort === 'confidence') {
    filtered = [...filtered].sort(
      (a, b) => b.evaluation.evidenceQualityPercent - a.evaluation.evidenceQualityPercent
    );
  } else if (sort === 'newest') {
    filtered = [...filtered].sort((a, b) => b.created_at.localeCompare(a.created_at));
  } else {
    filtered = [...filtered].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  const upcomingValidations = ideas
    .flatMap((idea) =>
      (idea.experiments || [])
        .filter((e) => e.outcome === 'pending' && e.deadline)
        .map((e) => ({
          ideaId: idea.id,
          ideaTitle: idea.title,
          experimentId: e.id,
          title: e.title,
          deadline: e.deadline!,
          overdue: e.deadline! < todayStr,
        }))
    )
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 8);

  const page = limit !== null ? filtered.slice(offset, offset + limit) : filtered;

  return NextResponse.json({
    ideas: page,
    total: filtered.length,
    totalAll: enrichedAll.length,
    limit,
    offset,
    hasMore: limit !== null ? offset + page.length < filtered.length : false,
    stageCounts,
    categories: Array.from(categories).sort(),
    workload,
    upcomingValidations,
    todayStr,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createIdeaSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid idea input.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const seedText = (d.raw_text || d.original_idea || d.title || '').trim();
  if (!seedText) {
    return NextResponse.json({ error: 'Provide an idea description or title.' }, { status: 400 });
  }

  const extracted = extractIdeaDraftFromText(seedText);
  const repo = getRepository();
  const created = await repo.insert('startup_ideas', auth.user.id, {
    title: (d.title || extracted.title).trim(),
    original_idea: d.original_idea || extracted.original_idea,
    summary: (d.summary ?? extracted.summary).trim(),
    category: (d.category || extracted.category).trim(),
    stage: d.stage || 'captured',
    problem_statement: d.problem_statement || '',
    proposed_solution: '',
    target_audience: d.target_audience || '',
    market_research: '',
    competitor_analysis: '',
    unique_value_prop: '',
    business_model: '',
    technical_requirements: '',
    estimated_resources: '',
    estimated_cost: null,
    estimated_hours: null,
    risks_assumptions: '',
    mvp_scope: '',
    experiments: [],
    feedback: [],
    decision_history: [],
    evaluation_weights: null,
    score_overrides: null,
    linked_task_ids: [],
    linked_document_urls: [],
    converted_project_id: null,
    priority_override: null,
    capture_source: d.capture_source || 'manual',
  });

  return NextResponse.json({ idea: created }, { status: 201 });
}
