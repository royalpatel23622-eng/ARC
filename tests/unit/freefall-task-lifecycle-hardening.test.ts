import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArcOrchestrator } from '@/core/orchestrator';
import { LocalRepository } from '@/lib/db/local-repository';
import { resolveLocalFreefallConfig } from '../../local-agent/src/freefall-config';
import type { FreefallManager } from '../../local-agent/src/freefall-manager';
import { FreefallTaskRunner } from '../../local-agent/src/freefall-task-runner';

function makeValidJpegBase64(width = 1280, height = 800): string {
  const buf = Buffer.alloc(32);
  let i = 0;
  buf[i++] = 0xff;
  buf[i++] = 0xd8;
  buf[i++] = 0xff;
  buf[i++] = 0xc0;
  buf.writeUInt16BE(17, i);
  i += 2;
  buf[i++] = 8;
  buf.writeUInt16BE(height, i);
  i += 2;
  buf.writeUInt16BE(width, i);
  i += 2;
  buf[i++] = 3;
  i = 30;
  buf[i++] = 0xff;
  buf[i++] = 0xd9;
  return buf.toString('base64');
}

function makeVisionResponse(verified: boolean, observed: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ verified, observed }) } }],
    }),
    { status: 200 }
  );
}

function makeLaunchManager(opts?: {
  onExecuteLiveLines?: (lines: string[], signal?: AbortSignal) => Promise<{
    ok: boolean;
    backend: string;
    actionsDispatched: number;
    lineResults: Array<{ line: string; verb: string; injected: boolean; events: number; error: string | null }>;
    error?: string;
  }>;
  onStop?: () => Promise<unknown>;
  onTasks?: () => Promise<unknown>;
  initialConnected?: boolean;
}) {
  let currentMode = 'dry-run';
  let runningFlag = false;
  const stopCalls: string[] = [];

  const manager = {
    isConnected: () => opts?.initialConnected ?? true,
    getMode: () => currentMode,
    setTaskRunning: vi.fn((active: boolean) => {
      runningFlag = active;
    }),
    isTaskRunningFlag: () => runningFlag,
    ensureConnected: vi.fn(async () => undefined),
    setMode: vi.fn(async (next: string) => {
      currentMode = next;
      return { mode: next, mcpModeApplied: true };
    }),
    callTool: vi.fn(async (name: string) => {
      if (name === 'freefall_observe') {
        return {
          content: [
            { type: 'text', text: JSON.stringify({ seq: 1, mode: currentMode }) },
            { type: 'image', data: makeValidJpegBase64(), mimeType: 'image/jpeg' },
          ],
        };
      }
      if (name === 'freefall_stop') {
        stopCalls.push('freefall_stop');
        if (opts?.onStop) return opts.onStop();
        return { content: [{ type: 'text', text: JSON.stringify({ stopped: true }) }] };
      }
      if (name === 'freefall_tasks') {
        if (opts?.onTasks) return opts.onTasks();
        return { content: [{ type: 'text', text: JSON.stringify([]) }] };
      }
      return { content: [{ type: 'text', text: '{}' }] };
    }),
    executeLiveWindowsLines: vi.fn(async (lines: string[], _timeout?: number, signal?: AbortSignal) => {
      if (opts?.onExecuteLiveLines) {
        return opts.onExecuteLiveLines(lines, signal);
      }
      return {
        ok: true,
        backend: 'sendinput',
        actionsDispatched: 12,
        lineResults: lines.map((line) => ({
          line,
          verb: line.split(' ')[0],
          injected: !line.startsWith('wait'),
          events: line.startsWith('wait') ? 0 : 2,
          error: null,
        })),
      };
    }),
  };

  return {
    manager: manager as unknown as FreefallManager,
    raw: manager,
    stopCalls,
    getMode: () => currentMode,
    getRunningFlag: () => runningFlag,
  };
}

describe('Freefall Task Lifecycle Hardening, Cancellation, Recovery & Sequential Execution', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. releases lock and clears active task cleanly on successful execution', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, getMode, getRunningFlag } = makeLaunchManager();
    const runner = new FreefallTaskRunner(manager, config);

    const res = await runner.runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      taskId: 't-success-1',
      executionId: 'exec-success-1',
      fetchFn: vi.fn(async () => makeVisionResponse(true, 'Calculator is open.')) as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.lifecycleState).toBe('completed');
    expect(runner.isRunning()).toBe(false);
    expect(runner.getActiveTaskSummary()).toBeNull();
    expect(getRunningFlag()).toBe(false);
    expect(getMode()).toBe('dry-run');
  });

  it('2. releases lock cleanly when execution throws or dispatches 0 actions', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, getMode, getRunningFlag } = makeLaunchManager({
      onExecuteLiveLines: async () => {
        throw new Error('SendInput failed due to locked desktop');
      },
    });
    const runner = new FreefallTaskRunner(manager, config);

    const res = await runner.runTask({
      command: 'Open Chrome',
      mode: 'background',
      taskId: 't-fail-2',
    });

    expect(res.ok).toBe(false);
    expect(res.state).toBe('Failed');
    expect(res.lifecycleState).toBe('failed');
    expect(runner.isRunning()).toBe(false);
    expect(runner.getActiveTaskSummary()).toBeNull();
    expect(getRunningFlag()).toBe(false);
    expect(getMode()).toBe('dry-run');
  });

  it('3. releases lock after post-action vision verification failure so subsequent tasks are NOT blocked', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, getMode, getRunningFlag } = makeLaunchManager();
    const runner = new FreefallTaskRunner(manager, config);

    const first = await runner.runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      taskId: 't-unverified-1',
      fetchFn: vi.fn(async () =>
        makeVisionResponse(false, 'Only the ARC dashboard is visible.')
      ) as unknown as typeof fetch,
    });

    expect(first.ok).toBe(false);
    expect(first.verified).toBe(false);
    expect(first.lifecycleState).toBe('failed');
    expect(runner.isRunning()).toBe(false);
    expect(getRunningFlag()).toBe(false);
    expect(getMode()).toBe('dry-run');

    // Subsequent task starts cleanly right after verification failure
    const second = await runner.runTask({
      command: 'Open Chrome',
      mode: 'background',
      taskId: 't-chrome-after-fail',
      fetchFn: vi.fn(async () =>
        makeVisionResponse(true, 'Google Chrome window is open.')
      ) as unknown as typeof fetch,
    });
    expect(second.ok).toBe(true);
    expect(second.verified).toBe(true);
    expect(runner.isRunning()).toBe(false);
  });

  it('4. Emergency Stop interrupts active task immediately, invokes freefall_stop, and clears lock', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, stopCalls, getRunningFlag } = makeLaunchManager();
    const runner = new FreefallTaskRunner(manager, config, { stopPollIntervalMs: 10 });

    // Simulate slow Ollama vision verification waiting on AbortSignal
    const hungVisionFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const runningPromise = runner.runTask({
      command: 'Open Windows Calculator',
      mode: 'background',
      fetchFn: hungVisionFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 25));
    expect(runner.isRunning()).toBe(true);

    const stopRes = await runner.stopActiveTask('Emergency stop activated.', 'interrupted');
    const taskOutcome = await runningPromise;

    expect(stopRes.stopped).toBe(true);
    expect(stopCalls).toContain('freefall_stop');
    expect(taskOutcome.ok).toBe(false);
    expect(taskOutcome.state).toBe('Interrupted');
    expect(taskOutcome.lifecycleState).toBe('interrupted');
    expect(runner.isRunning()).toBe(false);
    expect(getRunningFlag()).toBe(false);
  });

  it('5. Cancel propagates from ARC /api/agent/tasks to Freefall and surfaces error when stop fails', async () => {
    const authMod = await import('@/lib/auth/session');
    const dbMod = await import('@/lib/db');
    const repo = new LocalRepository(
      path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-cancel-route-')), 'store.json')
    );
    const user = await repo.getOrCreateProfile('u-cancel-route', 'cancel@arc.local');
    vi.spyOn(authMod, 'requireApiAuth').mockResolvedValue({
      user: { id: user.id, email: user.email },
    } as Awaited<ReturnType<typeof authMod.requireApiAuth>>);
    vi.spyOn(dbMod, 'getRepository').mockReturnValue(repo);

    const task = await repo.insert('agent_tasks', user.id, {
      title: 'Open Chrome',
      raw_command: 'Open Chrome',
      domain: 'Operations',
      skill_id: 'computer',
      risk_level: 'L2',
      status: 'executing',
      plan_steps: [],
      execution_context: {},
    });

    const stopPayloads: unknown[] = [];
    let allowStop = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/desktop/stop')) {
        stopPayloads.push(JSON.parse(String(init?.body || '{}')));
        if (!allowStop) {
          return new Response(
            JSON.stringify({ ok: false, stillRunning: true, error: 'Freefall task refused to stop.' }),
            { status: 409 }
          );
        }
        return new Response(JSON.stringify({ ok: true, taskId: task.id }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unexpected fetch' }), { status: 500 });
    });

    const tasksRoute = await import('@/app/api/agent/tasks/route');

    // 5a. When stop fails because Freefall task is still running, return 409 loudly
    allowStop = false;
    const failCancelRes = await tasksRoute.POST(
      new Request('http://localhost:3000/api/agent/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'cancel', taskId: task.id, reason: 'Stop Chrome' }),
      })
    );
    expect(failCancelRes.status).toBe(409);
    const failJson = (await failCancelRes.json()) as { error?: string; stillRunning?: boolean };
    expect(failJson.stillRunning).toBe(true);
    expect(failJson.error).toMatch(/refused to stop/i);

    // 5b. When stop succeeds, ARC task transitions to cancelled cleanly
    allowStop = true;
    const okCancelRes = await tasksRoute.POST(
      new Request('http://localhost:3000/api/agent/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'cancel', taskId: task.id, reason: 'User cancelled' }),
      })
    );
    expect(okCancelRes.status).toBe(200);
    const okJson = (await okCancelRes.json()) as { task?: { status?: string }; localAgentStopped?: boolean };
    expect(okJson.task?.status).toBe('cancelled');
    expect(okJson.localAgentStopped).toBe(true);
    expect(stopPayloads).toHaveLength(2);
  });

  it('6. enforces hard overall timeout across launchTarget + hung vision verification and releases lock', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, stopCalls, getMode, getRunningFlag } = makeLaunchManager();
    const runner = new FreefallTaskRunner(manager, config, { stopPollIntervalMs: 10 });

    const hungVisionFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Timed out abort');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const timedOut = await runner.runTask({
      command: 'Open Notepad',
      mode: 'background',
      timeoutMs: 80,
      fetchFn: hungVisionFetch as unknown as typeof fetch,
    });

    expect(timedOut.ok).toBe(false);
    expect(timedOut.state).toBe('Failed');
    expect(timedOut.lifecycleState).toBe('timed_out');
    expect(stopCalls).toContain('freefall_stop');
    expect(runner.isRunning()).toBe(false);
    expect(getRunningFlag()).toBe(false);
    expect(getMode()).toBe('dry-run');
  });

  it('7. reconciles stale persisted active locks on Local Agent startup without hanging subsequent runs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-runner-recover-'));
    const stateFilePath = path.join(tmpDir, 'local-agent-tasks.json');
    await fs.writeFile(
      stateFilePath,
      JSON.stringify({
        version: 1,
        activeLock: {
          correlationId: 'ff_a9d8ba0c-2f5',
          taskId: 'ff_a9d8ba0c-2f5',
          remoteFreefallTaskId: null,
          executionId: 'exec_orphan_1',
          commandSummary: 'Open Windows Calculator',
          lifecycleState: 'running',
          startedAt: new Date(Date.now() - 120000).toISOString(),
        },
        history: [
          {
            correlationId: 'ff_a9d8ba0c-2f5',
            taskId: 'ff_a9d8ba0c-2f5',
            executionId: 'exec_orphan_1',
            commandSummary: 'Open Windows Calculator',
            mode: 'background',
            provider: 'ollama:qwen3.5:4b',
            state: 'Running',
            lifecycleState: 'running',
            startedAt: new Date(Date.now() - 120000).toISOString(),
            endedAt: null,
            durationMs: null,
            notes: [],
            error: null,
          },
        ],
      }),
      'utf8'
    );

    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager } = makeLaunchManager({
      onTasks: async () => ({ content: [{ type: 'text', text: JSON.stringify([]) }] }),
    });
    const restartedRunner = new FreefallTaskRunner(manager, config, { stateFilePath });

    // Before reconciliation, runner blocks blindly claiming lock until startup reconciliation verifies Freefall is idle
    expect(restartedRunner.isRunning()).toBe(true);

    const recon = await restartedRunner.reconcileOnStartup();
    expect(recon.activeBlockError).toBeNull();
    expect(recon.staleClearedCount).toBe(1);
    expect(restartedRunner.isRunning()).toBe(false);

    const repairedHistory = restartedRunner.getHistory();
    expect(repairedHistory[0]?.state).toBe('Interrupted');
    expect(repairedHistory[0]?.lifecycleState).toBe('interrupted');

    // New task runs cleanly right after startup recovery
    const nextRun = await restartedRunner.runTask({
      command: 'Open Chrome',
      mode: 'background',
      fetchFn: vi.fn(async () => makeVisionResponse(true, 'Chrome is open.')) as unknown as typeof fetch,
    });
    expect(nextRun.ok).toBe(true);
  });

  it('8. blocks concurrent second desktop task while first is genuinely running or cancelling', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    let releaseFirst!: () => void;
    const gatePromise = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const { manager } = makeLaunchManager({
      onExecuteLiveLines: async (lines) => {
        await gatePromise;
        return {
          ok: true,
          backend: 'sendinput',
          actionsDispatched: 10,
          lineResults: lines.map((line) => ({ line, verb: 'press', injected: true, events: 2, error: null })),
        };
      },
    });
    const runner = new FreefallTaskRunner(manager, config);

    const firstPromise = runner.runTask({
      command: 'Open Calculator',
      mode: 'background',
      fetchFn: vi.fn(async () => makeVisionResponse(true, 'Calculator is open.')) as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 20));
    await expect(
      runner.runTask({
        command: 'Open Chrome',
        mode: 'background',
      })
    ).rejects.toThrow(/already running/i);

    releaseFirst();
    const firstDone = await firstPromise;
    expect(firstDone.ok).toBe(true);
    expect(runner.isRunning()).toBe(false);
  });

  it('9. executes sequential Open Calculator -> Open Chrome -> Open Notepad on one Local Agent without restarts', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager, getMode } = makeLaunchManager();
    const runner = new FreefallTaskRunner(manager, config);

    const apps = [
      { cmd: 'Open Calculator', observed: 'Windows Calculator is visible.' },
      { cmd: 'Open Chrome', observed: 'Google Chrome is visible.' },
      { cmd: 'Open Notepad', observed: 'Notepad is visible.' },
    ];

    for (const app of apps) {
      const res = await runner.runTask({
        command: app.cmd,
        mode: 'background',
        fetchFn: vi.fn(async () => makeVisionResponse(true, app.observed)) as unknown as typeof fetch,
      });
      expect(res.ok).toBe(true);
      expect(res.verified).toBe(true);
      expect(res.lifecycleState).toBe('completed');
      expect(runner.isRunning()).toBe(false);
      expect(getMode()).toBe('dry-run');
    }

    expect(runner.getHistory()).toHaveLength(3);
  });

  it('10. refuses to clear lock silently if Freefall still reports task active after stop fails, and enforces safe retry rules', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const { manager } = makeLaunchManager({
      onStop: async () => {
        throw new Error('MCP stop refused');
      },
      onTasks: async () => ({
        content: [{ type: 'text', text: JSON.stringify([{ id: 42, state: 'active' }]) }],
      }),
    });

    // Simulate a task still running inside Freefall that refuses to stop
    const activeRunner = new FreefallTaskRunner(manager, config, {
      stopTimeoutMs: 60,
      stopPollIntervalMs: 15,
    });
    const hungVision = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );
    const taskPromise = activeRunner.runTask({
      command: 'Open Calculator',
      mode: 'background',
      fetchFn: hungVision as unknown as typeof fetch,
    });
    await new Promise((r) => setTimeout(r, 20));
    const failedStop = await activeRunner.stopActiveTask('Stop attempt');
    await taskPromise;

    expect(failedStop.stopped).toBe(false);
    expect(failedStop.stillRunning).toBe(true);
    expect(activeRunner.isRunning()).toBe(true);
    await expect(
      activeRunner.runTask({ command: 'Open Chrome', mode: 'background' })
    ).rejects.toThrow(/already running|stop refused|still/i);

    // Retry semantics in ArcOrchestrator: completed never restarts; pre-dispatch failure retries with NEW executionId & SAME taskId
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    const token = 'test-retry-token-999';
    process.env.ARC_LOCAL_AGENT_TOKEN = token;
    const fp = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);

    try {
      const repo = new LocalRepository(
        path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-retry-orch-')), 'store.json')
      );
      const orchestrator = new ArcOrchestrator(repo);
      const user = await repo.getOrCreateProfile('u-retry', 'retry@arc.local');

      let attempt = 0;
      const seenExecutionIds: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ ok: true, freefallInstalled: true, freefallConnected: true, pairingConfigured: true, pairingFingerprint: fp }),
            { status: 200 }
          );
        }
        if (url.endsWith('/execute/freefall')) {
          attempt += 1;
          const body = JSON.parse(String(init?.body || '{}')) as { payload?: { executionId?: string } };
          if (body.payload?.executionId) seenExecutionIds.push(body.payload.executionId);
          if (attempt === 1) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: 'A Freefall desktop task (ff_prev) is already running.',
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
                actionsDispatched: true,
                state: 'Completed',
                mode: 'background',
                observed: 'Google Chrome is open.',
                summary: 'Verified Google Chrome is open.',
              },
            }),
            { status: 200 }
          );
        }
        return new Response('unexpected', { status: 500 });
      });

      const staged = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'Open Chrome',
      });
      const firstRun = await orchestrator.approveAndResumeTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId: staged.approvalRequired!.id,
        decision: 'approve',
      });
      expect(firstRun.status).toBe('failed');
      expect(firstRun.canRetry).toBe(true);

      const retried = await orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId: staged.approvalRequired!.id,
      });
      expect(retried.status).toBe('completed');
      expect(retried.taskId).toBe(staged.taskId);
      expect(seenExecutionIds).toHaveLength(2);
      expect(seenExecutionIds[0]).not.toBe(seenExecutionIds[1]);

      // Completed task cannot accidentally restart
      const duplicateCompleted = await orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId: staged.approvalRequired!.id,
      });
      expect(duplicateCompleted.alreadyDispatched).toBe(true);
      expect(duplicateCompleted.canRetry).toBe(false);
      expect(attempt).toBe(2);
    } finally {
      if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
      else delete process.env.ARC_LOCAL_AGENT_TOKEN;
    }
  });
});
