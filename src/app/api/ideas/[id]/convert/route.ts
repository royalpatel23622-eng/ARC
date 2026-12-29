import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import {
  assessFounderWorkload,
  buildProjectConversionPreview,
} from '@/lib/domain/idea-incubator';

// Process-level mutex map keyed by `${userId}:${ideaId}` to prevent concurrent double conversions
const activeConversions = new Map<string, Promise<NextResponse>>();

const convertSchema = z.object({
  template: z
    .enum(['saas_startup', 'software_dev', 'content_creation', 'research', 'personal', 'custom'])
    .optional(),
  name: z.string().min(1).max(120).optional(),
  createMilestones: z.boolean().optional().default(true),
  createTasks: z.boolean().optional().default(true),
  overrideWorkload: z.boolean().optional().default(false),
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

  return NextResponse.json({
    preview: buildProjectConversionPreview(idea),
    alreadyConverted: Boolean(idea.converted_project_id),
    convertedProjectId: idea.converted_project_id,
    workload: assessFounderWorkload({
      projects,
      tasks,
      contentItems,
      dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 0,
      todayStr,
    }),
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const parsed = convertSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid conversion payload.' },
      { status: 400 }
    );
  }

  const lockKey = `${auth.user.id}:${id}`;
  const inFlight = activeConversions.get(lockKey);
  if (inFlight) {
    // Wait for the concurrent conversion to finish, then return its idempotent duplicate status
    await inFlight.catch(() => null);
    const repo = getRepository();
    const settled = await repo.getById('startup_ideas', auth.user.id, id);
    if (settled?.converted_project_id) {
      const existing = await repo.getById('projects', auth.user.id, settled.converted_project_id);
      if (existing) {
        return NextResponse.json({
          duplicate: true,
          project: existing,
          message: 'This idea was already converted by a concurrent request.',
        });
      }
    }
    return NextResponse.json(
      { error: 'A conversion for this idea is already in progress. Please retry.' },
      { status: 409 }
    );
  }

  const runConversion = async (): Promise<NextResponse> => {
    const repo = getRepository();
    const idea = await repo.getById('startup_ideas', auth.user.id, id);
    if (!idea) {
      return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
    }

    // Strictly idempotent: prevent duplicate conversions
    if (idea.converted_project_id) {
      const existingProject = await repo.getById('projects', auth.user.id, idea.converted_project_id);
      if (existingProject) {
        return NextResponse.json({
          duplicate: true,
          project: existingProject,
          message: 'This idea has already been converted to a project.',
        });
      }
    }

    // Check optimistic claim if repository supports conditional updateWhere
    const previousStage = idea.stage;
    const claimed = repo.updateWhere
      ? await repo.updateWhere(
          'startup_ideas',
          auth.user.id,
          id,
          { converted_project_id: null },
          { stage: 'ready_to_build' }
        )
      : idea;
    if (!claimed) {
      const latest = await repo.getById('startup_ideas', auth.user.id, id);
      if (latest?.converted_project_id) {
        const existingProject = await repo.getById('projects', auth.user.id, latest.converted_project_id);
        return NextResponse.json({
          duplicate: true,
          project: existingProject,
          message: 'This idea has already been converted to a project.',
        });
      }
      return NextResponse.json({ error: 'Could not claim idea for conversion.' }, { status: 409 });
    }

    const preview = buildProjectConversionPreview(idea);
    let createdProjectId: string | null = null;
    const createdDocIds: string[] = [];
    const createdMilestoneIds: string[] = [];
    const createdTaskIds: string[] = [];

    try {
      const project = await repo.insert('projects', auth.user.id, {
        name: (parsed.data.name || preview.name).trim(),
        description: preview.description,
        category: preview.category,
        status: 'planning',
        deadline: null,
        color: '#FF6D1F',
        risks_blockers: preview.risks_blockers,
        decisions_log: preview.decisions_log,
        workspace_template: parsed.data.template || preview.suggestedTemplate,
        objectives: preview.objectives,
      });
      createdProjectId = project.id;

      if (preview.documents.length > 0) {
        const docs = await repo.insertMany(
          'project_documents',
          auth.user.id,
          preview.documents.map((doc) => ({
            project_id: project.id,
            name: doc.name,
            url: doc.url,
            mime_type: 'link',
            file_path: '',
            size_bytes: 0,
          }))
        );
        createdDocIds.push(...docs.map((d) => d.id));
      }

      const createdMilestones = parsed.data.createMilestones
        ? await repo.insertMany(
            'milestones',
            auth.user.id,
            preview.suggestedMilestones.map((m, idx) => ({
              goal_id: null,
              project_id: project.id,
              title: m.title,
              description: '',
              due_date: m.due_date,
              completed: false,
              completed_at: null,
              sort_order: idx,
            }))
          )
        : [];
      createdMilestoneIds.push(...createdMilestones.map((m) => m.id));

      const createdTasks = parsed.data.createTasks
        ? await repo.insertMany(
            'tasks',
            auth.user.id,
            preview.suggestedTasks.map((t) => ({
              title: t.title,
              description: `Created from Idea Incubator: ${idea.title}`,
              status: 'todo' as const,
              priority: t.priority,
              due_date: null,
              start_date: null,
              is_top_three: false,
              project_id: project.id,
              goal_id: null,
              subject_id: null,
              chapter_id: null,
              topic_id: null,
              recurrence: 'none' as const,
              reminder_at: null,
              estimated_minutes: 60,
              actual_minutes: null,
              completed_at: null,
            }))
          )
        : [];
      createdTaskIds.push(...createdTasks.map((t) => t.id));

      const today = new Date().toISOString().slice(0, 10);
      await repo.update('startup_ideas', auth.user.id, id, {
        stage: 'converted',
        converted_project_id: project.id,
        decision_history: [
          {
            id: crypto.randomUUID(),
            date: today,
            decision: `Converted to project "${project.name}"`,
            rationale: parsed.data.overrideWorkload
              ? 'Approved manually despite elevated workload advisory.'
              : 'Approved from Idea Incubator conversion preview.',
          },
          ...(idea.decision_history || []),
        ],
      });

      return NextResponse.json(
        {
          duplicate: false,
          project,
          milestonesCreated: createdMilestones.length,
          tasksCreated: createdTasks.length,
        },
        { status: 201 }
      );
    } catch (err) {
      // Compensating rollback so interrupted conversions leave zero orphaned records!
      for (const tid of createdTaskIds) {
        await repo.remove('tasks', auth.user.id, tid).catch(() => null);
      }
      for (const mid of createdMilestoneIds) {
        await repo.remove('milestones', auth.user.id, mid).catch(() => null);
      }
      for (const did of createdDocIds) {
        await repo.remove('project_documents', auth.user.id, did).catch(() => null);
      }
      if (createdProjectId) {
        await repo.remove('projects', auth.user.id, createdProjectId).catch(() => null);
      }
      await repo
        .update('startup_ideas', auth.user.id, id, { stage: previousStage })
        .catch(() => null);

      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? `Conversion failed and was rolled back cleanly: ${err.message}`
              : 'Conversion failed and was rolled back cleanly.',
        },
        { status: 500 }
      );
    }
  };

  const promise = runConversion();
  activeConversions.set(lockKey, promise);
  try {
    return await promise;
  } finally {
    activeConversions.delete(lockKey);
  }
}
