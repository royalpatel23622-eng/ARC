import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createContentSchema = z.object({
  title: z.string().min(1, 'Episode or content title is required').max(200),
  series: z.string().max(100).optional().default('Startup Diaries'),
  category: z.string().max(100).optional().default('Founder Interview'),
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
    .optional()
    .default('idea'),
  description: z.string().max(4000).optional().default(''),
  research_notes: z.string().max(8000).optional().default(''),
  interview_questions: z.array(z.string()).optional().default([]),
  guest_contact_id: z.string().nullable().optional().default(null),
  guest_name: z.string().max(140).optional().default(''),
  guest_company: z.string().max(140).optional().default(''),
  guest_links: z.array(z.string()).optional().default([]),
  recording_date: z.string().nullable().optional().default(null),
  publish_date: z.string().nullable().optional().default(null),
  youtube_url: z.string().max(400).optional().default(''),
  shorts_notes: z.string().max(2000).optional().default(''),
  project_id: z.string().nullable().optional().default(null),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [items, contacts] = await Promise.all([
    repo.list('content_items', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('contacts', auth.user.id),
  ]);

  const enriched = items.map((item) => {
    const linkedContact = item.guest_contact_id
      ? contacts.find((c) => c.id === item.guest_contact_id) || null
      : null;
    return {
      ...item,
      linkedContact,
    };
  });

  return NextResponse.json({ items: enriched, contacts });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createContentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid content input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  let guestName = parsed.data.guest_name;
  let guestCompany = parsed.data.guest_company;
  if (parsed.data.guest_contact_id) {
    const contact = await repo.getById('contacts', auth.user.id, parsed.data.guest_contact_id);
    if (contact) {
      if (!guestName) guestName = contact.name;
      if (!guestCompany) guestCompany = contact.company;
    }
  }

  const created = await repo.insert('content_items', auth.user.id, {
    ...parsed.data,
    title: parsed.data.title.trim(),
    guest_name: guestName,
    guest_company: guestCompany,
    shoot_checklist: [
      { id: 'mic', label: 'Audio & lavalier mic check', done: false },
      { id: 'cam', label: 'Camera framing & lighting', done: false },
      { id: 'notes', label: 'Guest research & questions ready', done: false },
      { id: 'broll', label: 'Intro hook & shorts clips planned', done: false },
    ],
    editing_status: 'not_started',
    thumbnail_status: 'not_started',
    views_count: null,
    likes_count: null,
    comments_count: null,
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
