import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const createInteractionSchema = z.object({
  contact_id: z.string().min(1),
  type: z.enum(['meeting', 'call', 'message', 'email', 'event', 'startup_visit', 'other']),
  interaction_date: z.string().optional(),
  summary: z.string().min(1, 'Interaction summary is required').max(2000),
  follow_up_date: z.string().nullable().optional().default(null),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createInteractionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid interaction input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const contact = await repo.getById('contacts', auth.user.id, parsed.data.contact_id);
  if (!contact) {
    return NextResponse.json({ error: 'Contact not found.' }, { status: 404 });
  }

  const interactionAt = parsed.data.interaction_date || new Date().toISOString();
  const created = await repo.insert('interactions', auth.user.id, {
    contact_id: parsed.data.contact_id,
    type: parsed.data.type,
    interaction_date: interactionAt,
    summary: parsed.data.summary.trim(),
    follow_up_date: parsed.data.follow_up_date,
  });

  await repo.update('contacts', auth.user.id, contact.id, {
    last_interaction_at: interactionAt,
    ...(parsed.data.follow_up_date
      ? { next_follow_up_date: parsed.data.follow_up_date }
      : {}),
  });

  return NextResponse.json({ interaction: created }, { status: 201 });
}
