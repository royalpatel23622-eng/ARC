import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { calculateGoalProgress } from '@/lib/domain/calculations';

const createGoalSchema = z.object({
  title: z.string().min(1, 'Goal title is required').max(200),
  description: z.string().max(2000).optional().default(''),
  category: z.string().max(80).optional().default('Personal'),
  target_date: z.string().nullable().optional().default(null),
  status: z.enum(['active', 'completed', 'paused', 'archived']).optional().default('active'),
  progress_override: z.number().int().min(0).max(100).nullable().optional().default(null),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [goals, milestones, tasks] = await Promise.all([
    repo.list('goals', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('milestones', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('tasks', auth.user.id),
  ]);

  const enriched = goals.map((goal) => ({
    ...goal,
    progress: calculateGoalProgress(goal.id, goal.progress_override, milestones, tasks),
    milestones: milestones.filter((m) => m.goal_id === goal.id),
    linkedTasksCount: tasks.filter((t) => t.goal_id === goal.id).length,
  }));

  return NextResponse.json({ goals: enriched });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createGoalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid goal input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const created = await repo.insert('goals', auth.user.id, {
    ...parsed.data,
    title: parsed.data.title.trim(),
  });
  return NextResponse.json({ goal: created }, { status: 201 });
}
