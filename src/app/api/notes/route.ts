import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createNoteSchema = z.object({
  title: z.string().min(1, 'Note title is required').max(240),
  content: z.string().max(50000).optional().default(''),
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
    .optional()
    .default('general'),
  folder: z.string().max(100).optional().default('General'),
  tags: z.array(z.string()).optional().default([]),
  is_pinned: z.boolean().optional().default(false),
  url: z.string().max(500).optional().default(''),
  project_id: z.string().nullable().optional().default(null),
  contact_id: z.string().nullable().optional().default(null),
  goal_id: z.string().nullable().optional().default(null),
  subject_id: z.string().nullable().optional().default(null),
  chapter_id: z.string().nullable().optional().default(null),
  topic_id: z.string().nullable().optional().default(null),
});

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim().toLowerCase() || '';
  const type = searchParams.get('type') || '';
  const limitRaw = searchParams.get('limit');
  const offsetRaw = searchParams.get('offset');
  const limit = limitRaw ? Math.min(500, Math.max(1, Number.parseInt(limitRaw, 10) || 100)) : null;
  const offset = offsetRaw ? Math.max(0, Number.parseInt(offsetRaw, 10) || 0) : 0;

  const repo = getRepository();
  let notes = await repo.list('notes', auth.user.id, {
    orderBy: 'updated_at',
    ascending: false,
  });

  if (type) {
    notes = notes.filter((n) => n.record_type === type);
  }
  if (q) {
    notes = notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  const page = limit !== null ? notes.slice(offset, offset + limit) : notes;
  return NextResponse.json({
    notes: page,
    total: notes.length,
    limit,
    offset,
    hasMore: limit !== null ? offset + page.length < notes.length : false,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid note input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const created = await repo.insert('notes', auth.user.id, {
    ...parsed.data,
    title: parsed.data.title.trim(),
  });
  return NextResponse.json({ note: created }, { status: 201 });
}
