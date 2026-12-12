import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { isValidCalendarDate } from '@/lib/ai/schemas';
import { getRepository } from '@/lib/db';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import { resolveSafeTimeZone } from '@/lib/integrations/calendar-time';
import {
  createCalendarEventInputSchema,
  createGoogleCalendarEvent,
  GoogleCalendarError,
  listSyncedCalendarEventsForRange,
} from '@/lib/integrations/google-calendar';
import { deriveCapabilityFlags } from '@/lib/integrations/google-oauth';
import { checkSlidingWindowRateLimit } from '@/lib/integrations/rate-limit';

const approvedCreateSchema = createCalendarEventInputSchema.and(
  z.object({
    approved: z.literal(true, {
      message: 'Explicit user approval is required before creating a Google Calendar event.',
    }),
  })
);

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const rawFrom = searchParams.get('from');
  const rawTo = searchParams.get('to');
  const calendarId = searchParams.get('calendarId')?.trim() || undefined;

  const repo = getRepository();
  const [profile, connections] = await Promise.all([
    repo.getOrCreateProfile(auth.user.id, auth.user.email),
    repo.list('integration_connections', auth.user.id, { eq: { provider: 'google' } }),
  ]);

  const timeZone = resolveSafeTimeZone(profile.timezone);
  const todayStr = getTodayDateStr(timeZone);
  const fromDate = rawFrom && isValidCalendarDate(rawFrom) ? rawFrom : addDaysToDateOnly(todayStr, -30);
  const toDate = rawTo && isValidCalendarDate(rawTo) ? rawTo : addDaysToDateOnly(todayStr, 60);

  if (toDate < fromDate) {
    return NextResponse.json(
      { error: '`to` date must be on or after `from` date.' },
      { status: 400 }
    );
  }

  const conn = connections[0] || null;
  const caps = deriveCapabilityFlags(conn?.granted_scopes || []);
  const connected = conn?.status === 'connected';

  try {
    const data = await listSyncedCalendarEventsForRange(repo, auth.user.id, {
      fromDate,
      toDate,
      timeZone,
      calendarId,
    });

    return NextResponse.json({
      connected,
      connectionStatus: conn?.status || 'disconnected',
      tokenStatus: conn?.token_status || 'none',
      accountEmail: conn?.account_email || '',
      readGranted: Boolean(connected && caps.calendarEnabled),
      calendarListGranted: Boolean(connected && caps.calendarListEnabled),
      syncGranted: Boolean(connected && caps.calendarSyncEnabled),
      fullEventsGranted: Boolean(connected && caps.calendarFullEventsEnabled),
      writeGranted: Boolean(connected && caps.calendarWriteEnabled),
      timeZone,
      fromDate,
      toDate,
      calendars: data.calendars,
      events: data.occurrences,
      lastSyncedAt: data.lastSyncedAt,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Unable to load synced Calendar events.',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const rl = checkSlidingWindowRateLimit(`cal-write:${auth.user.id}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many Calendar event changes. Please slow down.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = approvedCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid event creation request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);

  try {
    const { approved: _approved, ...eventInput } = parsed.data;
    void _approved;
    const created = await createGoogleCalendarEvent(
      repo,
      auth.user.id,
      eventInput,
      resolveSafeTimeZone(profile.timezone)
    );
    return NextResponse.json(
      {
        ok: true,
        deduplicated: created.deduplicated,
        event: created.event,
      },
      { status: created.deduplicated ? 200 : 201 }
    );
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
      { error: 'Failed to create Google Calendar event.', code: 'create_failed' },
      { status: 500 }
    );
  }
}
