import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { resolveSafeTimeZone } from '@/lib/integrations/calendar-time';
import {
  deleteGoogleCalendarEvent,
  GoogleCalendarError,
  updateCalendarEventInputSchema,
  updateGoogleCalendarEvent,
} from '@/lib/integrations/google-calendar';
import { checkSlidingWindowRateLimit } from '@/lib/integrations/rate-limit';

const approvedUpdateSchema = updateCalendarEventInputSchema.and(
  z.object({
    approved: z.literal(true, {
      message: 'Explicit user approval is required before updating a Google Calendar event.',
    }),
  })
);

const approvedDeleteSchema = z.object({
  approved: z.literal(true, {
    message: 'Explicit user approval is required before deleting a Google Calendar event.',
  }),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const rl = checkSlidingWindowRateLimit(`cal-write:${auth.user.id}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many Calendar event changes. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Event ID is required.' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = approvedUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid event update request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);

  try {
    const { approved: _approved, ...patch } = parsed.data;
    void _approved;
    const updated = await updateGoogleCalendarEvent(
      repo,
      auth.user.id,
      id,
      patch,
      resolveSafeTimeZone(profile.timezone)
    );
    return NextResponse.json({ ok: true, event: updated });
  } catch (err) {
    if (err instanceof GoogleCalendarError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          actionRequired: err.actionRequired,
          retryable: err.retryable,
        },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { error: 'Failed to update Google Calendar event.', code: 'update_failed' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const rl = checkSlidingWindowRateLimit(`cal-write:${auth.user.id}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many Calendar event changes. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Event ID is required.' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = approvedDeleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Explicit user approval is required to delete a Google Calendar event.' },
      { status: 400 }
    );
  }

  const repo = getRepository();

  try {
    const result = await deleteGoogleCalendarEvent(repo, auth.user.id, id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GoogleCalendarError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          actionRequired: err.actionRequired,
          retryable: err.retryable,
        },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { error: 'Failed to delete Google Calendar event.', code: 'delete_failed' },
      { status: 500 }
    );
  }
}
