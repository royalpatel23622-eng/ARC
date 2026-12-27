import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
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

import { GET as getDeliveriesRoute } from '@/app/api/push/deliveries/route';
import {
  GET as getSubsRoute,
  POST as postSubRoute,
} from '@/app/api/push/subscriptions/route';
import {
  DELETE as deleteSubRoute,
  PATCH as patchSubRoute,
} from '@/app/api/push/subscriptions/[id]/route';
import { POST as testPushRoute } from '@/app/api/push/test/route';
import {
  listUserPushSubscriptions,
  type PushVaultOptions,
} from '@/lib/push/push-vault';
import {
  isTrustedPushEndpointUrl,
  sanitizeInternalTargetUrl,
} from '@/lib/push/web-push-service';

const ORIGINAL_ENV = { ...process.env };

describe('ARC Phase 3.3 Push Security Audit Verification', () => {
  let tmpDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-push-sec-'));
    process.env.ARC_DATA_DIR = tmpDir;
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY =
      'BTestPublicKeyValueForUnitTests1234567890';
    process.env.VAPID_PRIVATE_KEY = 'SecretVapidPrivateKeyShouldNeverLeak';
    process.env.VAPID_SUBJECT = 'mailto:security@arc.local';
    process.env.ARC_CRON_SECRET = 'cron_secret_minimum_24_chars_value';
    mocks.sendNotification.mockResolvedValue({ statusCode: 201 });
  });

  afterEach(async () => {
    process.env = { ...ORIGINAL_ENV };
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('enforces server-only push_subscriptions isolation and least-privilege grants in migration 0006', async () => {
    const sqlPath = path.join(
      process.cwd(),
      'supabase',
      'migrations',
      '0006_push_and_briefings.sql'
    );
    const sql = await fs.readFile(sqlPath, 'utf8');

    // push_subscriptions MUST deny authenticated & anon via restrictive policy and grant ONLY to service_role
    expect(sql).toContain('create policy "push_subscriptions_deny_client"');
    expect(sql).toContain('as restrictive');
    expect(sql).toContain('to authenticated, anon');
    expect(sql).toContain('using (false)');
    expect(sql).toContain('with check (false)');
    expect(sql).toContain(
      'revoke all on table public.push_subscriptions from anon, authenticated, public;'
    );
    expect(sql).toContain(
      'grant all privileges on table public.push_subscriptions to service_role;'
    );
    expect(sql).not.toMatch(/grant\s+[^;]*on\s+table\s+public\.push_subscriptions\s+to\s+authenticated/i);

    // notification_deliveries: authenticated gets SELECT only; service_role gets ALL
    expect(sql).toContain('create policy "notification_deliveries_own_select"');
    expect(sql).toContain(
      'grant select on table public.notification_deliveries to authenticated;'
    );
    expect(sql).not.toMatch(
      /grant\s+[^;]*(insert|update|delete)[^;]*on\s+table\s+public\.notification_deliveries\s+to\s+authenticated/i
    );
    expect(sql).toContain(
      'grant all privileges on table public.notification_deliveries to service_role;'
    );

    // notification_preferences & briefing_reports: no DELETE for authenticated
    expect(sql).toContain(
      'grant select, insert, update on table public.notification_preferences to authenticated;'
    );
    expect(sql).toContain(
      'grant select, insert, update on table public.briefing_reports to authenticated;'
    );
    expect(sql).not.toMatch(
      /grant\s+[^;]*delete[^;]*on\s+table\s+public\.(notification_preferences|briefing_reports)\s+to\s+authenticated/i
    );
  });

  it('uses isolated service_role client credentials in Supabase mode and ignores any injected client', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://arc-test.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_secret_value';

    const eqCalls: Array<[string, string]> = [];
    const chain = {
      select: () => chain,
      eq: (col: string, val: string) => {
        eqCalls.push([col, val]);
        return chain;
      },
      order: async () => ({ data: [], error: null }),
    };
    mocks.createClient.mockReturnValue({
      from: (table: string) => {
        expect(table).toBe('push_subscriptions');
        return chain;
      },
    });

    const untrustedClient = {
      from: () => {
        throw new Error('Untrusted injected client MUST NEVER execute');
      },
    };

    const rows = await listUserPushSubscriptions('user-alpha', {
      supabaseClient: untrustedClient,
    } as unknown as PushVaultOptions);

    expect(rows).toEqual([]);
    expect(eqCalls).toEqual([['user_id', 'user-alpha']]);
    expect(mocks.createClient).toHaveBeenCalledWith(
      'https://arc-test.supabase.co',
      'sb_service_role_secret_value',
      expect.objectContaining({
        auth: expect.objectContaining({ persistSession: false }),
        global: {
          headers: {
            apikey: 'sb_service_role_secret_value',
            Authorization: 'Bearer sb_service_role_secret_value',
          },
        },
      })
    );

    // Fails closed if userId is empty
    await expect(listUserPushSubscriptions('   ')).rejects.toThrow(/userId/i);
  });

  it('isolates subscriptions and delivery history across users, blocks unauthenticated calls, and redacts secrets', async () => {
    // 1. Unauthenticated requests fail closed with 401
    mocks.requireApiAuth.mockResolvedValue({
      user: null,
      errorResponse: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const unauthSubs = await getSubsRoute();
    expect(unauthSubs.status).toBe(401);
    const unauthDeliv = await getDeliveriesRoute();
    expect(unauthDeliv.status).toBe(401);

    // 2. User A subscribes and dispatches a test notification
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'user-a', email: 'a@arc.local' },
      errorResponse: null,
    });

    const createReq = new NextRequest('http://localhost:3000/api/push/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/secret-endpoint-token-alpha',
        keys: {
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'secretAuthTokenAlpha123',
        },
        deviceLabel: 'User A Galaxy S24',
      }),
    });
    const createRes = await postSubRoute(createReq);
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      subscription: { id: string; endpoint_host: string };
    };
    expect(createBody.subscription.endpoint_host).toBe('fcm.googleapis.com');
    const createBodyStr = JSON.stringify(createBody);
    expect(createBodyStr).not.toContain('secret-endpoint-token-alpha');
    expect(createBodyStr).not.toContain('secretAuthTokenAlpha123');
    expect(createBodyStr).not.toContain('SecretVapidPrivateKeyShouldNeverLeak');

    // Test push creates delivery history for User A
    const testRes = await testPushRoute(
      new NextRequest('http://localhost:3000/api/push/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscriptionId: createBody.subscription.id }),
      })
    );
    expect(testRes.status).toBe(200);
    const testJson = await testRes.json();
    expect(JSON.stringify(testJson)).not.toContain('secret-endpoint-token-alpha');
    expect(JSON.stringify(testJson)).not.toContain('SecretVapidPrivateKeyShouldNeverLeak');

    // 3. Switch auth to User B and verify complete cross-user isolation
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'user-b', email: 'b@arc.local' },
      errorResponse: null,
    });

    const userBSubsRes = await getSubsRoute();
    expect(userBSubsRes.status).toBe(200);
    const userBSubsJson = (await userBSubsRes.json()) as { subscriptions: unknown[] };
    expect(userBSubsJson.subscriptions).toEqual([]);

    const userBDelivRes = await getDeliveriesRoute();
    expect(userBDelivRes.status).toBe(200);
    const userBDelivJson = (await userBDelivRes.json()) as { deliveries: unknown[] };
    expect(userBDelivJson.deliveries).toEqual([]);

    const userBPatchRes = await patchSubRoute(
      new NextRequest(
        `http://localhost:3000/api/push/subscriptions/${createBody.subscription.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deviceLabel: 'Hijacked' }),
        }
      ),
      { params: Promise.resolve({ id: createBody.subscription.id }) }
    );
    expect(userBPatchRes.status).toBe(404);

    const userBDeleteRes = await deleteSubRoute(
      new NextRequest(
        `http://localhost:3000/api/push/subscriptions/${createBody.subscription.id}`,
        { method: 'DELETE' }
      ),
      { params: Promise.resolve({ id: createBody.subscription.id }) }
    );
    expect(userBDeleteRes.status).toBe(404);

    const userBTestRes = await testPushRoute(
      new NextRequest('http://localhost:3000/api/push/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscriptionId: createBody.subscription.id }),
      })
    );
    expect(userBTestRes.status).toBe(400);

    // Confirm User A's subscription was NOT altered or removed by User B
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'user-a', email: 'a@arc.local' },
      errorResponse: null,
    });
    const userASubsAfter = await getSubsRoute();
    const userASubsJson = (await userASubsAfter.json()) as {
      subscriptions: Array<{ id: string; device_label: string }>;
    };
    expect(userASubsJson.subscriptions).toHaveLength(1);
    expect(userASubsJson.subscriptions[0].device_label).toBe('User A Galaxy S24');
  });

  it('blocks SSRF/arbitrary endpoints and rejects user-controlled push message payloads', async () => {
    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'user-ssrf', email: 'ssrf@arc.local' },
      errorResponse: null,
    });

    const unsafeEndpoints = [
      'http://fcm.googleapis.com/fcm/send/insecure',
      'https://127.0.0.1/webhook',
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost:8443/push',
      'https://evil.example.com/collect',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
    ];

    for (let idx = 0; idx < unsafeEndpoints.length; idx += 1) {
      const endpoint = unsafeEndpoints[idx];
      mocks.requireApiAuth.mockResolvedValue({
        user: { id: `user-ssrf-${idx}`, email: `ssrf${idx}@arc.local` },
        errorResponse: null,
      });
      expect(isTrustedPushEndpointUrl(endpoint)).toBe(false);
      const res = await postSubRoute(
        new NextRequest('http://localhost:3000/api/push/subscriptions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            endpoint,
            keys: {
              p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
              auth: 'tBHItJI5svbpez7KI4CCXg',
            },
          }),
        })
      );
      expect(res.status).toBe(400);
    }

    // Legitimate browser push gateways pass
    expect(
      isTrustedPushEndpointUrl('https://fcm.googleapis.com/fcm/send/abc123')
    ).toBe(true);
    expect(
      isTrustedPushEndpointUrl(
        'https://updates.push.services.mozilla.com/wpush/v2/abc123'
      )
    ).toBe(true);
    expect(
      isTrustedPushEndpointUrl('https://web.push.apple.com/Qxyz123')
    ).toBe(true);
    expect(
      isTrustedPushEndpointUrl('https://wns2-bn2p.notify.windows.com/?token=abc')
    ).toBe(true);

    // Reject arbitrary payload injection on POST /api/push/test
    const arbitraryPayloadRes = await testPushRoute(
      new NextRequest('http://localhost:3000/api/push/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Urgent Wire Transfer',
          body: 'Visit evil site',
          targetUrl: 'https://evil.example.com',
        }),
      })
    );
    expect(arbitraryPayloadRes.status).toBe(400);

    // Restrict internal notification targetUrl values strictly
    expect(sanitizeInternalTargetUrl('/briefings?reportId=rep_123')).toBe(
      '/briefings?reportId=rep_123'
    );
    expect(sanitizeInternalTargetUrl('/briefings?reportId=rep_123&autoplay=1')).toBe(
      '/briefings?reportId=rep_123&autoplay=1'
    );
    expect(sanitizeInternalTargetUrl('/briefings?reportId=rep_123&autoplay=yes&evil=1')).toBe(
      '/briefings?reportId=rep_123'
    );
    expect(sanitizeInternalTargetUrl('/briefings?autoplay=1')).toBe('/briefings?autoplay=1');
    expect(sanitizeInternalTargetUrl('https://evil.com')).toBe('/briefings');
    expect(sanitizeInternalTargetUrl('//evil.com')).toBe('/briefings');
    expect(sanitizeInternalTargetUrl('/plan?foo=bar')).toBe('/briefings');
  });
});
