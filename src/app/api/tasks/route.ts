import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { findDuplicateTask } from '@/lib/domain/calculations';

const createTaskSchema = z.object({
  title: z.string().min(1, 'Task title is required').max(240),
  description: z.string().max(4000).optional().default(''),
  status: z.enum(['todo', 'in_progress', 'done']).optional().default('todo'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
  due_date: z.string().nullable().optional().default(null),
  start_date: z.string().nullable().optional().default(null),
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional().default(null),
  end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional().default(null),
  is_top_three: z.boolean().optional().default(false),
  project_id: z.string().nullable().optional().default(null),
  goal_id: z.string().nullable().optional().default(null),
  subject_id: z.string().nullable().optional().default(null),
  chapter_id: z.string().nullable().optional().default(null),
  topic_id: z.string().nullable().optional().default(null),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional().default('none'),
  reminder_at: z.string().nullable().optional().default(null),
  estimated_minutes: z.number().int().positive().nullable().optional().default(null),
  subtasks: z.array(z.string().min(1).max(200)).optional().default([]),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [tasks, subtasks] = await Promise.all([
    repo.list('tasks', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('task_subtasks', auth.user.id, { orderBy: 'sort_order', ascending: true }),
  ]);

  const enriched = tasks.map((task) => ({
    ...task,
    subtasks: subtasks.filter((s) => s.task_id === task.id),
  }));

  return NextResponse.json({ tasks: enriched });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid task input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.list('tasks', auth.user.id);
  const duplicate = findDuplicateTask(existing, parsed.data.title, parsed.data.due_date);
  if (duplicate) {
    return NextResponse.json(
      { error: `An open task named "${duplicate.title}" already exists for that due date.` },
      { status: 409 }
    );
  }

  const { subtasks: subtaskTitles, ...taskFields } = parsed.data;
  const created = await repo.insert('tasks', auth.user.id, {
    ...taskFields,
    title: taskFields.title.trim(),
    actual_minutes: null,
    completed_at: taskFields.status === 'done' ? new Date().toISOString() : null,
  });

  const createdSubtasks = await repo.insertMany(
    'task_subtasks',
    auth.user.id,
    subtaskTitles.map((title, idx) => ({
      task_id: created.id,
      title: title.trim(),
      completed: false,
      sort_order: idx,
    }))
  );

  return NextResponse.json(
    { task: { ...created, subtasks: createdSubtasks } },
    { status: 201 }
  );
}
