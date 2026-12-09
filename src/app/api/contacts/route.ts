import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createContactSchema = z.object({
  name: z.string().min(1, 'Contact name is required').max(140),
  photo_url: z.string().max(500).optional().default(''),
  email: z.string().max(160).optional().default(''),
  phone: z.string().max(40).optional().default(''),
  company: z.string().max(120).optional().default(''),
  designation: z.string().max(120).optional().default(''),
  industry: z.string().max(80).optional().default(''),
  location: z.string().max(100).optional().default(''),
  linkedin_url: z.string().max(300).optional().default(''),
  website_url: z.string().max(300).optional().default(''),
  how_we_met: z.string().max(500).optional().default(''),
  category: z.string().max(60).optional().default('Founder'),
  personal_notes: z.string().max(4000).optional().default(''),
  tags: z.array(z.string()).optional().default([]),
  next_follow_up_date: z.string().nullable().optional().default(null),
  project_id: z.string().nullable().optional().default(null),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [contacts, interactions, contentItems] = await Promise.all([
    repo.list('contacts', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('interactions', auth.user.id, { orderBy: 'interaction_date', ascending: false }),
    repo.list('content_items', auth.user.id),
  ]);

  const enriched = contacts.map((contact) => ({
    ...contact,
    interactions: interactions.filter((i) => i.contact_id === contact.id),
    linkedEpisodes: contentItems
      .filter((e) => e.guest_contact_id === contact.id)
      .map((e) => ({ id: e.id, title: e.title, stage: e.stage })),
  }));

  return NextResponse.json({ contacts: enriched });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createContactSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid contact input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const created = await repo.insert('contacts', auth.user.id, {
    ...parsed.data,
    name: parsed.data.name.trim(),
    last_interaction_at: null,
  });

  return NextResponse.json({ contact: created }, { status: 201 });
}
