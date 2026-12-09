import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const updateContentSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  series: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  stage: z
    .enum([
      'idea',
      'research',
      'outreach',
      'confirmed',
      'scheduled',
      'recorded',
      'editing',
      'ready',
      'published',
    ])
    .optional(),
  description: z.string().max(4000).optional(),
  research_notes: z.string().max(8000).optional(),
  interview_questions: z.array(z.string()).optional(),
  guest_contact_id: z.string().nullable().optional(),
  guest_name: z.string().max(140).optional(),
  guest_company: z.string().max(140).optional(),
  recording_date: z.string().nullable().optional(),
  shoot_checklist: z
    .array(z.object({ id: z.string(), label: z.string(), done: z.boolean() }))
    .optional(),
  editing_status: z.string().max(60).optional(),
  thumbnail_status: z.string().max(60).optional(),
  publish_date: z.string().nullable().optional(),
  youtube_url: z.string().max(400).optional(),
  shorts_notes: z.string().max(2000).optional(),
  views_count: z.number().int().nonnegative().nullable().optional(),
  likes_count: z.number().int().nonnegative().nullable().optional(),
  comments_count: z.number().int().nonnegative().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateContentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid content update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const updated = await repo.update('content_items', auth.user.id, id, parsed.data);
  if (!updated) return NextResponse.json({ error: 'Content item not found.' }, { status: 404 });
  return NextResponse.json({ item: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('content_items', auth.user.id, id);
  if (!ok) return NextResponse.json({ error: 'Content item not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
