import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireApiAuth: vi.fn(),
  createClient: vi.fn(),
  sendNotification: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requireApiAuth: mocks.requireApiAuth,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

vi.mock('web-push', () => ({
  sendNotification: mocks.sendNotification,
}));

import { POST as postSubRoute } from '@/app/api/push/subscriptions/route';
import { POST as testPushRoute } from '@/app/api/push/test/route';
import { consumePushRateLimit } from '@/lib/push/push-rate-limit';
import { upsertUserPushSubscription } from '@/lib/push/push-vault';

const ORIGINAL_ENV = { ...process.env };

function makeSubscriptionBody(idx: number) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/rate-limit-device-${idx}`,
    keys: {
      p256dh:
        'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
    deviceLabel: `Device ${idx}`,
  };
}

describe('ARC Phase 3.3 Push Rate Limiting', () => {
  let tmpDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-push-ratelimit-'));
    process.env.ARC_DATA_DIR = tmpDir;
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY =
      'BTestPublicKeyValueForUnitTests1234567890';
    process.env.VAPID_PRIVATE_KEY = 'TestPrivateKeyValueForUnitTests';
    process.env.VAPID_SUBJECT = 'mailto:security@arc.local';
    mocks.sendNotification.mockResolvedValue({ statusCode: 201 });
  });

  afterEach(async () => {
    process.env = { ...ORIGINAL_ENV };
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('enforces server-only RPC lock and privileges in migration 0007_push_rate_limits.sql', async () => {
    const sqlPath = path.join(
      process.cwd(),
      'supabase',
      'migrations',
      '0007_push_rate_limits.sql'
    );
    const sql = await fs.readFile(sqlPath, 'utf8');

    expect(sql).toContain('create table if not exists public.push_rate_limits');
    expect(sql).toContain('create policy "push_rate_limits_deny_client"');
    expect(sql).toContain('as restrictive');
    expect(sql).toContain(
      'revoke all on table public.push_rate_limits from anon, authenticated, public;'
    );
    expect(sql).toContain(
      'grant all privileges on table public.push_rate_limits to service_role;'
    );
    expect(sql).toContain('for update');
    expect(sql).toContain(
      'revoke all on function public.consume_push_rate_limit(uuid, text, integer, integer, integer, integer, timestamptz) from public, anon, authenticated;'
    );
    expect(sql).toContain(
      'grant execute on function public.consume_push_rate_limit(uuid, text, integer, integer, integer, integer, timestamptz) to service_role;'
    );
  });

  it('enforces push_test 3/10min and 10/day limits, exact Retry-After, reset windows, and cross-user isolation', async () => {
    const filePath = path.join(tmpDir, 'rates.json');
    const t0 = Date.UTC(2026, 5, 15, 8, 0, 0);

    // Requests 1..3 allowed within 10 minutes
    for (let i = 0; i < 3; i += 1) {
      const res = await consumePushRateLimit(
        { userId: 'user-a', action: 'push_test', nowMs: t0 + i * 1000 },
        { localRateLimitsFile: filePath }
      );
      expect(res.allowed).toBe(true);
      expect(res.shortRemaining).toBe(2 - i);
      expect(res.longRemaining).toBe(9 - i);
    }

    // 4th request at +10s hits short 10-minute limit; retryAfter should wait until t0 + 600s (~590s)
    const blockedShort = await consumePushRateLimit(
      { userId: 'user-a', action: 'push_test', nowMs: t0 + 10_000 },
      { localRateLimitsFile: filePath }
    );
    expect(blockedShort.allowed).toBe(false);
    expect(blockedShort.limitScope).toBe('short_window');
    expect(blockedShort.retryAfterSeconds).toBe(590);

    // Cross-user isolation: user-b is completely unaffected
    const userBRes = await consumePushRateLimit(
      { userId: 'user-b', action: 'push_test', nowMs: t0 + 10_000 },
      { localRateLimitsFile: filePath }
    );
    expect(userBRes.allowed).toBe(true);
    expect(userBRes.shortRemaining).toBe(2);

    // Wait 11 minutes -> next 3 allowed (total 6)
    const t1 = t0 + 660_000;
    for (let i = 0; i < 3; i += 1) {
      const res = await consumePushRateLimit(
        { userId: 'user-a', action: 'push_test', nowMs: t1 + i * 1000 },
        { localRateLimitsFile: filePath }
      );
      expect(res.allowed).toBe(true);
    }

    // Wait another 11 minutes -> next 3 allowed (total 9)
    const t2 = t1 + 660_000;
    for (let i = 0; i < 3; i += 1) {
      const res = await consumePushRateLimit(
        { userId: 'user-a', action: 'push_test', nowMs: t2 + i * 1000 },
        { localRateLimitsFile: filePath }
      );
      expect(res.allowed).toBe(true);
    }

    // Wait another 11 minutes -> 10th request allowed (dailyRemaining reaches 0)
    const t3 = t2 + 660_000;
    const tenth = await consumePushRateLimit(
      { userId: 'user-a', action: 'push_test', nowMs: t3 },
      { localRateLimitsFile: filePath }
    );
    expect(tenth.allowed).toBe(true);
    expect(tenth.longRemaining).toBe(0);

    // Even after waiting another 15 minutes (short window clear!), 11th request hits 10/day cap
    const t4 = t3 + 900_000;
    const blockedDaily = await consumePushRateLimit(
      { userId: 'user-a', action: 'push_test', nowMs: t4 },
      { localRateLimitsFile: filePath }
    );
    expect(blockedDaily.allowed).toBe(false);
    expect(blockedDaily.limitScope).toBe('daily_window');
    expect(blockedDaily.retryAfterSeconds).toBeGreaterThan(80_000);

    // After 24h + 1s from t0, oldest entry expires and user-a can send again
    const tNextDay = t0 + 86_401_000;
    const afterDailyReset = await consumePushRateLimit(
      { userId: 'user-a', action: 'push_test', nowMs: tNextDay },
      { localRateLimitsFile: filePath }
    );
    expect(afterDailyReset.allowed).toBe(true);
  });

  it('enforces push_subscribe 5/10min limit, reset window, and preserves 20-device maximum', async () => {
    const filePath = path.join(tmpDir, 'rates-sub.json');
    const subsFile = path.join(tmpDir, 'push-subscriptions.json');
    const t0 = Date.UTC(2026, 5, 15, 9, 0, 0);

    for (let i = 0; i < 5; i += 1) {
      const res = await consumePushRateLimit(
        { userId: 'user-sub', action: 'push_subscribe', nowMs: t0 + i * 1000 },
        { localRateLimitsFile: filePath }
      );
      expect(res.allowed).toBe(true);
    }

    const sixth = await consumePushRateLimit(
      { userId: 'user-sub', action: 'push_subscribe', nowMs: t0 + 10_000 },
      { localRateLimitsFile: filePath }
    );
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBe(590);

    // Reset after 10 minutes
    const afterReset = await consumePushRateLimit(
      { userId: 'user-sub', action: 'push_subscribe', nowMs: t0 + 601_000 },
      { localRateLimitsFile: filePath }
    );
    expect(afterReset.allowed).toBe(true);

    // Preserve 20-device per-user cap in push-vault
    for (let d = 1; d <= 20; d += 1) {
      await upsertUserPushSubscription(
        'user-cap',
        {
          endpoint: `https://fcm.googleapis.com/fcm/send/cap-${d}`,
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
          deviceLabel: `Device ${d}`,
          userAgent: 'Test UA',
        },
        { localSubscriptionsFile: subsFile }
      );
    }

    await expect(
      upsertUserPushSubscription(
        'user-cap',
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/cap-21',
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
          deviceLabel: 'Device 21',
          userAgent: 'Test UA',
        },
        { localSubscriptionsFile: subsFile }
      )
    ).rejects.toThrow(/Maximum of 20/);
  });

  it('handles concurrent POST /api/push/test and POST /api/push/subscriptions atomically with HTTP 429 and Retry-After', async () => {
    // 1. Register a valid subscription for User A, then fire 7 concurrent POST /api/push/test calls
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'concurrent-test-user', email: 'a@arc.local' },
      errorResponse: null,
    });

    const subSetupRes = await postSubRoute(
      new NextRequest('http://localhost:3000/api/push/subscriptions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(makeSubscriptionBody(1)),
      })
    );
    expect(subSetupRes.status).toBe(201);

    const testResponses = await Promise.all(
      Array.from({ length: 7 }, () =>
        testPushRoute(
          new NextRequest('http://localhost:3000/api/push/test', {
            method: 'POST',
          })
        )
      )
    );

    const okTests = testResponses.filter((r) => r.status === 200);
    const rateLimitedTests = testResponses.filter((r) => r.status === 429);
    expect(okTests).toHaveLength(3);
    expect(rateLimitedTests).toHaveLength(4);
    for (const r of rateLimitedTests) {
      const retryAfter = Number(r.headers.get('Retry-After'));
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(600);
    }

    // 2. Fire 8 concurrent POST /api/push/subscriptions calls for User B -> 5 succeed (201), 3 return 429
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'concurrent-sub-user', email: 'b@arc.local' },
      errorResponse: null,
    });

    const subResponses = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        postSubRoute(
          new NextRequest('http://localhost:3000/api/push/subscriptions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(makeSubscriptionBody(100 + idx)),
          })
        )
      )
    );

    const okSubs = subResponses.filter((r) => r.status === 201);
    const limitedSubs = subResponses.filter((r) => r.status === 429);
    expect(okSubs).toHaveLength(5);
    expect(limitedSubs).toHaveLength(3);
    for (const r of limitedSubs) {
      const retryAfter = Number(r.headers.get('Retry-After'));
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(600);
    }
  });

  it('calls service-role Supabase RPC in Supabase mode and fails closed on RPC error', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://arc-test.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_secret_value';

    const rpcMock = vi.fn().mockResolvedValue({
      data: {
        allowed: false,
        retry_after_seconds: 245,
        limit_scope: 'short_window',
        short_remaining: 0,
        long_remaining: 7,
      },
      error: null,
    });
    mocks.createClient.mockReturnValue({ rpc: rpcMock });

    const blocked = await consumePushRateLimit({
      userId: 'user-supabase-1',
      action: 'push_test',
    });

    expect(blocked).toEqual({
      allowed: false,
      retryAfterSeconds: 245,
      limitScope: 'short_window',
      shortRemaining: 0,
      longRemaining: 7,
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'consume_push_rate_limit',
      expect.objectContaining({
        p_user_id: 'user-supabase-1',
        p_action: 'push_test',
        p_short_window_seconds: 600,
        p_short_limit: 3,
        p_long_window_seconds: 86400,
        p_long_limit: 10,
      })
    );

    // Fail closed if Supabase RPC fails
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'db down' } });
    await expect(
      consumePushRateLimit({ userId: 'user-supabase-1', action: 'push_test' })
    ).rejects.toThrow(/unavailable/i);
  });
});
