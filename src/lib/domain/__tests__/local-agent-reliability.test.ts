import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalAgentBridge,
  classifyLocalAgentFetchError,
  classifyLocalAgentHttpStatus,
} from '@/integrations/local-agent/local-agent-bridge';
import { deduplicateActivityIntervals, type TimelineEntry } from '@/lib/domain/productivity-intelligence';
import { upsertToastList } from '@/components/ui/ToastProvider';

describe('Local agent connection state classification', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('distinguishes timeout errors from offline sockets', () => {
    const timeoutErr = new DOMException('The operation timed out', 'TimeoutError');
    expect(classifyLocalAgentFetchError(timeoutErr).state).toBe('timeout');

    const abortErr = new Error('This operation was aborted');
    abortErr.name = 'AbortError';
    expect(classifyLocalAgentFetchError(abortErr).state).toBe('timeout');

    const offlineErr = new TypeError('fetch failed');
    expect(classifyLocalAgentFetchError(offlineErr).state).toBe('offline');
  });

  it('distinguishes 401 unpaired, 403 wrong_owner, 403 wrong_device, and generic HTTP errors', () => {
    expect(classifyLocalAgentHttpStatus(401, 'Unauthorized').state).toBe('unpaired');
    expect(classifyLocalAgentHttpStatus(403, 'Forbidden: different user account').state).toBe('wrong_owner');
    expect(classifyLocalAgentHttpStatus(403, 'Forbidden: mismatched device ID').state).toBe('wrong_device');
    expect(classifyLocalAgentHttpStatus(500, 'Boom').state).toBe('http_error');
  });

  it('reports online vs unpaired vs timeout cleanly from LocalAgentBridge.getStatus()', async () => {
    const token = 'test-pairing-token-123456';
    const fp = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
    const bridge = new LocalAgentBridge({ port: 47999, token });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          pairingConfigured: true,
          pairingFingerprint: fp,
          orbState: 'sleeping',
          emergencyStop: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const online = await bridge.getStatus();
    expect(online.reachable).toBe(true);
    expect(online.paired).toBe(true);
    expect(online.connectionState).toBe('online');
    expect(typeof online.latencyMs).toBe('number');
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/health');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          pairingConfigured: true,
          pairingFingerprint: 'different000',
          orbState: 'sleeping',
          emergencyStop: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const unpaired = await bridge.getStatus();
    expect(unpaired.reachable).toBe(true);
    expect(unpaired.paired).toBe(false);
    expect(unpaired.connectionState).toBe('unpaired');

    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    const timedOut = await bridge.getStatus();
    expect(timedOut.reachable).toBe(false);
    expect(timedOut.connectionState).toBe('timeout');
  });

  it('deduplicates concurrent in-flight getActivityStatus() calls', async () => {
    const bridge = new LocalAgentBridge({ port: 47998, token: 'dedupe-token' });
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return new Response(
        JSON.stringify({ ok: true, status: { captureState: 'capturing' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const [a, b, c] = await Promise.all([
      bridge.getActivityStatus(),
      bridge.getActivityStatus(),
      bridge.getActivityStatus(),
    ]);
    expect(calls).toBe(1);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(c.ok).toBe(true);
  });
});

describe('Activity app-name normalization and toast deduplication', () => {
  it('merges case-duplicate app names (Chrome vs chrome vs chrome.exe) inside deduplicateActivityIntervals', () => {
    const base: Omit<TimelineEntry, 'id' | 'appName' | 'startedAt' | 'endedAt' | 'durationSeconds'> = {
      source: 'local_agent',
      title: 'Web Browsing',
      subtitle: '',
      projectId: null,
      projectName: null,
      category: 'browsing',
      confidence: 'none',
      matchReason: '',
      manualOverride: false,
      dateKey: '2026-12-29',
      isIdle: false,
      isCalendarScheduled: false,
      isCompletedOutcome: false,
    };
    const res = deduplicateActivityIntervals([
      {
        ...base,
        id: '1',
        appName: 'chrome',
        startedAt: '2026-12-29T10:00:00.000Z',
        endedAt: '2026-12-29T10:15:00.000Z',
        durationSeconds: 900,
      },
      {
        ...base,
        id: '2',
        appName: 'Chrome',
        startedAt: '2026-12-29T10:15:00.000Z',
        endedAt: '2026-12-29T10:30:00.000Z',
        durationSeconds: 900,
      },
      {
        ...base,
        id: '3',
        appName: 'chrome.exe',
        startedAt: '2026-12-29T10:30:00.000Z',
        endedAt: '2026-12-29T10:40:00.000Z',
        durationSeconds: 600,
      },
    ]);
    expect(res.byAppSeconds.size).toBe(1);
    expect(res.byAppSeconds.get('Chrome')).toBe(2400);
  });

  it('replaces repeated toasts sharing a dedupeKey and increments repeatCount', () => {
    const first = upsertToastList([], {
      id: 't1',
      title: 'Local agent sync unavailable',
      description: 'Timed out',
      tone: 'amber',
      dedupeKey: 'local-agent-sync-error',
    });
    expect(first).toHaveLength(1);
    expect(first[0]?.repeatCount).toBe(1);

    const second = upsertToastList(first, {
      id: 't2',
      title: 'Local agent sync unavailable',
      description: 'Still busy',
      tone: 'amber',
      dedupeKey: 'local-agent-sync-error',
    });
    expect(second).toHaveLength(1);
    expect(second[0]?.id).toBe('t1');
    expect(second[0]?.description).toBe('Still busy');
    expect(second[0]?.repeatCount).toBe(2);
  });
});

describe('Local agent single-instance probe (compiled dist artifact)', () => {
  it('distinguishes compatible same pairing, different pairing, and unrelated servers', async () => {
    const distUrl = pathToFileURL(path.resolve(process.cwd(), 'local-agent/dist/index.js')).href;
    const mod = (await import(/* @vite-ignore */ distUrl)) as {
      probeExistingLocalAgent: (
        port: number,
        expectedFingerprint: string | null
      ) => Promise<
        | { status: 'absent' }
        | { status: 'compatible_same_pairing'; agentPid: number | null; captureState: string | null }
        | { status: 'compatible_different_pairing'; agentPid: number | null }
        | { status: 'unrelated' }
      >;
    };
    const { probeExistingLocalAgent } = mod;

    const server = http.createServer((req, res) => {
      if (req.url?.startsWith('/health')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            agentPid: 12345,
            pairingFingerprint: 'abc123def456',
            activityCaptureState: 'capturing',
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    try {
      const same = await probeExistingLocalAgent(addr.port, 'abc123def456');
      expect(same).toEqual({
        status: 'compatible_same_pairing',
        agentPid: 12345,
        captureState: 'capturing',
      });

      const diff = await probeExistingLocalAgent(addr.port, '000000000000');
      expect(diff).toEqual({
        status: 'compatible_different_pairing',
        agentPid: 12345,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const unrelated = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not arc</html>');
    });
    await new Promise<void>((resolve) => unrelated.listen(0, '127.0.0.1', () => resolve()));
    const addr2 = unrelated.address() as { port: number };
    try {
      const probe = await probeExistingLocalAgent(addr2.port, 'abc123def456');
      expect(probe.status).toBe('unrelated');
    } finally {
      await new Promise<void>((resolve) => unrelated.close(() => resolve()));
    }
  }, 15_000);
});
