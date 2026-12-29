import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional().default(''),
  due_date: z.string().nullable().optional().default(null),
  experiment_id: z.string().nullable().optional().default(null),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = createTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid validation task payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const idea = await repo.getById('startup_ideas', auth.user.id, id);
  if (!idea) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }

  const title = parsed.data.title.trim();
  const existingTasks = await repo.list('tasks', auth.user.id);
  const dup = existingTasks.find(
    (t) => t.status !== 'done' && t.title.trim().toLowerCase() === title.toLowerCase()
  );
  if (dup) {
    return NextResponse.json({ duplicate: true, task: dup });
  }

  const created = await repo.insert('tasks', auth.user.id, {
    title,
    description: parsed.data.description || `Validation task for idea: ${idea.title}`,
    status: 'todo',
    priority: 'medium',
    due_date: parsed.data.due_date,
    start_date: null,
    is_top_three: false,
    project_id: idea.converted_project_id || null,
    goal_id: null,
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: 45,
    actual_minutes: null,
    completed_at: null,
  });

  const nextLinked = Array.from(new Set([...(idea.linked_task_ids || []), created.id]));
  const nextExperiments = parsed.data.experiment_id
    ? (idea.experiments || []).map((e) =>
        e.id === parsed.data.experiment_id ? { ...e, linked_task_id: created.id } : e
      )
    : idea.experiments || [];

  await repo.update('startup_ideas', auth.user.id, id, {
    linked_task_ids: nextLinked,
    experiments: nextExperiments,
  });

  return NextResponse.json({ duplicate: false, task: created }, { status: 201 });
}
