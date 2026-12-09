import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createMilestoneSchema = z.object({
  title: z.string().min(1, 'Milestone title is required').max(200),
  description: z.string().max(1000).optional().default(''),
  goal_id: z.string().nullable().optional().default(null),
  project_id: z.string().nullable().optional().default(null),
  due_date: z.string().nullable().optional().default(null),
});

const patchMilestoneSchema = z.object({
  id: z.string().min(1),
  completed: z.boolean().optional(),
  title: z.string().min(1).max(200).optional(),
  due_date: z.string().nullable().optional(),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createMilestoneSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid milestone input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.list('milestones', auth.user.id);
  const created = await repo.insert('milestones', auth.user.id, {
    ...parsed.data,
    title: parsed.data.title.trim(),
    completed: false,
    completed_at: null,
    sort_order: existing.length,
  });

  return NextResponse.json({ milestone: created }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = patchMilestoneSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid milestone update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const { id, ...rest } = parsed.data;
  const patch: Record<string, unknown> = { ...rest };
  if (typeof rest.completed === 'boolean') {
    patch.completed_at = rest.completed ? new Date().toISOString() : null;
  }

  const updated = await repo.update('milestones', auth.user.id, id, patch);
  if (!updated) {
    return NextResponse.json({ error: 'Milestone not found.' }, { status: 404 });
  }
  return NextResponse.json({ milestone: updated });
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  }
  const repo = getRepository();
  const ok = await repo.remove('milestones', auth.user.id, id);
  if (!ok) {
    return NextResponse.json({ error: 'Milestone not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
