import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

import { POST as cronPost } from '@/app/api/cron/briefings/route';
import {
  createRepositoryBriefingStore,
  createSupabaseCronBriefingStore,
} from '@/lib/briefings/cron-store';
import {
  BriefingExecutionError,
  extractSafeBriefingErrorInfo,
  sanitizeDiagnosticText,
} from '@/lib/briefings/diagnostics';
import { generateAndSaveBriefingReport } from '@/lib/briefings/generator';
import { LocalRepository } from '@/lib/db/local-repository';
import { listUserPushSubscriptions } from '@/lib/push/push-vault';

const ORIGINAL_ENV = { ...process.env };

function buildSupabaseCronMock(handlers: {
  prefsResult?: { data: unknown; error: unknown };
  profilesResult?: { data: unknown; error: unknown };
  deliverySelectResult?: { data: unknown; error: unknown };
  listTableError?: { table: string; error: unknown };
  briefingUpsertError?: unknown;
  pushSubsError?: unknown;
}) {
  const defaultOk = { data: [], error: null };
  return {
    from(table: string) {
      if (table === 'notification_preferences') {
        return {
          select: async () => handlers.prefsResult ?? { data: [], error: null },
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: async () => handlers.profilesResult ?? { data: [], error: null },
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      if (table === 'notification_deliveries') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () =>
                    handlers.deliverySelectResult ?? { data: null, error: null },
                }),
              }),
            }),
          }),
          upsert: () => ({
            select: () => ({
              single: async () => ({ data: { id: 'del-1' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'briefing_reports') {
        return {
          upsert: () => ({
            select: () => ({
              single: async () =>
                handlers.briefingUpsertError
                  ? { data: null, error: handlers.briefingUpsertError }
                  : { data: { id: 'rep-1' }, error: null },
            }),
          }),
        };
      }
      if (table === 'push_subscriptions') {
        return {
          select: () => ({
            eq: () => ({
              order: async () =>
                handlers.pushSubsError
                  ? { data: null, error: handlers.pushSubsError }
                  : { data: [], error: null },
            }),
          }),
        };
      }

      return {
        select: () => ({
          eq: async () => {
            if (handlers.listTableError?.table === table) {
              return { data: null, error: handlers.listTableError.error };
            }
            return defaultOk;
          },
        }),
      };
    },
  };
}

describe('ARC Phase 3.3 Cron Diagnostics & Error Preservation', () => {
  const secretCron = 'super_secret_cron_token_value_123456';
  const secretServiceRole = 'sb_secret_service_role_leak_check_value';

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ARC_ALLOWED_EMAIL = 'commander@example.com';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://arc-test.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = secretServiceRole;
    process.env.ARC_CRON_SECRET = secretCron;
    process.env.VAPID_PRIVATE_KEY = 'vapid_private_secret_should_never_log';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  it('redacts tokens, keys, JWTs, push endpoints, and emails from diagnostic text', () => {
    const raw =
      'Auth Bearer secret_tok_123 failed for founder@example.com with sb_secret_abc123 and gsk_xyz999 on https://fcm.googleapis.com/fcm/send/sub_tok p256dh=KEY123';
    const clean = sanitizeDiagnosticText(raw);
    expect(clean).not.toContain('secret_tok_123');
    expect(clean).not.toContain('founder@example.com');
    expect(clean).not.toContain('sb_secret_abc123');
    expect(clean).not.toContain('gsk_xyz999');
    expect(clean).not.toContain('sub_tok');
    expect(clean).not.toContain('KEY123');
    expect(clean).toContain('[REDACTED]');
    expect(clean).toContain('[EMAIL_REDACTED]');
    expect(clean).toContain('[PUSH_ENDPOINT_REDACTED]');
  });

  it('preserves Postgres stage, table, code, and message across cron-store and push-vault errors', async () => {
    mocks.createClient.mockReturnValue(
      buildSupabaseCronMock({
        listTableError: {
          table: 'google_calendar_events',
          error: {
            code: '42501',
            message: 'permission denied for table google_calendar_events',
            hint: 'Grant service_role access',
          },
        },
        pushSubsError: {
          code: '42501',
          message: 'permission denied for table push_subscriptions',
        },
      })
    );

    const store = createSupabaseCronBriefingStore();
    let caught: unknown = null;
    try {
      await store.list('google_calendar_events', 'user-1');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BriefingExecutionError);
    const info = extractSafeBriefingErrorInfo(caught);
    expect(info.stage).toBe('load_user_data');
    expect(info.table).toBe('google_calendar_events');
    expect(info.errorCode).toBe('42501');
    expect(info.message).toContain('permission denied for table google_calendar_events');
    expect(info.hint).toBe('Grant service_role access');

    let pushErr: unknown = null;
    try {
      await listUserPushSubscriptions('user-1');
    } catch (err) {
      pushErr = err;
    }
    expect(pushErr).toBeInstanceOf(BriefingExecutionError);
    const pushInfo = extractSafeBriefingErrorInfo(pushErr);
    expect(pushInfo.stage).toBe('push_subscriptions_read');
    expect(pushInfo.table).toBe('push_subscriptions');
    expect(pushInfo.errorCode).toBe('42501');
  });

  it('logs structured stage, code, and correlationId on cron 500 without leaking secrets', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T02:30:02.000Z')); // 08:00:02 IST (inside morning catchup window)

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.createClient.mockReturnValue(
      buildSupabaseCronMock({
        prefsResult: {
          data: [
            {
              id: 'pref-1',
              user_id: 'user-1',
              push_enabled: true,
              morning_briefing_enabled: true,
              morning_time: '07:00',
              nightly_review_enabled: true,
              nightly_time: '21:00',
              timezone: 'Asia/Kolkata',
              quiet_hours_enabled: true,
              quiet_hours_start: '22:30',
              quiet_hours_end: '06:30',
              categories: {
                briefings: true,
                calendar: true,
                study: true,
                tasks: true,
                business: true,
                gmail: true,
              },
            },
          ],
          error: null,
        },
        profilesResult: {
          data: [
            {
              id: 'user-1',
              email: 'commander@example.com',
              display_name: 'Commander',
              timezone: 'Asia/Kolkata',
              daily_study_goal_minutes: 240,
            },
          ],
          error: null,
        },
        briefingUpsertError: {
          code: '42501',
          message: `permission denied for table briefing_reports (Bearer ${secretCron} ${secretServiceRole})`,
          hint: 'Verify service_role privileges on briefing_reports',
        },
      })
    );

    const res = await cronPost(
      new NextRequest('https://arc.example.com/api/cron/briefings', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secretCron}` },
      })
    );

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; correlationId: string };
    expect(body.error).toBe('Scheduled briefing run encountered an internal error.');
    expect(body.correlationId).toBeTruthy();
    expect(res.headers.get('x-arc-correlation-id')).toBe(body.correlationId);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [prefix, payload] = errorSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(prefix).toContain('execution failed');
    expect(payload.correlationId).toBe(body.correlationId);
    expect(payload.stage).toBe('briefing_upsert');
    expect(payload.table).toBe('briefing_reports');
    expect(payload.errorCode).toBe('42501');
    expect(payload.errorName).toBe('BriefingExecutionError');
    expect(String(payload.message)).toContain('permission denied for table briefing_reports');

    const serializedLogs = JSON.stringify(errorSpy.mock.calls);
    expect(serializedLogs).not.toContain(secretCron);
    expect(serializedLogs).not.toContain(secretServiceRole);
    expect(serializedLogs).not.toContain('vapid_private_secret_should_never_log');
    expect(serializedLogs).not.toContain('commander@example.com');
  });

  it('skips malformed calendar event timestamps safely without failing briefing generation', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-diag-cal-'));

    try {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
      const profile = await repo.getOrCreateProfile('u-cal', 'cal@example.com');

      const cal = await repo.insert('google_calendars', 'u-cal', {
        google_calendar_id: 'primary',
        summary: 'Primary',
        is_primary: true,
        selected: true,
      });

      await repo.insert('google_calendar_events', 'u-cal', {
        calendar_record_id: cal.id,
        google_calendar_id: 'primary',
        google_event_id: 'ev-valid',
        status: 'confirmed',
        summary: 'Valid Morning Sync',
        is_all_day: false,
        start_at: '2026-12-13T04:30:00.000Z',
        end_at: '2026-12-13T05:30:00.000Z',
        start_date: '2026-12-13',
        end_date: '2026-12-13',
      });
      await repo.insert('google_calendar_events', 'u-cal', {
        calendar_record_id: cal.id,
        google_calendar_id: 'primary',
        google_event_id: 'ev-broken',
        status: 'confirmed',
        summary: 'PrivateBrokenSummaryShouldNotLog',
        is_all_day: false,
        start_at: 'not-a-valid-timestamp',
        end_at: 'not-a-valid-timestamp',
        start_date: '2026-12-13',
        end_date: '2026-12-13',
      });

      const report = await generateAndSaveBriefingReport({
        store: createRepositoryBriefingStore(repo),
        userId: 'u-cal',
        profile,
        reportType: 'morning',
        reportDate: '2026-12-13',
        timeZone: 'Asia/Kolkata',
      });

      expect(report.sections.calendarSummary.events).toHaveLength(1);
      expect(report.sections.calendarSummary.events[0].summary).toBe('Valid Morning Sync');
      expect(warnSpy).toHaveBeenCalled();
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('PrivateBrokenSummaryShouldNotLog');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
