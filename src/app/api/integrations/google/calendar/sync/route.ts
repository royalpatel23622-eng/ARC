import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  GoogleCalendarError,
  syncGoogleCalendarsAndEvents,
} from '@/lib/integrations/google-calendar';
import { checkSlidingWindowRateLimit } from '@/lib/integrations/rate-limit';

const syncRequestSchema = z
  .object({
    fullResync: z.boolean().optional().default(false),
    daysBack: z.number().int().min(0).max(730).optional(),
    daysForward: z.number().int().min(1).max(730).optional(),
    timeMin: z.string().datetime({ offset: true }).optional(),
    timeMax: z.string().datetime({ offset: true }).optional(),
  })
  .optional()
  .default({ fullResync: false });

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const rl = checkSlidingWindowRateLimit(`cal-sync:${auth.user.id}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many Calendar sync requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const rawBody = await request.json().catch(() => ({}));
  const parsed = syncRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid sync options.' },
      { status: 400 }
    );
  }

  const repo = getRepository();

  try {
    const summary = await syncGoogleCalendarsAndEvents(repo, auth.user.id, parsed.data);
    return NextResponse.json({ ok: true, ...summary });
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
      { error: 'Unable to synchronize Google Calendar right now.', code: 'sync_failed' },
      { status: 500 }
    );
  }
}
