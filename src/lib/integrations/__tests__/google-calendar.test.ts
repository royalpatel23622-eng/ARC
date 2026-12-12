import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  expandCalendarEventsForRange,
  extractZonedParts,
  inclusiveAllDayEndDate,
  zonedDateTimeToIso,
} from '@/lib/integrations/calendar-time';
import {
  GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  GOOGLE_CALENDAR_LIST_READ_SCOPE,
  GOOGLE_CALENDAR_READ_SCOPE,
  GOOGLE_IDENTITY_SCOPES,
} from '@/lib/integrations/google-oauth';
import type { GoogleCalendarEvent } from '@/lib/types';

const TEST_KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const tokenVaultState = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  getAccessTokenMock: vi.fn(),
  credentialsObj: { refresh_token: undefined as string | undefined, expiry_date: undefined as number | undefined },
}));

vi.mock('@/lib/integrations/token-vault', () => ({
  getRefreshTokenSecret: vi.fn(async ({ userId, connectionId }: { userId: string; connectionId: string }) => {
    const rt = tokenVaultState.secrets.get(`${userId}::${connectionId}`);
    return rt ? { refreshToken: rt, tokenExpiresAt: null, keyVersion: 1 } : null;
  }),
  saveRefreshTokenSecret: vi.fn(
    async ({ userId, connectionId, refreshToken }: { userId: string; connectionId: string; refreshToken: string }) => {
      tokenVaultState.secrets.set(`${userId}::${connectionId}`, refreshToken);
      return { keyVersion: 1 };
    }
  ),
}));

vi.mock('@/lib/integrations/google-oauth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/integrations/google-oauth')>(
    '@/lib/integrations/google-oauth'
  );
  return {
    ...actual,
    createGoogleOAuthClient: () => ({
      cfg: {
        configured: true,
        partial: false,
        error: null,
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'http://localhost:3000/api/integrations/google/callback',
      },
      client: {
        credentials: tokenVaultState.credentialsObj,
        setCredentials: (creds: { refresh_token?: string }) => {
          tokenVaultState.credentialsObj.refresh_token = creds.refresh_token;
        },
        getAccessToken: tokenVaultState.getAccessTokenMock,
      },
    }),
  };
});

import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  getValidGoogleCalendarAccess,
  GoogleCalendarError,
  syncGoogleCalendarsAndEvents,
  updateGoogleCalendarEvent,
} from '@/lib/integrations/google-calendar';

const ORIGINAL_ENV = { ...process.env };

describe('Phase 3.2 — Google Calendar Timezones, All-Day & RRULE Expansion', () => {
  it('handles Asia/Kolkata and DST timezone conversions accurately across boundaries', () => {
    // 4:00 PM IST = 10:30 UTC
    const istIso = zonedDateTimeToIso('2026-12-14', '16:00', 'Asia/Kolkata');
    expect(istIso).toBe('2026-12-14T10:30:00.000Z');
    const istParts = extractZonedParts(istIso, 'Asia/Kolkata');
    expect(istParts).toEqual({
      date: '2026-12-14',
      hour: 16,
      minute: 0,
      time24: '16:00',
      timeLabel: '4:00 PM',
    });

    // America/New_York EDT (-04:00) vs EST (-05:00)
    const edtIso = zonedDateTimeToIso('2026-07-15', '09:30', 'America/New_York');
    expect(edtIso).toBe('2026-07-15T13:30:00.000Z');
    const estIso = zonedDateTimeToIso('2026-01-15', '09:30', 'America/New_York');
    expect(estIso).toBe('2026-01-15T14:30:00.000Z');

    // Google exclusive all-day end date conversion
    expect(inclusiveAllDayEndDate('2026-12-14', '2026-12-15')).toBe('2026-12-14');
    expect(inclusiveAllDayEndDate('2026-12-14', '2026-12-17')).toBe('2026-12-16');
  });

  it('expands recurring RRULE events cleanly while applying exception overrides and cancelled suppression', () => {
    const baseRecord: GoogleCalendarEvent = {
      id: 'rec-master-1',
      user_id: 'u-1',
      calendar_record_id: 'cal-rec-1',
      google_calendar_id: 'primary',
      google_event_id: 'g-master-1',
      recurring_event_id: null,
      original_start_at: null,
      original_start_date: null,
      ical_uid: 'uid-1',
      etag: '"etag-1"',
      status: 'confirmed',
      summary: 'Weekly LeadSense Standup',
      description: 'Core team sync',
      location: 'Google Meet',
      html_link: '',
      is_all_day: false,
      start_at: '2026-12-07T04:30:00.000Z', // 10:00 AM IST (Mon Dec 7)
      end_at: '2026-12-07T05:30:00.000Z',
      start_date: '2026-12-07',
      end_date: '2026-12-07',
      event_time_zone: 'Asia/Kolkata',
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6'],
      attendees: [{ email: 'founder@arc.app', responseStatus: 'accepted' }],
      organizer_email: 'founder@arc.app',
      organizer_display_name: 'Commander',
      source_attribution: 'google_calendar',
      arc_request_id: null,
      google_updated_at: null,
      created_at: '',
      updated_at: '',
    };

    const modifiedWedException: GoogleCalendarEvent = {
      ...baseRecord,
      id: 'rec-exc-mod',
      google_event_id: 'g-master-1_20261209T043000Z',
      recurring_event_id: 'g-master-1',
      original_start_at: '2026-12-09T04:30:00.000Z',
      original_start_date: '2026-12-09',
      summary: 'Moved Standup (Investor Prep)',
      start_at: '2026-12-09T10:30:00.000Z', // 4:00 PM IST
      end_at: '2026-12-09T11:30:00.000Z',
      start_date: '2026-12-09',
      end_date: '2026-12-09',
      recurrence: [],
    };

    const cancelledMonException: GoogleCalendarEvent = {
      ...baseRecord,
      id: 'rec-exc-cancel',
      google_event_id: 'g-master-1_20261214T043000Z',
      recurring_event_id: 'g-master-1',
      original_start_at: '2026-12-14T04:30:00.000Z',
      original_start_date: '2026-12-14',
      status: 'cancelled',
      recurrence: [],
    };

    const allDayHoliday: GoogleCalendarEvent = {
      ...baseRecord,
      id: 'rec-allday',
      google_event_id: 'g-allday-1',
      summary: 'JEE Mock Analysis Day',
      is_all_day: true,
      start_at: null,
      end_at: null,
      start_date: '2026-12-12',
      end_date: '2026-12-12',
      recurrence: [],
    };

    const expanded = expandCalendarEventsForRange(
      [baseRecord, modifiedWedException, cancelledMonException, allDayHoliday],
      '2026-12-07',
      '2026-12-23',
      'Asia/Kolkata',
      { primary: 'Primary' }
    );

    // COUNT=6 Mon/Wed from Dec 7: Dec 7, Dec 9 (modified), Dec 14 (cancelled!), Dec 16, Dec 21, Dec 23 -> 5 recurring + 1 all-day = 6
    expect(expanded.map((o) => `${o.startDate}:${o.summary}:${o.startHour}`)).toEqual([
      '2026-12-07:Weekly LeadSense Standup:10',
      '2026-12-09:Moved Standup (Investor Prep):16',
      '2026-12-12:JEE Mock Analysis Day:8',
      '2026-12-16:Weekly LeadSense Standup:10',
      '2026-12-21:Weekly LeadSense Standup:10',
      '2026-12-23:Weekly LeadSense Standup:10',
    ]);
  });
});

describe('Phase 3.2 — Google Calendar Sync, Token Refresh, CRUD, Retries & Cross-User Isolation', () => {
  let tmpDir = '';
  let repo: LocalRepository;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    tokenVaultState.secrets.clear();
    tokenVaultState.credentialsObj.refresh_token = undefined;
    tokenVaultState.credentialsObj.expiry_date = undefined;
    tokenVaultState.getAccessTokenMock.mockResolvedValue({ token: 'ya29.test-access-token' });

    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = TEST_KEY_V1;
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/integrations/google/callback';

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-gcal-test-'));
    repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    process.env = { ...ORIGINAL_ENV };
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  async function seedConnectedUser(
    userId: string,
    scopes: string[] = [
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
      GOOGLE_CALENDAR_LIST_READ_SCOPE,
    ]
  ) {
    const conn = await repo.insert('integration_connections', userId, {
      provider: 'google',
      google_sub: `sub-${userId}`,
      account_email: `${userId}@gmail.com`,
      status: 'connected',
      granted_scopes: scopes,
      gmail_enabled: false,
      calendar_enabled: true,
      token_status: 'valid',
      last_error_code: null,
      last_checked_at: new Date().toISOString(),
    });
    tokenVaultState.secrets.set(`${userId}::${conn.id}`, `1//refresh-${userId}`);
    return conn;
  }

  it('migrates 0005 cleanly with RLS, explicit grants, unique keys, and composite ownership FK', async () => {
    const sql = await fs.readFile(
      path.join(process.cwd(), 'supabase', 'migrations', '0005_google_calendar_sync.sql'),
      'utf8'
    );
    expect(sql).toContain('create table if not exists public.google_calendars');
    expect(sql).toContain('create table if not exists public.google_calendar_events');
    expect(sql).toContain('create table if not exists public.google_calendar_audit_logs');
    expect(sql).toContain('constraint google_calendar_events_unique');
    expect(sql).toContain('constraint google_calendar_events_req_unique');
    expect(sql).toContain('constraint google_calendar_events_cal_owner_fkey');
    expect(sql).toContain('revoke all on table public.google_calendars from anon, authenticated, public;');
    expect(sql).toContain('grant select, insert, update, delete on table public.google_calendars to authenticated;');
    expect(sql).toContain('auth.uid() = user_id');
  });

  it('handles paginated full sync, deduplicated re-sync, incremental syncToken, 410 full resync, and transient 429 retries', async () => {
    await seedConnectedUser('user-a');

    // Step 1: Initial full sync across 2 calendarList pages + 2 events pages + 1 transient 429 retry
    let callIdx = 0;
    fetchSpy.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      callIdx += 1;

      // Simulate transient 429 rate-limit on very first calendarList fetch -> must retry and succeed
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }),
          { status: 429, headers: { 'retry-after': '0' } }
        );
      }

      if (url.includes('/calendarList') && !url.includes('pageToken=')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'primary',
                summary: 'Owner Primary',
                timeZone: 'Asia/Kolkata',
                accessRole: 'owner',
                primary: true,
              },
              {
                id: 'holidays@group.v.calendar.google.com',
                summary: 'Shared Reader Cal',
                accessRole: 'reader', // non-owned calendar excluded cleanly
              },
            ],
            nextPageToken: 'cal-page-2',
          }),
          { status: 200 }
        );
      }

      if (url.includes('pageToken=cal-page-2')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }

      if (url.includes('/calendars/primary/events') && !url.includes('syncToken=') && !url.includes('pageToken=')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ev-1',
                etag: '"e1"',
                status: 'confirmed',
                summary: 'Sprint Architecture Review',
                location: 'Meet',
                start: { dateTime: '2026-12-15T10:00:00+05:30', timeZone: 'Asia/Kolkata' },
                end: { dateTime: '2026-12-15T11:00:00+05:30', timeZone: 'Asia/Kolkata' },
              },
            ],
            nextPageToken: 'ev-page-2',
          }),
          { status: 200 }
        );
      }

      if (url.includes('pageToken=ev-page-2')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ev-allday',
                etag: '"e2"',
                status: 'confirmed',
                summary: 'Launch Readiness',
                start: { date: '2026-12-18' },
                end: { date: '2026-12-19' },
              },
            ],
            nextSyncToken: 'sync-tok-v1',
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    const fullRes = await syncGoogleCalendarsAndEvents(repo, 'user-a');
    expect(fullRes.syncMode).toBe('full');
    expect(fullRes.calendarsSynced).toBe(1);
    expect(fullRes.eventsUpserted).toBe(2);

    const savedCals = await repo.list('google_calendars', 'user-a');
    expect(savedCals).toHaveLength(1);
    expect(savedCals[0].sync_token).toBe('sync-tok-v1');
    let savedEvents = await repo.list('google_calendar_events', 'user-a');
    expect(savedEvents).toHaveLength(2);

    // Step 2: Incremental sync using syncToken updates ev-1 & cancels ev-allday without duplicates
    fetchSpy.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/calendarList')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'primary', summary: 'Owner Primary', timeZone: 'Asia/Kolkata', accessRole: 'owner', primary: true },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('syncToken=sync-tok-v1')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ev-1',
                etag: '"e1-v2"',
                status: 'confirmed',
                summary: 'Sprint Architecture Review (Updated)',
                start: { dateTime: '2026-12-15T11:00:00+05:30', timeZone: 'Asia/Kolkata' },
                end: { dateTime: '2026-12-15T12:00:00+05:30', timeZone: 'Asia/Kolkata' },
              },
              {
                id: 'ev-allday',
                status: 'cancelled',
              },
            ],
            nextSyncToken: 'sync-tok-v2',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const incRes = await syncGoogleCalendarsAndEvents(repo, 'user-a');
    expect(incRes.syncMode).toBe('incremental');
    expect(incRes.eventsUpserted).toBe(1);
    expect(incRes.eventsCancelled).toBe(1);

    savedEvents = await repo.list('google_calendar_events', 'user-a');
    expect(savedEvents).toHaveLength(2); // Zero duplicates!
    expect(savedEvents.find((e) => e.google_event_id === 'ev-1')?.summary).toBe(
      'Sprint Architecture Review (Updated)'
    );
    expect(savedEvents.find((e) => e.google_event_id === 'ev-allday')?.status).toBe('cancelled');

    // Step 3: 410 Gone on stale syncToken automatically resets token & completes full resync
    fetchSpy.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/calendarList')) {
        return new Response(
          JSON.stringify({
            items: [{ id: 'primary', summary: 'Owner Primary', timeZone: 'Asia/Kolkata', accessRole: 'owner', primary: true }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('syncToken=sync-tok-v2')) {
        return new Response(JSON.stringify({ error: { message: 'Sync token is no longer valid' } }), {
          status: 410,
        });
      }
      if (url.includes('/calendars/primary/events')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ev-1',
                etag: '"e1-v3"',
                status: 'confirmed',
                summary: 'Sprint Architecture Review (Resynced)',
                start: { dateTime: '2026-12-15T11:00:00+05:30', timeZone: 'Asia/Kolkata' },
                end: { dateTime: '2026-12-15T12:00:00+05:30', timeZone: 'Asia/Kolkata' },
              },
            ],
            nextSyncToken: 'sync-tok-v3',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const resyncRes = await syncGoogleCalendarsAndEvents(repo, 'user-a');
    expect(resyncRes.syncMode).toBe('full_fallback_after_410');
    const calsAfter = await repo.list('google_calendars', 'user-a');
    expect(calsAfter[0].sync_token).toBe('sync-tok-v3');
    // Stale cancelled event removed after full resync
    const eventsAfter = await repo.list('google_calendar_events', 'user-a');
    expect(eventsAfter).toHaveLength(1);
  });

  it('prevents duplicate event creation on retries, handles etag conflicts, enforces cross-user isolation & invalid_grant revocation', async () => {
    await seedConnectedUser('user-owner');
    await seedConnectedUser('user-other', [...GOOGLE_IDENTITY_SCOPES, GOOGLE_CALENDAR_READ_SCOPE]);

    // 1) Create event + retry with identical requestId -> strictly 1 Google POST
    let postCount = 0;
    fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/events') && init?.method === 'POST') {
        postCount += 1;
        return new Response(
          JSON.stringify({
            id: 'g-created-1',
            etag: '"etag-init"',
            status: 'confirmed',
            summary: 'LeadSense Sync',
            start: { dateTime: '2026-12-16T10:30:00.000Z', timeZone: 'Asia/Kolkata' },
            end: { dateTime: '2026-12-16T11:30:00.000Z', timeZone: 'Asia/Kolkata' },
          }),
          { status: 200 }
        );
      }
      if (String(input).includes('/events/g-created-1') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'g-created-1',
            etag: '"etag-v2"',
            status: 'confirmed',
            summary: 'LeadSense Investor Sync',
            location: 'Boardroom',
            start: { dateTime: '2026-12-16T11:30:00.000Z', timeZone: 'Asia/Kolkata' },
            end: { dateTime: '2026-12-16T12:30:00.000Z', timeZone: 'Asia/Kolkata' },
          }),
          { status: 200 }
        );
      }
      if (String(input).includes('/events/g-created-1') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const firstCreate = await createGoogleCalendarEvent(repo, 'user-owner', {
      calendarId: 'primary',
      summary: 'LeadSense Sync',
      description: '',
      location: '',
      isAllDay: false,
      startDate: '2026-12-16',
      startTime: '16:00',
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      requestId: 'req-idempotent-123',
      sourceAttribution: 'arc_ui',
    });
    expect(firstCreate.deduplicated).toBe(false);
    expect(firstCreate.event.google_event_id).toBe('g-created-1');

    const retryCreate = await createGoogleCalendarEvent(repo, 'user-owner', {
      calendarId: 'primary',
      summary: 'LeadSense Sync',
      description: '',
      location: '',
      isAllDay: false,
      startDate: '2026-12-16',
      startTime: '16:00',
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      requestId: 'req-idempotent-123',
      sourceAttribution: 'arc_ui',
    });
    expect(retryCreate.deduplicated).toBe(true);
    expect(postCount).toBe(1);

    // 2) Read-only user cannot write; cross-user update/delete rejected even with exact event ID
    await expect(
      createGoogleCalendarEvent(repo, 'user-other', {
        calendarId: 'primary',
        summary: 'Unauthorized Write',
        description: '',
        location: '',
        isAllDay: false,
        startDate: '2026-12-16',
        startTime: '10:00',
        durationMinutes: 30,
        timeZone: 'Asia/Kolkata',
        sourceAttribution: 'arc_ui',
      })
    ).rejects.toThrow(/read-only/i);

    await expect(
      updateGoogleCalendarEvent(repo, 'user-other', firstCreate.event.id, {
        summary: 'Hijacked',
      })
    ).rejects.toThrow(/not found or unauthorized/i);

    await expect(
      deleteGoogleCalendarEvent(repo, 'user-other', firstCreate.event.id)
    ).rejects.toThrow(/not found or unauthorized/i);

    // 3) Stale etag rejected cleanly
    await expect(
      updateGoogleCalendarEvent(repo, 'user-owner', firstCreate.event.id, {
        summary: 'Stale Edit',
        expectedEtag: '"etag-old-wrong"',
      })
    ).rejects.toThrow(/updated since you opened it/i);

    // 4) Valid update succeeds & preserves metadata
    const updated = await updateGoogleCalendarEvent(repo, 'user-owner', firstCreate.event.id, {
      summary: 'LeadSense Investor Sync',
      location: 'Boardroom',
      startTime: '17:00',
      expectedEtag: '"etag-init"',
    });
    expect(updated.summary).toBe('LeadSense Investor Sync');
    expect(updated.etag).toBe('"etag-v2"');

    // 5) Valid delete succeeds & removes cache
    const delRes = await deleteGoogleCalendarEvent(repo, 'user-owner', firstCreate.event.id);
    expect(delRes.deleted).toBe(true);
    expect(await repo.list('google_calendar_events', 'user-owner')).toHaveLength(0);

    // 6) invalid_grant revokes connection status cleanly without exposing tokens
    tokenVaultState.getAccessTokenMock.mockRejectedValueOnce(new Error('invalid_grant: Token revoked'));
    await expect(getValidGoogleCalendarAccess(repo, 'user-owner', 'read')).rejects.toThrow(
      /invalid_grant/i
    );
    const connsAfter = await repo.list('integration_connections', 'user-owner');
    expect(connsAfter[0].status).toBe('revoked');
    expect(connsAfter[0].last_error_code).toBe('oauth_invalid_grant');
  });

  it('rejects sync when calendar.calendarlist.readonly is missing, reports Google 403 insufficientPermissions accurately, and syncs cleanly when calendarlist scope is granted', async () => {
    // 1) Calendar list scope missing (legacy event-only connection) -> pre-flight fails cleanly without disconnecting
    await seedConnectedUser('user-no-list', [
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
    ]);
    await expect(syncGoogleCalendarsAndEvents(repo, 'user-no-list')).rejects.toMatchObject({
      name: 'GoogleCalendarError',
      code: 'calendar_list_scope_missing',
      status: 403,
      actionRequired: 'grant_calendar',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    const connStillActive = await repo.list('integration_connections', 'user-no-list');
    expect(connStillActive[0].status).toBe('connected');

    // 2) Google API 403 insufficientPermissions on calendarList.list -> reported accurately
    await seedConnectedUser('user-google-403', [
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_READ_SCOPE,
      GOOGLE_CALENDAR_LIST_READ_SCOPE,
    ]);
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Request had insufficient authentication scopes.',
            errors: [{ reason: 'insufficientPermissions', message: 'Insufficient Permission' }],
            details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
          },
        }),
        { status: 403 }
      )
    );
    await expect(syncGoogleCalendarsAndEvents(repo, 'user-google-403')).rejects.toMatchObject({
      name: 'GoogleCalendarError',
      code: 'insufficient_calendar_permissions',
      status: 403,
      actionRequired: 'grant_calendar',
    });

    // 3) Read-only event scope + calendar.calendarlist.readonly -> read sync succeeds cleanly, writes still gated
    await seedConnectedUser('user-ro-list', [
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_READ_SCOPE,
      GOOGLE_CALENDAR_LIST_READ_SCOPE,
    ]);
    fetchSpy.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/calendarList')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'primary',
                summary: 'Primary Calendar',
                timeZone: 'Asia/Kolkata',
                accessRole: 'owner',
                primary: true,
                selected: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/calendars/primary/events')) {
        return new Response(
          JSON.stringify({
            items: [],
            nextSyncToken: 'ro-sync-tok-1',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const roSync = await syncGoogleCalendarsAndEvents(repo, 'user-ro-list');
    expect(roSync.skipped).toBe(false);
    expect(roSync.calendarsSynced).toBe(1);
    await expect(getValidGoogleCalendarAccess(repo, 'user-ro-list', 'write')).rejects.toBeInstanceOf(
      GoogleCalendarError
    );
  });

  it('syncs accessible writer/reader calendars with calendar.events, forwards attendees on CRUD, and blocks writes on reader calendars', async () => {
    await seedConnectedUser('user-full-cal', [
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_EVENTS_SCOPE,
      GOOGLE_CALENDAR_LIST_READ_SCOPE,
    ]);

    const capturedBodies: Array<Record<string, unknown>> = [];
    fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/calendarList')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'primary',
                summary: 'Personal Primary',
                timeZone: 'Asia/Kolkata',
                accessRole: 'owner',
                backgroundColor: '#3B82F6',
                primary: true,
                selected: true,
              },
              {
                id: 'team-cal@group.calendar.google.com',
                summary: 'LeadSense Shared',
                timeZone: 'Asia/Kolkata',
                accessRole: 'writer',
                backgroundColor: '#3F9E6E',
                primary: false,
                selected: true,
              },
              {
                id: 'holidays-in@group.v.calendar.google.com',
                summary: 'Holidays in India',
                timeZone: 'Asia/Kolkata',
                accessRole: 'reader',
                backgroundColor: '#D99B26',
                primary: false,
                selected: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/calendars/') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({ items: [], nextSyncToken: 'tok-multi' }),
          { status: 200 }
        );
      }
      if (url.includes('/calendars/') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
        capturedBodies.push(parsed);
        return new Response(
          JSON.stringify({
            id: 'g-att-1',
            etag: '"e-att-1"',
            status: 'confirmed',
            summary: parsed.summary,
            attendees: parsed.attendees || [],
            start: parsed.start,
            end: parsed.end,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const syncRes = await syncGoogleCalendarsAndEvents(repo, 'user-full-cal');
    expect(syncRes.calendarsSynced).toBe(3);

    const calendars = await repo.list('google_calendars', 'user-full-cal');
    expect(calendars.map((c) => c.google_calendar_id).sort()).toEqual([
      'holidays-in@group.v.calendar.google.com',
      'primary',
      'team-cal@group.calendar.google.com',
    ]);

    // Creating an event on a read-only subscribed calendar fails cleanly before contacting Google
    await expect(
      createGoogleCalendarEvent(repo, 'user-full-cal', {
        calendarId: 'holidays-in@group.v.calendar.google.com',
        summary: 'Blocked Edit',
        description: '',
        location: '',
        isAllDay: false,
        startDate: '2026-12-18',
        startTime: '11:00',
        durationMinutes: 30,
        timeZone: 'Asia/Kolkata',
        sourceAttribution: 'arc_ui',
      })
    ).rejects.toMatchObject({ code: 'calendar_readonly', status: 403 });

    // Creating an event with attendees on writer shared calendar forwards formatted attendees to Google
    const created = await createGoogleCalendarEvent(repo, 'user-full-cal', {
      calendarId: 'team-cal@group.calendar.google.com',
      summary: 'Partner Sync with Vivek',
      description: 'Quarterly roadmap',
      location: 'Meet',
      isAllDay: false,
      startDate: '2026-12-18',
      startTime: '16:00',
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      attendees: ['vivek@leadsense.in', 'VIVEK@leadsense.in'],
      requestId: 'req-att-multi-1',
      sourceAttribution: 'arc_chat',
    });
    expect(created.event.attendees).toEqual([{ email: 'vivek@leadsense.in' }]);
    expect(capturedBodies[0]?.attendees).toEqual([{ email: 'vivek@leadsense.in' }]);
  });
});
