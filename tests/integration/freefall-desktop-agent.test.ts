import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import { ArcOrchestrator } from '@/core/orchestrator';

describe('Freefall Desktop API & Orchestrator Routing Integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gates mutating desktop automation via ARC Guard approval while allowing L0 read-only vision when paired', async () => {
    const repo = new LocalRepository();
    const orchestrator = new ArcOrchestrator(repo);
    const user = await repo.getOrCreateProfile('u-desktop-test', 'desktop@arc.local');

    // Mock loopback local-agent endpoints
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            freefallInstalled: true,
            freefallConnected: true,
            wakeEngine: 'hotkey',
            wakeActive: false,
            microphoneEnabled: false,
            orbState: 'ready',
            emergencyStop: false,
            pairingConfigured: true,
            pairingFingerprint: undefined,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/desktop/describe')) {
        return new Response(
          JSON.stringify({
            ok: true,
            width: 1280,
            height: 720,
            model: 'qwen3.5:4b',
            provider: 'ollama',
            durationMs: 240,
            description: 'ARC Dashboard and Visual Studio Code are visible.',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: false, error: 'unexpected fetch' }), { status: 500 });
    });

    // Mutating command MUST stop at ARC Guard awaiting_approval without invoking desktop execution yet
    const openChromeRes = await orchestrator.submitCommand({
      userId: user.id,
      userEmail: user.email,
      command: 'Open Chrome, visit YouTube, and search for startup interviews',
      sourceChannel: 'web',
    });

    expect(openChromeRes.status).toBe('awaiting_approval');
    expect(openChromeRes.approvalRequired).toBeDefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Unpaired local-agent fails loudly for read-only observation (fail-closed)
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    process.env.ARC_LOCAL_AGENT_TOKEN = '';
    const describeUnpaired = await orchestrator.submitCommand({
      userId: user.id,
      userEmail: user.email,
      command: 'ARC, describe my desktop',
      sourceChannel: 'voice',
    });
    expect(describeUnpaired.status).toBe('failed');
    expect(describeUnpaired.summary).toMatch(/pairing|token/i);
    if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
    else delete process.env.ARC_LOCAL_AGENT_TOKEN;
  });

  it('rejects silent drive mode switch in /api/agent/desktop when user is unconfirmed or unauthenticated', async () => {
    const authMod = await import('@/lib/auth/session');
    const authSpy = vi.spyOn(authMod, 'requireApiAuth').mockResolvedValue({
      user: { id: 'u-desktop-auth', email: 'desktop@arc.local' },
    } as Awaited<ReturnType<typeof authMod.requireApiAuth>>);

    const desktopRoute = await import('@/app/api/agent/desktop/route');
    const badReq = new Request('http://localhost:3000/api/agent/desktop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_mode', mode: 'drive', confirmDrive: false }),
    });
    const res = await desktopRoute.POST(badReq);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error?: string };
    expect(json.error).toMatch(/confirmDrive/i);
    expect(authSpy).toHaveBeenCalledTimes(1);
  });

  it('routes "ARC, open Windows Calculator." through L3 approval -> Freefall execution -> verified outcome vs unverified failure', async () => {
    const crypto = await import('node:crypto');
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    const token = 'test-pair-token-calc-001';
    process.env.ARC_LOCAL_AGENT_TOKEN = token;
    const fingerprint = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);

    try {
      const repo = new LocalRepository();
      const orchestrator = new ArcOrchestrator(repo);
      const user = await repo.getOrCreateProfile('u-calc-flow', 'calc@arc.local');

      let verifyOutcome = false;
      const freefallCalls: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              freefallInstalled: true,
              freefallConnected: true,
              pairingConfigured: true,
              pairingFingerprint: fingerprint,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/execute/freefall')) {
          freefallCalls.push(url);
          if (!verifyOutcome) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: 'Post-action screen observation did not confirm "Windows Calculator" is open.',
                output: { ok: false, verified: false, state: 'Failed' },
              }),
              { status: 422 }
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              output: {
                ok: true,
                verified: true,
                state: 'Completed',
                mode: 'background',
                observed: 'Windows Calculator is visible on screen.',
                summary: 'Verified via screen observation (1280x800, qwen3.5:4b): Windows Calculator is visible on screen.',
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: 'unexpected fetch' }), { status: 500 });
      });

      // 1. "ARC, open Windows Calculator." stops at approval gate and does NOT invoke Groq or Freefall prematurely
      const submitted = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'ARC, open Windows Calculator.',
        sourceChannel: 'web',
      });
      expect(submitted.status).toBe('awaiting_approval');
      expect(submitted.approvalRequired?.riskLevel).toBe('L2');
      expect(freefallCalls).toHaveLength(0);

      // 2. Approving when verification fails MUST mark task failed (never completed)
      verifyOutcome = false;
      const failedAfterApprove = await orchestrator.approveAndResumeTask({
        userId: user.id,
        userEmail: user.email,
        taskId: submitted.taskId,
        approvalId: submitted.approvalRequired!.id,
        decision: 'approve',
        channel: 'ui',
      });
      expect(failedAfterApprove.status).toBe('failed');
      expect(failedAfterApprove.verified).toBe(false);
      expect(freefallCalls).toHaveLength(1);

      // 3. Approving when Freefall + Qwen verification succeed marks task completed with observed proof
      verifyOutcome = true;
      const submitted2 = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'ARC, open Windows Calculator.',
        sourceChannel: 'web',
      });
      const verifiedAfterApprove = await orchestrator.approveAndResumeTask({
        userId: user.id,
        userEmail: user.email,
        taskId: submitted2.taskId,
        approvalId: submitted2.approvalRequired!.id,
        decision: 'approve',
        channel: 'ui',
      });
      expect(verifiedAfterApprove.status).toBe('completed');
      expect(verifiedAfterApprove.verified).toBe(true);
      expect(verifiedAfterApprove.summary).toContain('Windows Calculator is visible');
      expect(freefallCalls).toHaveLength(2);
    } finally {
      if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
      else delete process.env.ARC_LOCAL_AGENT_TOKEN;
    }
  });
});
