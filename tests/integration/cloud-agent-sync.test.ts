import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAgentRuntimeMode, isCloudDeployment } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import {
  authenticateCloudDeviceToken,
  computeDeviceFreshness,
  deleteCloudAgentDevice,
  ingestCloudActivityAggregates,
  listCloudAgentDevices,
  recordDeviceHeartbeat,
  registerCloudAgentDevice,
  updateCloudAgentDevice,
} from '@/lib/integrations/cloud-agent-store';
import { createDefaultTrackingSettings } from '@/lib/domain/productivity-intelligence';
import { POST as heartbeatRoute } from '@/app/api/agent/cloud/heartbeat/route';
import { POST as cloudSyncRoute } from '@/app/api/agent/cloud/activity-sync/route';

describe('Cloud-compatible Windows Local Agent architecture', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ['VERCEL', 'VERCEL_ENV', 'ARC_AGENT_MODE', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
      savedEnv[k] = process.env[k];
    }
    // Use isolated local repository backend for integration tests
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.ARC_AGENT_MODE;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.restoreAllMocks();
  });

  it('detects local vs cloud mode and skips loopback 127.0.0.1 calls on Vercel', async () => {
    expect(isCloudDeployment()).toBe(false);
    expect(getAgentRuntimeMode()).toBe('local');

    process.env.VERCEL = '1';
    expect(isCloudDeployment()).toBe(true);
    expect(getAgentRuntimeMode()).toBe('cloud');

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const bridge = new LocalAgentBridge({ ownerUserId: 'user-cloud-mode', token: 'local-token' });
    const status = await bridge.getStatus();
    const act = await bridge.getActivityStatus();
    const preview = await bridge.getLocalActivityPreview();
    const sync = await bridge.syncActivity();

    expect(status.connectionState).toBe('cloud_mode');
    expect(status.reachable).toBe(false);
    expect(act.connectionState).toBe('cloud_mode');
    expect(preview.ok).toBe(false);
    expect(sync.connectionState).toBe('cloud_mode');
    expect(fetchSpy).not.toHaveBeenCalled();

    process.env.ARC_AGENT_MODE = 'local';
    expect(isCloudDeployment()).toBe(false);
  });

  it('classifies device freshness accurately without misrepresenting stale/offline data as live', () => {
    const now = Date.parse('2026-12-29T12:00:00.000Z');
    const base = {
      status: 'online' as const,
      last_seen_at: '2026-12-29T11:59:30.000Z',
      revoked_at: null,
      capture_state: 'capturing',
      pending_sync_count: 0,
      sync_requested_at: null,
      last_cloud_sync_at: null,
      emergency_stop_active: false,
    };

    expect(computeDeviceFreshness(base, now).freshness_state).toBe('online');
    expect(computeDeviceFreshness(base, now).is_live).toBe(true);

    expect(computeDeviceFreshness({ ...base, pending_sync_count: 3 }, now).freshness_state).toBe('sync_pending');
    expect(computeDeviceFreshness({ ...base, capture_state: 'paused' }, now).freshness_state).toBe('paused');
    expect(computeDeviceFreshness({ ...base, emergency_stop_active: true }, now).freshness_state).toBe('paused');

    const stale = computeDeviceFreshness({ ...base, last_seen_at: '2026-12-29T11:56:00.000Z' }, now);
    expect(stale.freshness_state).toBe('stale');
    expect(stale.is_live).toBe(false);

    const offline = computeDeviceFreshness({ ...base, last_seen_at: '2026-12-29T11:40:00.000Z' }, now);
    expect(offline.freshness_state).toBe('offline');
    expect(offline.is_live).toBe(false);

    expect(computeDeviceFreshness({ ...base, last_seen_at: null }, now).freshness_state).toBe('disconnected');
    expect(computeDeviceFreshness({ ...base, revoked_at: '2026-12-29T11:59:50.000Z' }, now).freshness_state).toBe('revoked');
  });

  it('pairs devices with one-time revocable tokens, enforces cross-user isolation, and rejects revoked credentials', async () => {
    const userA = `cloud-user-a-${Date.now()}`;
    const userB = `cloud-user-b-${Date.now()}`;

    const reg = await registerCloudAgentDevice({
      userId: userA,
      deviceName: 'UserA Laptop',
      heartbeatConsent: true,
      cloudSyncEnabled: false,
    });
    expect(reg.deviceToken.startsWith('arcdev_')).toBe(true);
    expect(reg.device.credential_prefix).toBe(reg.deviceToken.slice(0, 14));

    // Token must never appear in list responses
    const listedA = await listCloudAgentDevices(userA);
    expect(listedA).toHaveLength(1);
    expect(JSON.stringify(listedA)).not.toContain(reg.deviceToken);

    // Cross-user isolation: userB cannot see, modify, or delete userA's device
    const listedB = await listCloudAgentDevices(userB);
    expect(listedB).toHaveLength(0);
    expect(await updateCloudAgentDevice(userB, reg.device.id, { device_name: 'Hijacked' })).toBeNull();
    expect(await deleteCloudAgentDevice(userB, reg.device.id)).toBe(false);

    // Valid token authenticates; invalid token returns 401
    expect((await authenticateCloudDeviceToken('Bearer arcdev_invalidtoken000000000000')).ok).toBe(false);
    const validAuth = await authenticateCloudDeviceToken(`Bearer ${reg.deviceToken}`);
    expect(validAuth.ok).toBe(true);

    // Heartbeat works even when cloud_sync_enabled is false (separate consent!)
    const hbRes = await heartbeatRoute(
      new Request('https://arc.example.com/api/agent/cloud/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.deviceToken}`,
        },
        body: JSON.stringify({ capture_state: 'capturing', pending_sync_count: 2 }),
      })
    );
    expect(hbRes.status).toBe(200);
    const hbJson = (await hbRes.json()) as { ok: boolean; cloudSyncAllowed: boolean; device: { freshness_state: string } };
    expect(hbJson.ok).toBe(true);
    expect(hbJson.cloudSyncAllowed).toBe(false);
    expect(hbJson.device.freshness_state).toBe('sync_pending');

    // Disabling heartbeat consent blocks heartbeat independently (403)
    await updateCloudAgentDevice(userA, reg.device.id, { heartbeat_consent: false });
    const hbBlocked = await heartbeatRoute(
      new Request('https://arc.example.com/api/agent/cloud/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.deviceToken}`,
        },
        body: JSON.stringify({ capture_state: 'capturing' }),
      })
    );
    expect(hbBlocked.status).toBe(403);

    // Revoking immediately rejects device credentials on both heartbeat and sync routes
    await updateCloudAgentDevice(userA, reg.device.id, { revoke: true });
    expect((await authenticateCloudDeviceToken(`Bearer ${reg.deviceToken}`)).ok).toBe(false);

    const revokedSync = await cloudSyncRoute(
      new Request('https://arc.example.com/api/agent/cloud/activity-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.deviceToken}`,
        },
        body: JSON.stringify({ aggregates: [] }),
      })
    );
    expect(revokedSync.status).toBe(403);

    await deleteCloudAgentDevice(userA, reg.device.id);
  });

  it('enforces local_only privacy, strict payload schema, and concurrent multi-device idempotency', async () => {
    const userId = `cloud-sync-user-${Date.now()}`;
    const repo = getRepository();
    await repo.insert('activity_tracking_settings', userId, {
      ...createDefaultTrackingSettings(userId),
      tracking_enabled: true,
      paused: false,
      local_only: true,
      sync_aggregates_only: true,
    });

    // 1. Strict opt-in defaults: both heartbeat and cloud upload default to FALSE
    const defaultReg = await registerCloudAgentDevice({
      userId,
      deviceName: 'Default Consent PC',
    });
    expect(defaultReg.device.heartbeat_consent).toBe(false);
    expect(defaultReg.device.cloud_sync_enabled).toBe(false);
    await deleteCloudAgentDevice(userId, defaultReg.device.id);

    const dev1 = await registerCloudAgentDevice({
      userId,
      deviceName: 'Workstation',
      heartbeatConsent: true,
      cloudSyncEnabled: true,
    });
    const dev2 = await registerCloudAgentDevice({
      userId,
      deviceName: 'Laptop',
      heartbeatConsent: true,
      cloudSyncEnabled: true,
    });

    const startIso = new Date(Date.now() - 20 * 60_000).toISOString();
    const endIso = new Date(Date.now() - 5 * 60_000).toISOString();

    // 1. Strict schema rejects raw window titles, file paths, screenshots, keystrokes
    const badRes = await cloudSyncRoute(
      new Request('https://arc.example.com/api/agent/cloud/activity-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dev1.deviceToken}`,
        },
        body: JSON.stringify({
          aggregates: [
            {
              appName: 'Code',
              totalSeconds: 900,
              isIdle: false,
              startedAt: startIso,
              endedAt: endIso,
              windowTitle: 'Secret Document.docx',
            },
          ],
        }),
      })
    );
    expect(badRes.status).toBe(400);

    // 2. local_only: true blocks activity upload with 403 while heartbeat still succeeds
    const localOnlySync = await cloudSyncRoute(
      new Request('https://arc.example.com/api/agent/cloud/activity-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dev1.deviceToken}`,
        },
        body: JSON.stringify({
          aggregates: [
            { appName: 'Code', totalSeconds: 900, isIdle: false, startedAt: startIso, endedAt: endIso, category: 'coding' },
          ],
        }),
      })
    );
    expect(localOnlySync.status).toBe(403);

    const hbWhileLocalOnly = await recordDeviceHeartbeat({
      device: dev1.device,
      userId,
      captureState: 'capturing',
      localOnly: true,
    });
    expect(hbWhileLocalOnly.cloudSyncAllowed).toBe(false);
    expect(hbWhileLocalOnly.localOnly).toBe(true);

    // 3. Opt in (local_only: false) -> simultaneous duplicate syncs insert EXACTLY ONE row
    const sRows = await repo.list('activity_tracking_settings', userId);
    await repo.update('activity_tracking_settings', userId, sRows[0]!.id, { local_only: false });

    const payload = {
      aggregates: [
        { appName: 'Code', totalSeconds: 900, isIdle: false, startedAt: startIso, endedAt: endIso, category: 'coding' as const },
      ],
    };

    const [r1, r2] = await Promise.all([
      ingestCloudActivityAggregates({ device: dev1.device, userId, aggregates: payload.aggregates }),
      ingestCloudActivityAggregates({ device: dev1.device, userId, aggregates: payload.aggregates }),
    ]);
    expect(r1.acceptedCount + r2.acceptedCount).toBe(1);
    expect(r1.dedupedCount + r2.dedupedCount).toBe(1);

    // 4. Second device uploads its own aggregate cleanly with separate device_id attribution
    const rDev2 = await ingestCloudActivityAggregates({
      device: dev2.device,
      userId,
      aggregates: payload.aggregates,
    });
    expect(rDev2.acceptedCount).toBe(1);

    const events = await repo.list('activity_events', userId);
    expect(events).toHaveLength(2);
    expect(new Set(events.map((e) => e.device_id))).toEqual(new Set([dev1.device.id, dev2.device.id]));

    // 5. Cumulative aggregate updates on dev1: newer larger snapshot updates in-place; older smaller snapshot NEVER overwrites!
    const grownEndIso = new Date(Date.parse(endIso) + 5 * 60_000).toISOString();
    const growRes = await ingestCloudActivityAggregates({
      device: dev1.device,
      userId,
      aggregates: [{ appName: 'Code', totalSeconds: 1200, isIdle: false, startedAt: startIso, endedAt: grownEndIso, category: 'coding' }],
    });
    expect(growRes.acceptedCount).toBe(1);

    const staleRes = await ingestCloudActivityAggregates({
      device: dev1.device,
      userId,
      aggregates: [{ appName: 'Code', totalSeconds: 300, isIdle: false, startedAt: startIso, endedAt: endIso, category: 'coding' }],
    });
    expect(staleRes.acceptedCount).toBe(0);
    expect(staleRes.dedupedCount).toBe(1);

    const afterCum = await repo.list('activity_events', userId);
    expect(afterCum).toHaveLength(2); // still 1 row for dev1 + 1 row for dev2!
    const dev1Row = afterCum.find((e) => e.device_id === dev1.device.id)!;
    const dev2Row = afterCum.find((e) => e.device_id === dev2.device.id)!;
    expect(dev1Row.duration_seconds).toBe(1200);
    expect(dev2Row.duration_seconds).toBe(900);

    await deleteCloudAgentDevice(userId, dev1.device.id);
    await deleteCloudAgentDevice(userId, dev2.device.id);
  });

  it('validates HTTPS policy, offline queue recovery, backoff, and localOnly inside compiled CloudSyncWorker', async () => {
    const distUrl = pathToFileURL(path.resolve(process.cwd(), 'local-agent/dist/cloud-sync-worker.js')).href;
    const { CloudSyncWorker, validateCloudApiUrl } = (await import(/* @vite-ignore */ distUrl)) as {
      CloudSyncWorker: new (deps: Record<string, unknown>) => {
        getStatus: () => {
          pendingQueueCount: number;
          consecutiveFailures: number;
          backoffSeconds: number;
          revoked: boolean;
          lastCloudSyncAt: string | null;
        };
        enqueueFreshAggregates: () => number;
        syncNow: () => Promise<{ ok: boolean; acceptedCount?: number; error?: string }>;
        stop: () => void;
      };
      validateCloudApiUrl: (raw: string) => { ok: boolean; url?: string; error?: string };
    };

    expect(validateCloudApiUrl('http://insecure.example.com').ok).toBe(false);
    expect(validateCloudApiUrl('https://arc-sigma-wheat.vercel.app').ok).toBe(true);
    expect(validateCloudApiUrl('http://127.0.0.1:3000').ok).toBe(true);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-cloud-queue-'));
    const queueFile = path.join(tmpDir, 'cloud-sync-queue.json');
    const sampleAgg = [
      {
        appName: 'Code',
        totalSeconds: 600,
        isIdle: false,
        startedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        endedAt: new Date().toISOString(),
        entryCount: 2,
        projectId: null,
        category: 'coding',
        confidence: 'none',
      },
    ];

    try {
      // localOnly: true must enqueue ZERO items
      const localOnlyWorker = new CloudSyncWorker({
        queueFilePath: queueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: true }),
        getAggregatesForSync: () => ({ aggregates: sampleAgg, localOnly: true }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: vi.fn(),
      });
      expect(localOnlyWorker.enqueueFreshAggregates()).toBe(0);

      // Network failure persists queue & applies backoff
      const failFetch = vi.fn().mockRejectedValue(new Error('network down'));
      const worker1 = new CloudSyncWorker({
        queueFilePath: queueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: () => ({ aggregates: sampleAgg, localOnly: false }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: failFetch,
      });
      const failed = await worker1.syncNow();
      expect(failed.ok).toBe(false);
      expect(worker1.getStatus().pendingQueueCount).toBe(1);
      expect(worker1.getStatus().consecutiveFailures).toBe(1);
      expect(worker1.getStatus().backoffSeconds).toBeGreaterThan(0);
      worker1.stop();

      // Restart recovery: new worker instance loads persisted queue and flushes cleanly!
      const okFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ok: true, acceptedCount: 1, dedupedCount: 0, lastCloudSyncAt: new Date().toISOString() }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      const worker2 = new CloudSyncWorker({
        queueFilePath: queueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: () => ({ aggregates: [], localOnly: false }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: okFetch,
      });
      expect(worker2.getStatus().pendingQueueCount).toBe(1);
      const flushed = await worker2.syncNow();
      expect(flushed.ok).toBe(true);
      expect(flushed.acceptedCount).toBe(1);
      expect(worker2.getStatus().pendingQueueCount).toBe(0);
      worker2.stop();

      // Withdrawing cloudSyncEnabled clears pending outbound queue without losing local activity store
      const withdrawWorker = new CloudSyncWorker({
        queueFilePath: queueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: () => ({ aggregates: sampleAgg, localOnly: false }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: vi.fn(),
      }) as unknown as {
        enqueueFreshAggregates: () => number;
        configure: (patch: Record<string, unknown>) => { pendingQueueCount: number; lastError: string | null };
        getStatus: () => { pendingQueueCount: number; coalescedQueueCount: number; overflowArchivedCount: number };
        stop: () => void;
      };
      expect(withdrawWorker.enqueueFreshAggregates()).toBe(1);
      const afterWithdraw = withdrawWorker.configure({ cloudSyncEnabled: false });
      expect(afterWithdraw.pendingQueueCount).toBe(0);
      expect(afterWithdraw.lastError).toMatch(/withdrawn/i);
      withdrawWorker.stop();

      // Overflow safety: >500 unique items coalesce/archive rather than silently losing data
      const manyAggs = Array.from({ length: 505 }, (_, i) => ({
        appName: `App${i}`,
        totalSeconds: 60,
        isIdle: false,
        startedAt: new Date(Date.now() - (520 - i) * 60_000).toISOString(),
        endedAt: new Date(Date.now() - (519 - i) * 60_000).toISOString(),
        entryCount: 1,
        projectId: null,
        category: 'coding',
        confidence: 'none',
      }));
      const flushFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { aggregates?: unknown[] };
        const n = parsed.aggregates?.length || 0;
        return new Response(
          JSON.stringify({ ok: true, acceptedCount: n, dedupedCount: 0, lastCloudSyncAt: new Date().toISOString() }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });
      const overflowQueueFile = path.join(tmpDir, 'overflow-test-queue.json');
      const overflowWorker = new CloudSyncWorker({
        queueFilePath: overflowQueueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: (sinceIso?: string) => ({
          aggregates: sinceIso
            ? manyAggs.filter((a) => Date.parse(a.endedAt) > Date.parse(sinceIso))
            : manyAggs,
          localOnly: false,
        }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: flushFetch,
      }) as unknown as {
        enqueueFreshAggregates: () => number;
        recoverArchivedOverflow: () => number;
        configure: (patch: Record<string, unknown>) => { pendingQueueCount: number; overflowArchivedCount: number; lastError: string | null };
        syncNow: () => Promise<{ ok: boolean; acceptedCount?: number }>;
        getStatus: () => { pendingQueueCount: number; coalescedQueueCount: number; overflowArchivedCount: number; overflowWarning: string | null };
        stop: () => void;
      };
      overflowWorker.enqueueFreshAggregates();
      const oStat = overflowWorker.getStatus();
      expect(oStat.pendingQueueCount).toBe(500);
      expect(oStat.overflowArchivedCount).toBe(5);
      expect(oStat.overflowWarning).toMatch(/5 older aggregate\(s\) archived/i);
      const overflowFile = path.join(tmpDir, 'cloud-sync-overflow.json');
      const archived = JSON.parse(await fs.readFile(overflowFile, 'utf8')) as { archived: unknown[] };
      expect(archived.archived).toHaveLength(5);

      // Condition 3: Recover and sync archived records once active queue drains (no silent loss, no duplicates)
      let totalAccepted = 0;
      const seenStarts = new Set<string>();
      flushFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { aggregates?: Array<{ startedAt: string; appName: string }> };
        let accepted = 0;
        let deduped = 0;
        for (const a of parsed.aggregates || []) {
          const k = `${a.appName}|${a.startedAt}`;
          if (seenStarts.has(k)) deduped += 1;
          else {
            seenStarts.add(k);
            accepted += 1;
          }
        }
        totalAccepted += accepted;
        return new Response(
          JSON.stringify({ ok: true, acceptedCount: accepted, dedupedCount: deduped, lastCloudSyncAt: new Date().toISOString() }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });
      for (let i = 0; i < 6; i++) {
        const res = await overflowWorker.syncNow();
        expect(res.ok).toBe(true);
        if (overflowWorker.getStatus().pendingQueueCount === 0 && overflowWorker.getStatus().overflowArchivedCount === 0) {
          break;
        }
      }
      expect(totalAccepted).toBe(505);
      expect(overflowWorker.getStatus().pendingQueueCount).toBe(0);
      expect(overflowWorker.getStatus().overflowArchivedCount).toBe(0);
      await expect(fs.access(overflowFile)).rejects.toThrow();

      // Condition 4: Consent withdrawal clears BOTH active queue AND archived overflow file (prevents all uploads)
      const overflowWorker2 = new CloudSyncWorker({
        queueFilePath: overflowQueueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: () => ({ aggregates: manyAggs, localOnly: false }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: flushFetch,
      }) as unknown as typeof overflowWorker;
      overflowWorker2.enqueueFreshAggregates();
      expect(overflowWorker2.getStatus().overflowArchivedCount).toBe(5);
      const afterDualWithdraw = overflowWorker2.configure({ cloudSyncEnabled: false });
      expect(afterDualWithdraw.pendingQueueCount).toBe(0);
      expect(afterDualWithdraw.overflowArchivedCount).toBe(0);
      await expect(fs.access(overflowFile)).rejects.toThrow();
      const callsBefore = flushFetch.mock.calls.length;
      const blockedUpload = await overflowWorker2.syncNow();
      expect(blockedUpload.ok).toBe(false);
      expect(flushFetch.mock.calls.length).toBe(callsBefore);
      overflowWorker.stop();
      overflowWorker2.stop();

      // Revoked 403 stops worker cleanly and sets revoked flag
      const revokedFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, error: 'Device credential has been revoked.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const worker3 = new CloudSyncWorker({
        queueFilePath: queueFile,
        getActivityStats: () => ({ captureState: 'capturing', localOnly: false }),
        getAggregatesForSync: () => ({ aggregates: sampleAgg, localOnly: false }),
        isEmergencyStopped: () => false,
        getWakeEngine: () => 'hotkey',
        getFreefallAvailable: () => false,
        initialConfig: {
          cloudApiUrl: 'https://arc.example.com',
          deviceToken: 'arcdev_testtoken12345678901234567890',
          cloudSyncEnabled: true,
        },
        fetchFn: revokedFetch,
      });
      const rev = await worker3.syncNow();
      expect(rev.ok).toBe(false);
      expect(worker3.getStatus().revoked).toBe(true);
      worker3.stop();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
