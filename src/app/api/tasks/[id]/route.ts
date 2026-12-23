import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { calculateNextRecurrenceDate, getTodayDateStr } from '@/lib/domain/calculations';

const updateTaskSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  description: z.string().max(4000).optional(),
  status: z.enum(['todo', 'in_progress', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  due_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  is_top_three: z.boolean().optional(),
  project_id: z.string().nullable().optional(),
  goal_id: z.string().nullable().optional(),
  subject_id: z.string().nullable().optional(),
  chapter_id: z.string().nullable().optional(),
  topic_id: z.string().nullable().optional(),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
  reminder_at: z.string().nullable().optional(),
  estimated_minutes: z.number().int().positive().nullable().optional(),
  actual_minutes: z.number().int().nonnegative().nullable().optional(),
  add_subtask: z.string().min(1).max(200).optional(),
  toggle_subtask_id: z.string().optional(),
  delete_subtask_id: z.string().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid update payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.getById('tasks', auth.user.id, id);
  if (!existing) {
    return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
  }

  const { add_subtask, toggle_subtask_id, delete_subtask_id, ...patch } = parsed.data;

  if (add_subtask) {
    const currentSubtasks = await repo.list('task_subtasks', auth.user.id, {
      eq: { task_id: id },
    });
    await repo.insert('task_subtasks', auth.user.id, {
      task_id: id,
      title: add_subtask.trim(),
      completed: false,
      sort_order: currentSubtasks.length,
    });
  }

  if (toggle_subtask_id) {
    const sub = await repo.getById('task_subtasks', auth.user.id, toggle_subtask_id);
    if (sub && sub.task_id === id) {
      await repo.update('task_subtasks', auth.user.id, sub.id, {
        completed: !sub.completed,
      });
    }
  }

  if (delete_subtask_id) {
    const sub = await repo.getById('task_subtasks', auth.user.id, delete_subtask_id);
    if (sub && sub.task_id === id) {
      await repo.remove('task_subtasks', auth.user.id, sub.id);
    }
  }

  let completedAt = existing.completed_at;
  if (patch.status === 'done' && existing.status !== 'done') {
    completedAt = new Date().toISOString();
  } else if (patch.status && patch.status !== 'done') {
    completedAt = null;
  }

  const updated = await repo.update('tasks', auth.user.id, id, {
    ...patch,
    completed_at: completedAt,
  });

  // Spawn next recurring task when transitioning to done
  let spawnedTask = null;
  if (
    patch.status === 'done' &&
    existing.status !== 'done' &&
    existing.recurrence !== 'none'
  ) {
    const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
    const todayStr = getTodayDateStr(profile.timezone);
    const nextDue = calculateNextRecurrenceDate(
      existing.due_date,
      existing.recurrence,
      todayStr
    );
    spawnedTask = await repo.insert('tasks', auth.user.id, {
      title: existing.title,
      description: existing.description,
      status: 'todo',
      priority: existing.priority,
      due_date: nextDue,
      start_date: null,
      is_top_three: false,
      project_id: existing.project_id,
      goal_id: existing.goal_id,
      subject_id: existing.subject_id,
      chapter_id: existing.chapter_id,
      topic_id: existing.topic_id,
      recurrence: existing.recurrence,
      reminder_at: null,
      estimated_minutes: existing.estimated_minutes,
      actual_minutes: null,
      completed_at: null,
    });
  }

  const subtasks = await repo.list('task_subtasks', auth.user.id, {
    eq: { task_id: id },
    orderBy: 'sort_order',
    ascending: true,
  });

  return NextResponse.json({
    task: updated ? { ...updated, subtasks } : null,
    spawnedTask,
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const removed = await repo.remove('tasks', auth.user.id, id);
  if (!removed) {
    return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
