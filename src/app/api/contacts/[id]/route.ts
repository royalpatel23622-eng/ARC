import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';

const updateContactSchema = z.object({
  name: z.string().min(1).max(140).optional(),
  photo_url: z.string().max(500).optional(),
  email: z.string().max(160).optional(),
  phone: z.string().max(40).optional(),
  company: z.string().max(120).optional(),
  designation: z.string().max(120).optional(),
  industry: z.string().max(80).optional(),
  location: z.string().max(100).optional(),
  linkedin_url: z.string().max(300).optional(),
  website_url: z.string().max(300).optional(),
  how_we_met: z.string().max(500).optional(),
  category: z.string().max(60).optional(),
  personal_notes: z.string().max(4000).optional(),
  tags: z.array(z.string()).optional(),
  next_follow_up_date: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateContactSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid contact update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const updated = await repo.update('contacts', auth.user.id, id, parsed.data);
  if (!updated) return NextResponse.json({ error: 'Contact not found.' }, { status: 404 });
  return NextResponse.json({ contact: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('contacts', auth.user.id, id);
  if (!ok) return NextResponse.json({ error: 'Contact not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
