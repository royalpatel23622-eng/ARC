import crypto from 'node:crypto';
import { z } from 'zod';
import {
  addMinutesToIso,
  DEFAULT_CALENDAR_TIMEZONE,
  expandCalendarEventsForRange,
  extractZonedParts,
  inclusiveAllDayEndDate,
  resolveSafeTimeZone,
  zonedDateTimeToIso,
  type ExpandedCalendarOccurrence,
} from '@/lib/integrations/calendar-time';
import {
  createGoogleOAuthClient,
  deriveCapabilityFlags,
  GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
} from '@/lib/integrations/google-oauth';
import {
  getRefreshTokenSecret,
  saveRefreshTokenSecret,
} from '@/lib/integrations/token-vault';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import type { ArcRepository } from '@/lib/db/repository';
import type {
  GoogleCalendarAttendee,
  GoogleCalendarAuditLog,
  GoogleCalendarEvent,
  GoogleCalendarRecord,
  IntegrationConnection,
} from '@/lib/types';

if (typeof window !== 'undefined') {
  throw new Error('google-calendar cannot be imported in client/browser code.');
}

const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const SYNC_LEASE_STALE_MS = 90_000;

export class GoogleCalendarError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly actionRequired?: 'connect' | 'grant_calendar' | 'reconnect' | 'resync';

  constructor(params: {
    code: string;
    message: string;
    status?: number;
    retryable?: boolean;
    actionRequired?: 'connect' | 'grant_calendar' | 'reconnect' | 'resync';
  }) {
    super(params.message);
    this.name = 'GoogleCalendarError';
    this.code = params.code;
    this.status = params.status ?? 500;
    this.retryable = Boolean(params.retryable);
    this.actionRequired = params.actionRequired;
  }
}

// ============================================================================
// Validation Schemas (Google responses & inbound ARC API mutations)
// ============================================================================

const googleCalendarListItemSchema = z.object({
  id: z.string().min(1),
  summary: z.string().optional().default(''),
  description: z.string().optional().default(''),
  timeZone: z.string().optional().default(DEFAULT_CALENDAR_TIMEZONE),
  accessRole: z.string().optional().default('reader'),
  backgroundColor: z.string().optional().default(''),
  primary: z.boolean().optional().default(false),
  selected: z.boolean().optional().default(true),
  deleted: z.boolean().optional().default(false),
});

const googleCalendarListResponseSchema = z.object({
  items: z.array(googleCalendarListItemSchema).optional().default([]),
  nextPageToken: z.string().optional(),
});

const googleEventTimeSchema = z.object({
  date: z.string().optional(),
  dateTime: z.string().optional(),
  timeZone: z.string().optional(),
});

const googleEventAttendeeSchema = z.object({
  email: z.string().optional().default(''),
  displayName: z.string().optional(),
  responseStatus: z.string().optional(),
  organizer: z.boolean().optional(),
  self: z.boolean().optional(),
});

const googleEventItemSchema = z.object({
  id: z.string().min(1),
  etag: z.string().optional().default(''),
  status: z.enum(['confirmed', 'tentative', 'cancelled']).optional().default('confirmed'),
  htmlLink: z.string().optional().default(''),
  iCalUID: z.string().optional().default(''),
  summary: z.string().optional(),
  description: z.string().optional().default(''),
  location: z.string().optional().default(''),
  updated: z.string().optional(),
  recurringEventId: z.string().optional(),
  originalStartTime: googleEventTimeSchema.optional(),
  recurrence: z.array(z.string()).optional().default([]),
  start: googleEventTimeSchema.optional(),
  end: googleEventTimeSchema.optional(),
  attendees: z.array(googleEventAttendeeSchema).optional().default([]),
  organizer: z
    .object({
      email: z.string().optional().default(''),
      displayName: z.string().optional().default(''),
    })
    .optional(),
});

const googleEventsListResponseSchema = z.object({
  items: z.array(googleEventItemSchema).optional().default([]),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});

export const createCalendarEventInputSchema = z
  .object({
    calendarId: z.string().trim().min(1).default('primary'),
    summary: z.string().trim().min(1, 'Event title is required.').max(240),
    description: z.string().max(4000).optional().default(''),
    location: z.string().max(500).optional().default(''),
    isAllDay: z.boolean().optional().default(false),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
    durationMinutes: z.number().int().min(5).max(1440).optional(),
    timeZone: z.string().trim().min(1).max(80).optional(),
    attendees: z.array(z.string().trim().email()).max(30).optional(),
    requestId: z.string().trim().min(8).max(120).optional(),
    sourceAttribution: z
      .enum(['arc_ui', 'arc_command', 'arc_chat'])
      .optional()
      .default('arc_ui'),
  })
  .superRefine((val, ctx) => {
    if (!val.isAllDay && !val.startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startTime (HH:MM) is required for timed calendar events.',
      });
    }
  });

export const updateCalendarEventInputSchema = z.object({
  summary: z.string().trim().min(1).max(240).optional(),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  isAllDay: z.boolean().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  timeZone: z.string().trim().min(1).max(80).optional(),
  attendees: z.array(z.string().trim().email()).max(30).optional(),
  expectedEtag: z.string().optional(),
});

export type CreateCalendarEventInput = z.infer<typeof createCalendarEventInputSchema>;
export type UpdateCalendarEventInput = z.infer<typeof updateCalendarEventInputSchema>;

// ============================================================================
// Concurrency Coalescing & Safe Audit Logging
// ============================================================================

const activeSyncByUser = new Map<string, Promise<SyncCalendarsSummary>>();

async function writeSafeAuditLog(
  repo: ArcRepository,
  userId: string,
  entry: Omit<GoogleCalendarAuditLog, 'id' | 'user_id' | 'created_at'>
): Promise<void> {
  await repo.insert('google_calendar_audit_logs', userId, entry).catch(() => {
    // Audit logging is best-effort and must never break primary flows
  });
}

// ============================================================================
// Server-Only Token Acquisition & Google HTTP Fetch with Retry/Backoff
// ============================================================================

export async function getValidGoogleCalendarAccess(
  repo: ArcRepository,
  userId: string,
  requiredAccess: 'read' | 'sync' | 'write'
): Promise<{
  accessToken: string;
  connection: IntegrationConnection;
  grantedScopes: string[];
}> {
  const connections = await repo.list('integration_connections', userId, {
    eq: { provider: 'google' },
  });
  const connection = connections[0] || null;

  if (!connection || connection.status === 'disconnected' || connection.status === 'revoked') {
    throw new GoogleCalendarError({
      code: 'google_not_connected',
      message: 'Connect your Google account in Settings or Business Hub first.',
      status: 403,
      actionRequired: 'connect',
    });
  }

  if (connection.status === 'expired' || connection.token_status === 'expired') {
    throw new GoogleCalendarError({
      code: 'google_token_expired',
      message: 'Google authorization expired. Please reconnect your Google account.',
      status: 401,
      actionRequired: 'reconnect',
    });
  }

  const caps = deriveCapabilityFlags(connection.granted_scopes || []);
  if (!caps.calendarEnabled) {
    throw new GoogleCalendarError({
      code: 'calendar_scope_missing',
      message: 'Google Calendar permission has not been granted yet. Enable Google Calendar access first.',
      status: 403,
      actionRequired: 'grant_calendar',
    });
  }
  if (requiredAccess === 'sync' && !caps.calendarListEnabled) {
    throw new GoogleCalendarError({
      code: 'calendar_list_scope_missing',
      message:
        'Google Calendar list permission (`calendar.calendarlist.readonly`) is missing. Grant updated Calendar permissions in Business or Settings without disconnecting.',
      status: 403,
      actionRequired: 'grant_calendar',
    });
  }
  if (requiredAccess === 'write' && !caps.calendarWriteEnabled) {
    throw new GoogleCalendarError({
      code: 'calendar_write_scope_required',
      message:
        'Only read-only Calendar access is granted. Enable two-way Calendar access (`calendar.events.owned`) to create, edit, or delete events.',
      status: 403,
      actionRequired: 'grant_calendar',
    });
  }

  const secret = await getRefreshTokenSecret({
    userId,
    connectionId: connection.id,
  });

  if (!secret?.refreshToken) {
    await repo.update('integration_connections', userId, connection.id, {
      status: 'expired',
      token_status: 'expired',
      last_error_code: 'missing_vault_secret',
      last_checked_at: new Date().toISOString(),
    });
    throw new GoogleCalendarError({
      code: 'missing_refresh_token',
      message: 'Google offline credentials are missing from the encrypted vault. Reconnect Google.',
      status: 401,
      actionRequired: 'reconnect',
    });
  }

  try {
    const { client } = createGoogleOAuthClient();
    client.setCredentials({ refresh_token: secret.refreshToken });
    const accessResult = await client.getAccessToken();
    const token =
      typeof accessResult === 'string' ? accessResult : accessResult?.token || '';

    if (!token) {
      throw new Error('Google returned an empty access token.');
    }

    // Preserve/rotate refresh_token cleanly if Google issued a replacement
    const nextRefresh = client.credentials.refresh_token?.trim();
    if (nextRefresh && nextRefresh !== secret.refreshToken) {
      await saveRefreshTokenSecret({
        userId,
        connectionId: connection.id,
        refreshToken: nextRefresh,
        tokenExpiresAt:
          typeof client.credentials.expiry_date === 'number'
            ? new Date(client.credentials.expiry_date).toISOString()
            : null,
      });
    }

    return {
      accessToken: token,
      connection,
      grantedScopes: connection.granted_scopes || [],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isRevokedOrInvalidGrant =
      /invalid_grant|unauthorized|revoked|token has been expired or revoked/i.test(msg);

    if (isRevokedOrInvalidGrant) {
      await repo.update('integration_connections', userId, connection.id, {
        status: 'revoked',
        token_status: 'revoked',
        last_error_code: 'oauth_invalid_grant',
        last_checked_at: new Date().toISOString(),
      });
      throw new GoogleCalendarError({
        code: 'google_access_revoked',
        message: 'Google access was revoked or expired (`invalid_grant`). Please reconnect Google.',
        status: 401,
        actionRequired: 'reconnect',
      });
    }

    throw new GoogleCalendarError({
      code: 'token_refresh_failed',
      message: 'Unable to refresh Google access token right now. Please try again.',
      status: 502,
      retryable: true,
    });
  }
}

export async function googleCalendarFetch<T>(params: {
  accessToken: string;
  path: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  maxRetries?: number;
  allowRetryOnWrite?: boolean;
}): Promise<{ status: number; data: T | null }> {
  const method = params.method || 'GET';
  const maxRetries =
    params.maxRetries ?? (method === 'GET' || params.allowRetryOnWrite ? 2 : 0);
  const url = `${GOOGLE_CALENDAR_API_BASE}${params.path}`;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        ...(params.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(params.headers || {}),
      },
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
    });

    if (res.status === 204) {
      return { status: 204, data: null };
    }

    if (res.ok) {
      const json = (await res.json().catch(() => null)) as T | null;
      return { status: res.status, data: json };
    }

    const errJson = (await res.json().catch(() => null)) as {
      error?: {
        code?: number;
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string }>;
        details?: Array<{ reason?: string }>;
      };
    } | null;
    const reason = errJson?.error?.errors?.[0]?.reason || '';
    const detailReason = errJson?.error?.details?.[0]?.reason || '';

    // Transient rate limit / backend error retry
    if (
      (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503) &&
      attempt < maxRetries
    ) {
      const retryAfterSec = Number(res.headers.get('retry-after') || '0');
      const backoffMs =
        retryAfterSec > 0 ? Math.min(4000, retryAfterSec * 1000) : 250 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, backoffMs));
      continue;
    }

    if (res.status === 401) {
      throw new GoogleCalendarError({
        code: 'google_unauthorized',
        message: 'Google rejected the Calendar access token. Please reconnect your Google account.',
        status: 401,
        actionRequired: 'reconnect',
      });
    }

    if (res.status === 403) {
      const isQuota = /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(reason);
      const isInsufficientScope =
        /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(
          `${reason} ${detailReason}`
        ) ||
        /insufficient authentication scopes|insufficient permission/i.test(
          errJson?.error?.message || ''
        );
      throw new GoogleCalendarError({
        code: isQuota ? 'google_rate_limited' : 'insufficient_calendar_permissions',
        message: isQuota
          ? 'Google Calendar API rate limit reached. Wait a moment and try again.'
          : isInsufficientScope
            ? 'Google Calendar permission is insufficient (for example, missing `calendar.calendarlist.readonly`). Grant updated Calendar access without disconnecting.'
            : 'Google Calendar permission is insufficient for this action. Re-authorize Calendar access.',
        status: isQuota ? 429 : 403,
        retryable: isQuota,
        actionRequired: isQuota ? undefined : 'grant_calendar',
      });
    }

    if (res.status === 410) {
      throw new GoogleCalendarError({
        code: 'google_gone_or_sync_invalid',
        message: 'Google Calendar resource or sync token is no longer valid.',
        status: 410,
        actionRequired: 'resync',
      });
    }

    if (res.status === 404) {
      throw new GoogleCalendarError({
        code: 'google_not_found',
        message: 'Google Calendar event or calendar was not found on Google.',
        status: 404,
      });
    }

    if (res.status === 409 || res.status === 412) {
      throw new GoogleCalendarError({
        code: 'google_etag_conflict',
        message:
          'This event was modified externally on Google Calendar. Syncing latest details before retrying.',
        status: 409,
        actionRequired: 'resync',
      });
    }

    throw new GoogleCalendarError({
      code: 'google_calendar_api_error',
      message: errJson?.error?.message || `Google Calendar API request failed (${res.status}).`,
      status: res.status >= 500 ? 502 : res.status,
      retryable: res.status >= 500,
    });
  }

  throw new GoogleCalendarError({
    code: 'google_calendar_retry_exhausted',
    message: 'Google Calendar API request failed after retries.',
    status: 502,
    retryable: true,
  });
}

// ============================================================================
// Event Normalization Helpers
// ============================================================================

function normalizeGoogleEventToRecord(params: {
  raw: z.infer<typeof googleEventItemSchema>;
  calendarRecordId: string;
  googleCalendarId: string;
  calendarTimeZone: string;
  fallbackSource?: GoogleCalendarEvent['source_attribution'];
  existing?: GoogleCalendarEvent;
}): Omit<GoogleCalendarEvent, 'id' | 'user_id' | 'created_at' | 'updated_at'> {
  const { raw, calendarRecordId, googleCalendarId, calendarTimeZone, existing } = params;
  const fallbackTz = resolveSafeTimeZone(
    raw.start?.timeZone || raw.end?.timeZone || calendarTimeZone
  );

  let isAllDay = false;
  let startAt: string | null = null;
  let endAt: string | null = null;
  let startDate = existing?.start_date || getTodayDateStr(fallbackTz);
  let endDate = existing?.end_date || startDate;

  if (raw.start?.date) {
    isAllDay = true;
    startDate = raw.start.date;
    endDate = inclusiveAllDayEndDate(startDate, raw.end?.date);
  } else if (raw.start?.dateTime) {
    isAllDay = false;
    const parsedStart = Date.parse(raw.start.dateTime);
    if (Number.isFinite(parsedStart)) {
      startAt = new Date(parsedStart).toISOString();
      startDate = extractZonedParts(startAt, fallbackTz).date;
    }
    if (raw.end?.dateTime && Number.isFinite(Date.parse(raw.end.dateTime))) {
      endAt = new Date(Date.parse(raw.end.dateTime)).toISOString();
      endDate = extractZonedParts(endAt, fallbackTz).date;
    } else if (startAt) {
      endAt = addMinutesToIso(startAt, 60);
      endDate = extractZonedParts(endAt, fallbackTz).date;
    }
  }

  const attendees: GoogleCalendarAttendee[] = (raw.attendees || [])
    .slice(0, 50)
    .filter((a) => Boolean(a.email || a.displayName))
    .map((a) => ({
      email: a.email || '',
      ...(a.displayName ? { displayName: a.displayName } : {}),
      ...(a.responseStatus ? { responseStatus: a.responseStatus } : {}),
      ...(typeof a.organizer === 'boolean' ? { organizer: a.organizer } : {}),
      ...(typeof a.self === 'boolean' ? { self: a.self } : {}),
    }));

  const originalStartDate =
    raw.originalStartTime?.date ||
    (raw.originalStartTime?.dateTime
      ? extractZonedParts(raw.originalStartTime.dateTime, fallbackTz).date
      : existing?.original_start_date ?? null);
  const originalStartAt =
    raw.originalStartTime?.dateTime && Number.isFinite(Date.parse(raw.originalStartTime.dateTime))
      ? new Date(Date.parse(raw.originalStartTime.dateTime)).toISOString()
      : existing?.original_start_at ?? null;

  return {
    calendar_record_id: calendarRecordId,
    google_calendar_id: googleCalendarId,
    google_event_id: raw.id,
    recurring_event_id: raw.recurringEventId ?? existing?.recurring_event_id ?? null,
    original_start_at: originalStartAt,
    original_start_date: originalStartDate,
    ical_uid: raw.iCalUID || existing?.ical_uid || '',
    etag: raw.etag || existing?.etag || '',
    status: raw.status,
    summary:
      raw.summary !== undefined
        ? raw.summary || '(No title)'
        : existing?.summary || '(No title)',
    description: raw.description ?? existing?.description ?? '',
    location: raw.location ?? existing?.location ?? '',
    html_link: raw.htmlLink || existing?.html_link || '',
    is_all_day: isAllDay,
    start_at: startAt ?? existing?.start_at ?? null,
    end_at: endAt ?? existing?.end_at ?? null,
    start_date: startDate,
    end_date: endDate < startDate ? startDate : endDate,
    event_time_zone: fallbackTz,
    recurrence: raw.recurrence?.length ? raw.recurrence : existing?.recurrence || [],
    attendees: attendees.length > 0 ? attendees : existing?.attendees || [],
    organizer_email: raw.organizer?.email ?? existing?.organizer_email ?? '',
    organizer_display_name: raw.organizer?.displayName ?? existing?.organizer_display_name ?? '',
    source_attribution:
      existing?.source_attribution || params.fallbackSource || 'google_calendar',
    arc_request_id: existing?.arc_request_id ?? null,
    google_updated_at:
      raw.updated && Number.isFinite(Date.parse(raw.updated))
        ? new Date(Date.parse(raw.updated)).toISOString()
        : existing?.google_updated_at ?? null,
  };
}

// ============================================================================
// Full & Incremental Synchronization (Owned Calendars + Pagination + Sync Tokens)
// ============================================================================

export interface SyncCalendarsOptions {
  fullResync?: boolean;
  timeMin?: string;
  timeMax?: string;
  daysBack?: number;
  daysForward?: number;
}

export interface SyncCalendarsSummary {
  skipped: boolean;
  skipReason?: 'sync_in_progress';
  syncMode: 'full' | 'incremental' | 'full_fallback_after_410';
  calendarsSynced: number;
  eventsUpserted: number;
  eventsCancelled: number;
  lastSyncedAt: string;
}

async function runSyncCalendarsInternal(
  repo: ArcRepository,
  userId: string,
  options: SyncCalendarsOptions = {}
): Promise<SyncCalendarsSummary> {
  const { accessToken, connection, grantedScopes } = await getValidGoogleCalendarAccess(
    repo,
    userId,
    'sync'
  );
  const caps = deriveCapabilityFlags(grantedScopes);
  const canReadSubscribedCalendars =
    caps.calendarFullEventsEnabled ||
    grantedScopes.includes('https://www.googleapis.com/auth/calendar.events.readonly') ||
    grantedScopes.includes('https://www.googleapis.com/auth/calendar.readonly');

  // 1. Paginate Google calendarList and include accessible calendars based on granted scopes
  const discoveredCalendars: Array<z.infer<typeof googleCalendarListItemSchema>> = [];
  let calPageToken: string | undefined;
  let calPages = 0;

  do {
    const qs = new URLSearchParams({ maxResults: '100', showDeleted: 'false' });
    if (calPageToken) qs.set('pageToken', calPageToken);

    const resp = await googleCalendarFetch<unknown>({
      accessToken,
      path: `/users/me/calendarList?${qs.toString()}`,
    });
    const parsed = googleCalendarListResponseSchema.parse(resp.data || {});
    for (const cal of parsed.items) {
      if (cal.deleted) continue;
      if (
        cal.accessRole === 'owner' ||
        cal.primary ||
        (canReadSubscribedCalendars &&
          (cal.accessRole === 'writer' || cal.accessRole === 'reader'))
      ) {
        discoveredCalendars.push(cal);
      }
    }
    calPageToken = parsed.nextPageToken;
    calPages += 1;
  } while (calPageToken && calPages < 20);

  // Upsert calendar metadata in user store cleanly
  const existingCalendars = await repo.list('google_calendars', userId);
  const existingCalByGoogleId = new Map(
    existingCalendars.map((c) => [c.google_calendar_id, c])
  );

  // Guard against cross-process/serverless concurrent sync if active lease < 90s old
  const nowMs = Date.now();
  const hasFreshLock = existingCalendars.some(
    (c) =>
      c.sync_status === 'syncing' &&
      c.sync_started_at &&
      nowMs - Date.parse(c.sync_started_at) < SYNC_LEASE_STALE_MS
  );
  if (hasFreshLock) {
    return {
      skipped: true,
      skipReason: 'sync_in_progress',
      syncMode: 'incremental',
      calendarsSynced: 0,
      eventsUpserted: 0,
      eventsCancelled: 0,
      lastSyncedAt: new Date(nowMs).toISOString(),
    };
  }

  const activeCalendarRecords: GoogleCalendarRecord[] = [];
  for (const gCal of discoveredCalendars) {
    const existing = existingCalByGoogleId.get(gCal.id);
    if (existing) {
      const updated = await repo.update('google_calendars', userId, existing.id, {
        connection_id: connection.id,
        summary: gCal.summary || gCal.id,
        description: gCal.description || '',
        time_zone: resolveSafeTimeZone(gCal.timeZone),
        access_role: gCal.accessRole,
        background_color: gCal.backgroundColor || '',
        is_primary: Boolean(gCal.primary),
        sync_status: 'syncing',
        sync_started_at: new Date(nowMs).toISOString(),
        last_error_code: null,
      });
      if (updated) activeCalendarRecords.push(updated);
    } else {
      const inserted = await repo.insert('google_calendars', userId, {
        connection_id: connection.id,
        google_calendar_id: gCal.id,
        summary: gCal.summary || gCal.id,
        description: gCal.description || '',
        time_zone: resolveSafeTimeZone(gCal.timeZone),
        access_role: gCal.accessRole,
        background_color: gCal.backgroundColor || '',
        is_primary: Boolean(gCal.primary),
        selected: gCal.selected !== false,
        sync_token: null,
        last_synced_at: null,
        sync_status: 'syncing',
        sync_started_at: new Date(nowMs).toISOString(),
        last_error_code: null,
      });
      activeCalendarRecords.push(inserted);
    }
  }

  // Load existing events once for deduplicated upsert matching by (google_calendar_id, google_event_id)
  const existingEvents = await repo.list('google_calendar_events', userId);
  const existingEventMap = new Map(
    existingEvents.map((ev) => [`${ev.google_calendar_id}::${ev.google_event_id}`, ev])
  );

  let overallMode: SyncCalendarsSummary['syncMode'] = 'incremental';
  let totalUpserted = 0;
  let totalCancelled = 0;

  for (const calRecord of activeCalendarRecords) {
    if (!calRecord.selected) {
      await repo.update('google_calendars', userId, calRecord.id, {
        sync_status: 'synced',
        sync_started_at: null,
      });
      continue;
    }

    const useExplicitRange = Boolean(
      options.timeMin ||
        options.timeMax ||
        typeof options.daysBack === 'number' ||
        typeof options.daysForward === 'number'
    );

    const fetchCalendarPages = async (mode: 'incremental' | 'full') => {
      const collected: Array<z.infer<typeof googleEventItemSchema>> = [];
      let pageToken: string | undefined;
      let nextSyncToken: string | undefined;
      let pages = 0;

      do {
        const qs = new URLSearchParams({ maxResults: '250' });
        if (mode === 'incremental' && calRecord.sync_token) {
          qs.set('syncToken', calRecord.sync_token);
          qs.set('showDeleted', 'true');
        } else {
          qs.set('showDeleted', 'false');
          if (useExplicitRange) {
            const today = getTodayDateStr(calRecord.time_zone);
            const tMin =
              options.timeMin ||
              zonedDateTimeToIso(
                addDaysToDateOnly(today, -(options.daysBack ?? 90)),
                '00:00',
                calRecord.time_zone
              );
            const tMax =
              options.timeMax ||
              zonedDateTimeToIso(
                addDaysToDateOnly(today, options.daysForward ?? 180),
                '23:59',
                calRecord.time_zone
              );
            qs.set('timeMin', tMin);
            qs.set('timeMax', tMax);
          }
        }
        if (pageToken) qs.set('pageToken', pageToken);

        const resp = await googleCalendarFetch<unknown>({
          accessToken,
          path: `/calendars/${encodeURIComponent(calRecord.google_calendar_id)}/events?${qs.toString()}`,
        });
        const parsed = googleEventsListResponseSchema.parse(resp.data || {});
        collected.push(...parsed.items);
        pageToken = parsed.nextPageToken;
        if (parsed.nextSyncToken) {
          nextSyncToken = parsed.nextSyncToken;
        }
        pages += 1;
      } while (pageToken && pages < 40);

      return { collected, nextSyncToken };
    };

    try {
      const canIncremental = Boolean(calRecord.sync_token && !options.fullResync && !useExplicitRange);
      let syncOutcome: {
        collected: Array<z.infer<typeof googleEventItemSchema>>;
        nextSyncToken?: string;
      };
      let calSyncAction: 'sync_full' | 'sync_incremental' | 'sync_resync' = canIncremental
        ? 'sync_incremental'
        : 'sync_full';

      if (canIncremental) {
        try {
          syncOutcome = await fetchCalendarPages('incremental');
        } catch (err) {
          if (err instanceof GoogleCalendarError && err.code === 'google_gone_or_sync_invalid') {
            // 410 SYNC_TOKEN_EXPIRED -> reset sync token & execute clean full resync
            await repo.update('google_calendars', userId, calRecord.id, {
              sync_token: null,
            });
            overallMode = 'full_fallback_after_410';
            calSyncAction = 'sync_resync';
            syncOutcome = await fetchCalendarPages('full');
          } else {
            throw err;
          }
        }
      } else {
        if (overallMode !== 'full_fallback_after_410') {
          overallMode = 'full';
        }
        syncOutcome = await fetchCalendarPages('full');
      }

      // On full sync (when not an incremental delta), detect any locally cached events removed on Google
      const seenGoogleIds = new Set<string>();
      for (const item of syncOutcome.collected) {
        seenGoogleIds.add(item.id);
        const key = `${calRecord.google_calendar_id}::${item.id}`;
        const existing = existingEventMap.get(key);
        const normalized = normalizeGoogleEventToRecord({
          raw: item,
          calendarRecordId: calRecord.id,
          googleCalendarId: calRecord.google_calendar_id,
          calendarTimeZone: calRecord.time_zone,
          existing,
        });

        if (item.status === 'cancelled') {
          totalCancelled += 1;
        } else {
          totalUpserted += 1;
        }

        if (existing) {
          const updated = await repo.update('google_calendar_events', userId, existing.id, normalized);
          if (updated) existingEventMap.set(key, updated);
        } else {
          const inserted = await repo.insert('google_calendar_events', userId, normalized);
          existingEventMap.set(key, inserted);
        }
      }

      // When a full unbounded resync runs, any stale non-cancelled local events absent from Google response
      // are removed cleanly so deleted events don't ghost after a 410 full resync
      if (calSyncAction !== 'sync_incremental' && !useExplicitRange) {
        for (const existing of existingEvents) {
          if (
            existing.google_calendar_id === calRecord.google_calendar_id &&
            !seenGoogleIds.has(existing.google_event_id)
          ) {
            await repo.remove('google_calendar_events', userId, existing.id);
            existingEventMap.delete(`${existing.google_calendar_id}::${existing.google_event_id}`);
          }
        }
      }

      const syncedIso = new Date().toISOString();
      await repo.update('google_calendars', userId, calRecord.id, {
        sync_token: syncOutcome.nextSyncToken ?? calRecord.sync_token ?? null,
        last_synced_at: syncedIso,
        sync_status: 'synced',
        sync_started_at: null,
        last_error_code: null,
      });

      await writeSafeAuditLog(repo, userId, {
        action: calSyncAction,
        google_calendar_id: calRecord.google_calendar_id,
        google_event_id: '',
        arc_request_id: null,
        status: 'success',
        error_code: null,
        event_count: syncOutcome.collected.length,
      });
    } catch (err) {
      const code = err instanceof GoogleCalendarError ? err.code : 'sync_failed';
      await repo.update('google_calendars', userId, calRecord.id, {
        sync_status: 'error',
        sync_started_at: null,
        last_error_code: code,
      });
      await writeSafeAuditLog(repo, userId, {
        action: calRecord.sync_token ? 'sync_incremental' : 'sync_full',
        google_calendar_id: calRecord.google_calendar_id,
        google_event_id: '',
        arc_request_id: null,
        status: 'failed',
        error_code: code,
        event_count: 0,
      });
      throw err;
    }
  }

  return {
    skipped: false,
    syncMode: overallMode,
    calendarsSynced: activeCalendarRecords.filter((c) => c.selected).length,
    eventsUpserted: totalUpserted,
    eventsCancelled: totalCancelled,
    lastSyncedAt: new Date().toISOString(),
  };
}

export async function syncGoogleCalendarsAndEvents(
  repo: ArcRepository,
  userId: string,
  options: SyncCalendarsOptions = {}
): Promise<SyncCalendarsSummary> {
  const existingInFlight = activeSyncByUser.get(userId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runPromise = runSyncCalendarsInternal(repo, userId, options).finally(() => {
    activeSyncByUser.delete(userId);
  });
  activeSyncByUser.set(userId, runPromise);
  return runPromise;
}

// ============================================================================
// Range Queries for Synced Events
// ============================================================================

export async function listSyncedCalendarEventsForRange(
  repo: ArcRepository,
  userId: string,
  options: {
    fromDate: string;
    toDate: string;
    timeZone?: string;
    calendarId?: string;
  }
): Promise<{
  calendars: GoogleCalendarRecord[];
  occurrences: ExpandedCalendarOccurrence[];
  lastSyncedAt: string | null;
}> {
  const [calendars, rawEvents] = await Promise.all([
    repo.list('google_calendars', userId),
    repo.list('google_calendar_events', userId),
  ]);

  const filteredEvents = options.calendarId
    ? rawEvents.filter((e) => e.google_calendar_id === options.calendarId)
    : rawEvents;

  const calNames: Record<string, string> = {};
  let lastSyncedAt: string | null = null;
  for (const c of calendars) {
    calNames[c.google_calendar_id] = c.summary || c.google_calendar_id;
    if (c.last_synced_at && (!lastSyncedAt || c.last_synced_at > lastSyncedAt)) {
      lastSyncedAt = c.last_synced_at;
    }
  }

  const occurrences = expandCalendarEventsForRange(
    filteredEvents,
    options.fromDate,
    options.toDate,
    resolveSafeTimeZone(options.timeZone),
    calNames
  );

  return {
    calendars,
    occurrences,
    lastSyncedAt,
  };
}

// ============================================================================
// Two-Way Google Calendar Event CRUD (Explicit Approval Required Upfront)
// ============================================================================

export async function createGoogleCalendarEvent(
  repo: ArcRepository,
  userId: string,
  rawInput: CreateCalendarEventInput,
  defaultTimeZone = DEFAULT_CALENDAR_TIMEZONE
): Promise<{
  event: GoogleCalendarEvent;
  deduplicated: boolean;
}> {
  const input = createCalendarEventInputSchema.parse(rawInput);
  const safeTz = resolveSafeTimeZone(input.timeZone || defaultTimeZone);
  const requestId = input.requestId || `arc-${crypto.randomUUID()}`;

  // 1. Idempotency check: never create a duplicate Google event if requestId already completed
  const existingEvents = await repo.list('google_calendar_events', userId);
  const alreadyCreated = existingEvents.find((ev) => ev.arc_request_id === requestId);
  if (alreadyCreated) {
    return { event: alreadyCreated, deduplicated: true };
  }

  const { accessToken, connection } = await getValidGoogleCalendarAccess(repo, userId, 'write');

  // Resolve target calendar record (matching 'primary' cleanly to stored primary calendar if synced)
  const calendars = await repo.list('google_calendars', userId);
  let targetCalRecord =
    calendars.find((c) => c.google_calendar_id === input.calendarId) ||
    (input.calendarId === 'primary' ? calendars.find((c) => c.is_primary) : undefined) ||
    null;

  const targetGoogleCalendarId = targetCalRecord?.google_calendar_id || input.calendarId;
  if (targetCalRecord && (targetCalRecord.access_role === 'reader' || targetCalRecord.access_role === 'freeBusyReader')) {
    throw new GoogleCalendarError({
      code: 'calendar_readonly',
      message: `Calendar "${targetCalRecord.summary || targetGoogleCalendarId}" is read-only; select an editable calendar to create events.`,
      status: 403,
    });
  }

  // Construct Google API event body
  const eventPayload: Record<string, unknown> = {
    summary: input.summary,
    description: input.description || '',
    location: input.location || '',
    extendedProperties: {
      private: {
        arcRequestId: requestId,
        arcSource: input.sourceAttribution,
      },
    },
  };
  if (input.attendees && input.attendees.length > 0) {
    eventPayload.attendees = Array.from(
      new Set(input.attendees.map((e) => e.trim().toLowerCase()).filter(Boolean))
    ).map((email) => ({ email }));
  }

  if (input.isAllDay) {
    const inclusiveEnd =
      input.endDate && input.endDate >= input.startDate ? input.endDate : input.startDate;
    const exclusiveEnd = addDaysToDateOnly(inclusiveEnd, 1);
    eventPayload.start = { date: input.startDate };
    eventPayload.end = { date: exclusiveEnd };
  } else {
    const startIso = zonedDateTimeToIso(input.startDate, input.startTime!, safeTz);
    let endIso: string;
    if (input.endTime) {
      const targetEndDate =
        input.endDate && input.endDate >= input.startDate ? input.endDate : input.startDate;
      endIso = zonedDateTimeToIso(targetEndDate, input.endTime, safeTz);
      if (Date.parse(endIso) <= Date.parse(startIso)) {
        endIso = addMinutesToIso(startIso, input.durationMinutes ?? 60);
      }
    } else {
      endIso = addMinutesToIso(startIso, input.durationMinutes ?? 60);
    }
    eventPayload.start = { dateTime: startIso, timeZone: safeTz };
    eventPayload.end = { dateTime: endIso, timeZone: safeTz };
  }

  // Send request to Google Calendar API (fail closed if Google does not confirm)
  let createdRaw: z.infer<typeof googleEventItemSchema>;
  try {
    const resp = await googleCalendarFetch<unknown>({
      accessToken,
      path: `/calendars/${encodeURIComponent(targetGoogleCalendarId)}/events`,
      method: 'POST',
      body: eventPayload,
    });
    createdRaw = googleEventItemSchema.parse(resp.data);
  } catch (err) {
    const errCode = err instanceof GoogleCalendarError ? err.code : 'create_failed';
    await writeSafeAuditLog(repo, userId, {
      action: 'create_event',
      google_calendar_id: targetGoogleCalendarId,
      google_event_id: '',
      arc_request_id: requestId,
      status: 'failed',
      error_code: errCode,
      event_count: 0,
    });
    throw err;
  }

  // Ensure calendar row exists before saving event record
  if (!targetCalRecord) {
    targetCalRecord = await repo.insert('google_calendars', userId, {
      connection_id: connection.id,
      google_calendar_id: targetGoogleCalendarId,
      summary: targetGoogleCalendarId === 'primary' ? connection.account_email || 'Primary Calendar' : targetGoogleCalendarId,
      description: '',
      time_zone: safeTz,
      access_role: 'owner',
      background_color: '',
      is_primary: targetGoogleCalendarId === 'primary',
      selected: true,
      sync_token: null,
      last_synced_at: new Date().toISOString(),
      sync_status: 'synced',
      sync_started_at: null,
      last_error_code: null,
    });
  }

  const normalized = normalizeGoogleEventToRecord({
    raw: createdRaw,
    calendarRecordId: targetCalRecord.id,
    googleCalendarId: targetCalRecord.google_calendar_id,
    calendarTimeZone: safeTz,
    fallbackSource: input.sourceAttribution,
  });
  normalized.arc_request_id = requestId;
  normalized.source_attribution = input.sourceAttribution;

  const saved = await repo.insert('google_calendar_events', userId, normalized);
  await writeSafeAuditLog(repo, userId, {
    action: 'create_event',
    google_calendar_id: saved.google_calendar_id,
    google_event_id: saved.google_event_id,
    arc_request_id: requestId,
    status: 'success',
    error_code: null,
    event_count: 1,
  });

  return { event: saved, deduplicated: false };
}

export async function updateGoogleCalendarEvent(
  repo: ArcRepository,
  userId: string,
  eventRecordId: string,
  rawPatch: UpdateCalendarEventInput,
  defaultTimeZone = DEFAULT_CALENDAR_TIMEZONE
): Promise<GoogleCalendarEvent> {
  const patch = updateCalendarEventInputSchema.parse(rawPatch);
  const existing = await repo.getById('google_calendar_events', userId, eventRecordId);
  if (!existing) {
    throw new GoogleCalendarError({
      code: 'event_not_found',
      message: 'Calendar event not found or unauthorized.',
      status: 404,
    });
  }

  if (patch.expectedEtag && existing.etag && patch.expectedEtag !== existing.etag) {
    throw new GoogleCalendarError({
      code: 'stale_event_conflict',
      message:
        'This event was updated since you opened it. Please refresh Calendar before applying edits.',
      status: 409,
      actionRequired: 'resync',
    });
  }

  const { accessToken } = await getValidGoogleCalendarAccess(repo, userId, 'write');
  const safeTz = resolveSafeTimeZone(patch.timeZone || existing.event_time_zone || defaultTimeZone);

  const googlePatch: Record<string, unknown> = {};
  if (patch.summary !== undefined) googlePatch.summary = patch.summary;
  if (patch.description !== undefined) googlePatch.description = patch.description;
  if (patch.location !== undefined) googlePatch.location = patch.location;
  if (patch.attendees !== undefined) {
    googlePatch.attendees = Array.from(
      new Set(patch.attendees.map((e) => e.trim().toLowerCase()).filter(Boolean))
    ).map((email) => ({ email }));
  }

  const nextIsAllDay = patch.isAllDay ?? existing.is_all_day;
  const hasTimeChange =
    patch.startDate !== undefined ||
    patch.endDate !== undefined ||
    patch.startTime !== undefined ||
    patch.endTime !== undefined ||
    patch.durationMinutes !== undefined ||
    patch.isAllDay !== undefined ||
    patch.timeZone !== undefined;

  if (hasTimeChange) {
    const startDate = patch.startDate || existing.start_date;
    if (nextIsAllDay) {
      const inclusiveEnd =
        patch.endDate && patch.endDate >= startDate
          ? patch.endDate
          : existing.end_date >= startDate
            ? existing.end_date
            : startDate;
      googlePatch.start = { date: startDate, timeZone: safeTz };
      googlePatch.end = { date: addDaysToDateOnly(inclusiveEnd, 1), timeZone: safeTz };
    } else {
      const existingStartTime =
        existing.start_at && !existing.is_all_day
          ? extractZonedParts(existing.start_at, safeTz).time24
          : '09:00';
      const startTime = patch.startTime || existingStartTime;
      const startIso = zonedDateTimeToIso(startDate, startTime, safeTz);

      let durationMins = patch.durationMinutes;
      if (!durationMins) {
        if (existing.start_at && existing.end_at) {
          const existingDur = Math.round(
            (Date.parse(existing.end_at) - Date.parse(existing.start_at)) / 60_000
          );
          durationMins = existingDur >= 5 ? existingDur : 60;
        } else {
          durationMins = 60;
        }
      }

      let endIso: string;
      if (patch.endTime) {
        const targetEndDate = patch.endDate && patch.endDate >= startDate ? patch.endDate : startDate;
        endIso = zonedDateTimeToIso(targetEndDate, patch.endTime, safeTz);
        if (Date.parse(endIso) <= Date.parse(startIso)) {
          endIso = addMinutesToIso(startIso, durationMins);
        }
      } else {
        endIso = addMinutesToIso(startIso, durationMins);
      }

      googlePatch.start = { dateTime: startIso, timeZone: safeTz };
      googlePatch.end = { dateTime: endIso, timeZone: safeTz };
    }
  }

  let updatedRaw: z.infer<typeof googleEventItemSchema>;
  try {
    const headers: Record<string, string> = {};
    if (existing.etag) {
      headers['If-Match'] = existing.etag;
    }
    const resp = await googleCalendarFetch<unknown>({
      accessToken,
      path: `/calendars/${encodeURIComponent(existing.google_calendar_id)}/events/${encodeURIComponent(
        existing.google_event_id
      )}`,
      method: 'PATCH',
      headers,
      body: googlePatch,
    });
    updatedRaw = googleEventItemSchema.parse(resp.data);
  } catch (err) {
    const errCode = err instanceof GoogleCalendarError ? err.code : 'update_failed';
    const isConflict = err instanceof GoogleCalendarError && err.status === 409;
    await writeSafeAuditLog(repo, userId, {
      action: 'update_event',
      google_calendar_id: existing.google_calendar_id,
      google_event_id: existing.google_event_id,
      arc_request_id: null,
      status: isConflict ? 'conflict' : 'failed',
      error_code: errCode,
      event_count: 0,
    });
    throw err;
  }

  const normalized = normalizeGoogleEventToRecord({
    raw: updatedRaw,
    calendarRecordId: existing.calendar_record_id,
    googleCalendarId: existing.google_calendar_id,
    calendarTimeZone: safeTz,
    existing,
  });

  const saved = await repo.update('google_calendar_events', userId, existing.id, normalized);
  if (!saved) {
    throw new GoogleCalendarError({
      code: 'local_cache_update_failed',
      message: 'Google event updated, but local cache update failed.',
      status: 500,
    });
  }

  await writeSafeAuditLog(repo, userId, {
    action: 'update_event',
    google_calendar_id: existing.google_calendar_id,
    google_event_id: existing.google_event_id,
    arc_request_id: null,
    status: 'success',
    error_code: null,
    event_count: 1,
  });

  return saved;
}

export async function deleteGoogleCalendarEvent(
  repo: ArcRepository,
  userId: string,
  eventRecordId: string
): Promise<{
  deleted: true;
  alreadyDeletedOnGoogle: boolean;
  googleEventId: string;
  summary: string;
}> {
  const existing = await repo.getById('google_calendar_events', userId, eventRecordId);
  if (!existing) {
    throw new GoogleCalendarError({
      code: 'event_not_found',
      message: 'Calendar event not found or unauthorized.',
      status: 404,
    });
  }

  const { accessToken } = await getValidGoogleCalendarAccess(repo, userId, 'write');
  let alreadyDeletedOnGoogle = false;

  try {
    await googleCalendarFetch<null>({
      accessToken,
      path: `/calendars/${encodeURIComponent(existing.google_calendar_id)}/events/${encodeURIComponent(
        existing.google_event_id
      )}`,
      method: 'DELETE',
    });
  } catch (err) {
    if (
      err instanceof GoogleCalendarError &&
      (err.status === 404 || err.status === 410)
    ) {
      alreadyDeletedOnGoogle = true;
    } else {
      const errCode = err instanceof GoogleCalendarError ? err.code : 'delete_failed';
      await writeSafeAuditLog(repo, userId, {
        action: 'delete_event',
        google_calendar_id: existing.google_calendar_id,
        google_event_id: existing.google_event_id,
        arc_request_id: null,
        status: 'failed',
        error_code: errCode,
        event_count: 0,
      });
      throw err;
    }
  }

  await repo.remove('google_calendar_events', userId, existing.id);
  await writeSafeAuditLog(repo, userId, {
    action: 'delete_event',
    google_calendar_id: existing.google_calendar_id,
    google_event_id: existing.google_event_id,
    arc_request_id: null,
    status: alreadyDeletedOnGoogle ? 'skipped' : 'success',
    error_code: alreadyDeletedOnGoogle ? 'already_deleted_on_google' : null,
    event_count: 1,
  });

  return {
    deleted: true,
    alreadyDeletedOnGoogle,
    googleEventId: existing.google_event_id,
    summary: existing.summary,
  };
}

export function isCalendarWriteScopeGranted(grantedScopes: string[]): boolean {
  return (
    grantedScopes.includes(GOOGLE_CALENDAR_EVENTS_SCOPE) ||
    grantedScopes.includes(GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE) ||
    grantedScopes.includes('https://www.googleapis.com/auth/calendar')
  );
}
