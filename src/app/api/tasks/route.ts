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
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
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

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get('limit');
  const offsetRaw = url.searchParams.get('offset');
  const limit = limitRaw ? Math.min(500, Math.max(1, Number.parseInt(limitRaw, 10) || 100)) : null;
  const offset = offsetRaw ? Math.max(0, Number.parseInt(offsetRaw, 10) || 0) : 0;

  const repo = getRepository();
  const [tasks, subtasks, totalCount] = await Promise.all([
    repo.list('tasks', auth.user.id, {
      orderBy: 'created_at',
      ascending: false,
      ...(limit !== null ? { limit, offset } : {}),
    }),
    repo.list('task_subtasks', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    limit !== null && repo.count ? repo.count('tasks', auth.user.id) : Promise.resolve(null),
  ]);

  const subtasksByTask = new Map<string, typeof subtasks>();
  for (const s of subtasks) {
    const arr = subtasksByTask.get(s.task_id);
    if (arr) arr.push(s);
    else subtasksByTask.set(s.task_id, [s]);
  }

  const enriched = tasks.map((task) => ({
    ...task,
    subtasks: subtasksByTask.get(task.id) || [],
  }));
  const total = totalCount ?? enriched.length;

  return NextResponse.json({
    tasks: enriched,
    total,
    limit,
    offset,
    hasMore: limit !== null ? offset + enriched.length < total : false,
  });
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
