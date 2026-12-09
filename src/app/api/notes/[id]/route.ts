import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const updateNoteSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  content: z.string().max(50000).optional(),
  record_type: z
    .enum([
      'general',
      'business_idea',
      'technical',
      'book',
      'founder_lesson',
      'decision',
      'mistake',
      'observation',
      'bookmark',
      'study_note',
      'formula',
    ])
    .optional(),
  folder: z.string().max(100).optional(),
  tags: z.array(z.string()).optional(),
  is_pinned: z.boolean().optional(),
  url: z.string().max(500).optional(),
  project_id: z.string().nullable().optional(),
  contact_id: z.string().nullable().optional(),
  goal_id: z.string().nullable().optional(),
  subject_id: z.string().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid note update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const updated = await repo.update('notes', auth.user.id, id, parsed.data);
  if (!updated) return NextResponse.json({ error: 'Note not found.' }, { status: 404 });
  return NextResponse.json({ note: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('notes', auth.user.id, id);
  if (!ok) return NextResponse.json({ error: 'Note not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
