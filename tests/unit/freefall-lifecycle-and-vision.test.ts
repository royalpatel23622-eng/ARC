import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  extractDesktopOpenTarget,
  isCapabilityQuery,
  isComputerCommandIntent,
  isConversationalOrGeneralQuery,
  isDesktopObservationIntent,
  isStopCommandIntent,
} from '@/core/command-intent';
import { classifyActionRisk } from '@/guard/risk-classifier';
import { resolveFreefallConfig } from '@/integrations/freefall/config';
import {
  FreefallClient,
  FreefallTaskMonitor,
  MockFreefallTransport,
} from '@/integrations/freefall/freefall-client';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { resolveLocalFreefallConfig } from '../../local-agent/src/freefall-config';
import { FreefallManager } from '../../local-agent/src/freefall-manager';
import {
  classifyFreefallTaskState,
  extractWindowsLaunchTarget,
  FreefallTaskRunner,
} from '../../local-agent/src/freefall-task-runner';
import {
  analyzeImageWithLocalOllama,
  assertLocalVisionEndpoint,
  describeDesktopWithVision,
  validateAndInspectJpegBase64,
} from '../../local-agent/src/vision-pipeline';
import { LocalPolicyEnforcer } from '../../local-agent/src/policy-enforcer';

function makeValidJpegBase64(width = 1280, height = 800): string {
  // Minimal valid JPEG with SOI (FF D8), SOF0 (FF C0) encoding dimensions, and EOI (FF D9)
  const buf = Buffer.alloc(32);
  let i = 0;
  buf[i++] = 0xff;
  buf[i++] = 0xd8; // SOI
  buf[i++] = 0xff;
  buf[i++] = 0xc0; // SOF0
  buf.writeUInt16BE(17, i); // length
  i += 2;
  buf[i++] = 8; // precision
  buf.writeUInt16BE(height, i);
  i += 2;
  buf.writeUInt16BE(width, i);
  i += 2;
  buf[i++] = 3; // components
  i = 30;
  buf[i++] = 0xff;
  buf[i++] = 0xd9; // EOI
  return buf.toString('base64');
}

class FakeChildProcess extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill() {
    this.killed = true;
    this.emit('exit', 0);
    return true;
  }
}

describe('Freefall Config, Lifecycle Manager, Vision Pipeline & ARC Routing', () => {
  it('1. validates loopback endpoints and defaults safely to dry-run + qwen3.5:4b', () => {
    const cfg = resolveFreefallConfig({
      LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local',
      FREEFALL_BRAIN_HOST: '127.0.0.1',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    } as unknown as NodeJS.ProcessEnv);

    expect(cfg.defaultMode).toBe('dry-run');
    expect(cfg.provider).toBe('ollama:qwen3.5:4b');
    expect(cfg.decider).toBe('local');
    expect(cfg.visionTimeoutMs).toBe(150000);
    expect(cfg.validationErrors).toEqual([]);

    const invalid = resolveLocalFreefallConfig({
      FREEFALL_BRAIN_HOST: '192.168.1.50',
      OLLAMA_BASE_URL: 'http://remote-host.example.com:11434',
    } as unknown as NodeJS.ProcessEnv);

    expect(invalid.validationErrors.length).toBe(2);
  });

  it('2. performs MCP initialize -> tools/list discovery, sets dry-run, and prevents duplicate spawns', async () => {
    const mcpProc = new FakeChildProcess();
    const spawnCalls: string[] = [];

    mcpProc.stdin.on('data', (chunk) => {
      const lines = chunk.toString('utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        const msg = JSON.parse(line) as { id?: number; method?: string };
        if (!msg.id) continue;
        if (msg.method === 'initialize') {
          mcpProc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05' } })}\n`);
        } else if (msg.method === 'tools/list') {
          mcpProc.stdout.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: { tools: [{ name: 'freefall_observe' }, { name: 'freefall_run_task' }, { name: 'freefall_set_mode' }] },
            })}\n`
          );
        } else if (msg.method === 'tools/call') {
          mcpProc.stdout.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: '{"mode":"dry-run"}' }] } })}\n`
          );
        }
      }
    });

    const spawnFn = vi.fn((bin: string, args: readonly string[]) => {
      spawnCalls.push(`${bin} ${args.join(' ')}`);
      if (args.includes('--version')) {
        const p = new FakeChildProcess();
        queueMicrotask(() => p.emit('exit', 0));
        return p as unknown as ReturnType<typeof import('node:child_process').spawn>;
      }
      if (args.includes('mcp')) {
        return mcpProc as unknown as ReturnType<typeof import('node:child_process').spawn>;
      }
      return new FakeChildProcess() as unknown as ReturnType<typeof import('node:child_process').spawn>;
    });

    const config = resolveLocalFreefallConfig({ FREEFALL_BIN: 'freefall' } as unknown as NodeJS.ProcessEnv);
    const manager = new FreefallManager({
      config,
      spawnFn: spawnFn as unknown as typeof import('node:child_process').spawn,
      probePortFn: vi.fn(async () => true), // brain already running on 8765 -> no duplicate spawn
      probeOllamaFn: vi.fn(async () => ({ reachable: true, modelAvailable: true, sizeVram: 0 })),
      probeWindowsClientFn: vi.fn(async () => false),
      existsFn: () => false,
    });

    // Simultaneous connect calls must share one connectInFlight promise
    await Promise.all([manager.ensureConnected(), manager.ensureConnected()]);

    const status = await manager.getStatus(true);
    expect(status.installed).toBe(true);
    expect(status.connected).toBe(true);
    expect(status.state).toBe('Ready');
    expect(status.discoveredTools).toContain('freefall_observe');
    expect(status.mode).toBe('dry-run');
    expect(status.ollamaReachable).toBe(true);
    expect(status.ollamaModelAvailable).toBe(true);
    expect(spawnCalls.filter((c) => c.endsWith(' mcp')).length).toBe(1);

    // Must reject drive mode without explicit user confirmation
    await expect(manager.setMode('drive')).rejects.toThrow(/explicit user confirmation/i);
    await expect(manager.setMode('drive', { confirmDrive: true })).resolves.toMatchObject({
      mode: 'drive',
      mcpModeApplied: true,
    });

    await manager.shutdown();
    expect((await manager.getStatus(false)).state).toBe('Disconnected');
  });

  it('3. validates JPEG frames cleanly and refuses empty/corrupt screenshots or cloud vision hosts', async () => {
    const valid = makeValidJpegBase64(1920, 1080);
    const parsed = validateAndInspectJpegBase64(`data:image/jpeg;base64,${valid}`);
    expect(parsed.width).toBe(1920);
    expect(parsed.height).toBe(1080);
    expect(parsed.byteLength).toBeGreaterThan(24);

    expect(() => validateAndInspectJpegBase64('')).toThrow(/empty/i);
    expect(() => validateAndInspectJpegBase64('not-valid-base64!!!')).toThrow(/not valid base64/i);
    expect(() => validateAndInspectJpegBase64(Buffer.from('PNG_NOT_JPEG_000000000000').toString('base64'))).toThrow(
      /JPEG SOI header/i
    );

    expect(() => assertLocalVisionEndpoint('https://api.groq.com/openai/v1')).toThrow(/Privacy guard/i);

    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Terminal and File Explorer windows are visible.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const analysis = await analyzeImageWithLocalOllama({
      jpegBase64: valid,
      config,
      fetchFn: fakeFetch as unknown as typeof fetch,
    });
    expect(analysis.provider).toBe('ollama');
    expect(analysis.model).toBe('qwen3.5:4b');
    expect(analysis.description).toContain('Terminal and File Explorer');

    // End-to-end describeDesktopWithVision with fake FreefallManager
    const fakeManager = {
      setTaskRunning: vi.fn(),
      callTool: vi.fn(async () => ({
        content: [
          { type: 'text', text: JSON.stringify({ seq: 7, mode: 'dry-run', label: 'WinDesktop' }) },
          { type: 'image', data: valid, mimeType: 'image/jpeg' },
        ],
      })),
    } as unknown as FreefallManager;

    const desktopRes = await describeDesktopWithVision({
      freefall: fakeManager,
      config,
      fetchFn: fakeFetch as unknown as typeof fetch,
    });
    expect(desktopRes.seq).toBe(7);
    expect(desktopRes.width).toBe(1920);
    expect(desktopRes.height).toBe(1080);
    expect(desktopRes.description).toContain('Terminal');
  });

  it('4. handles Ollama timeout and Freefall observe missing-frame errors loudly', async () => {
    const config = {
      ...resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv),
      visionTimeoutMs: 50,
    };

    const abortingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    await expect(
      analyzeImageWithLocalOllama({
        jpegBase64: makeValidJpegBase64(),
        config,
        fetchFn: abortingFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow(/timed out/i);

    const noImageManager = {
      setTaskRunning: vi.fn(),
      callTool: vi.fn(async () => ({
        content: [{ type: 'text', text: JSON.stringify({ seq: 1, mode: 'dry-run' }) }],
      })),
    } as unknown as FreefallManager;

    await expect(
      describeDesktopWithVision({ freefall: noImageManager, config })
    ).rejects.toThrow(/without an image frame/i);
  });

  it('5. classifies Freefall task states accurately, detects user-input interrupts, prevents duplicate runs, and cancels cleanly', async () => {
    expect(classifyFreefallTaskState({ state: 'active', notes: [] }).terminal).toBe(false);
    expect(classifyFreefallTaskState({ state: 'done', notes: ['Opened Notepad'] }).state).toBe('Completed');
    expect(
      classifyFreefallTaskState({ state: 'stopped', notes: ['computer.input.nack stopped task'] }).state
    ).toBe('Interrupted');
    expect(
      classifyFreefallTaskState({ state: 'done', notes: ['Task failed: provider read timeout'] }).state
    ).toBe('Failed');

    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    let statusCalls = 0;
    const mockManager = {
      setTaskRunning: vi.fn(),
      callTool: vi.fn(async (tool: string) => {
        if (tool === 'freefall_run_task') {
          return { content: [{ type: 'text', text: JSON.stringify({ task_id: 't-42', state: 'active' }) }] };
        }
        if (tool === 'freefall_task_status') {
          statusCalls += 1;
          if (statusCalls === 1) {
            return { content: [{ type: 'text', text: JSON.stringify({ task_id: 't-42', state: 'active', notes: ['Step 1'] }) }] };
          }
          return { content: [{ type: 'text', text: JSON.stringify({ task_id: 't-42', state: 'done', notes: ['Opened Chrome safely'] }) }] };
        }
        return { content: [{ type: 'text', text: '{"stopped":true}' }] };
      }),
    } as unknown as FreefallManager;

    const runner = new FreefallTaskRunner(mockManager, config);
    const firstPromise = runner.runTask({ command: 'Open Chrome', mode: 'dry-run', pollIntervalMs: 5 });

    // Second concurrent runTask must fail with duplicate-task error
    await expect(
      runner.runTask({ command: 'Open Notepad', mode: 'dry-run', pollIntervalMs: 5 })
    ).rejects.toThrow(/already running/i);

    const finished = await firstPromise;
    expect(finished.ok).toBe(true);
    expect(finished.state).toBe('Completed');
    expect(finished.taskId).toBe('t-42');
    expect(runner.getHistory()[0]?.correlationId).toBe(finished.correlationId);

    // Observe + waitForCompletion in FreefallClient handles real seq & state fields
    const mockTransport = new MockFreefallTransport();
    const client = new FreefallClient(mockTransport);
    await client.connect();
    await client.runTask({ text: 'Verify status tracking', mode: 'dry-run' });
    const obs = await client.observe();
    expect(obs.frame_seq).toBeTypeOf('number');
    const monitor = new FreefallTaskMonitor(client);
    const waited = await monitor.waitForCompletion(1, { pollIntervalMs: 5 });
    expect(waited.status).toBe('completed');
  });

  it('6. handles task timeout, cancellation, and unexpected MCP crash recovery with bounded backoff', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const stopCalls: string[] = [];

    // 6a. Slow polling task triggers runner timeout and invokes freefall_stop
    let active = false;
    const hangingManager = {
      setTaskRunning: vi.fn(),
      callTool: vi.fn(async (tool: string) => {
        if (tool === 'freefall_run_task') {
          active = true;
          return { content: [{ type: 'text', text: JSON.stringify({ task_id: 't-slow', state: 'active' }) }] };
        }
        if (tool === 'freefall_tasks') {
          return { structuredContent: { result: active ? [{task_id:'t-slow',state:'active'}] : [] } };
        }
        if (tool === 'freefall_task_status') {
          return { content: [{ type: 'text', text: JSON.stringify({ task_id: 't-slow', state: active ? 'active' : 'cancelled', notes: [] }) }] };
        }
        if (tool === 'freefall_stop') {
          active = false;
          stopCalls.push('stop');
          return { content: [{ type: 'text', text: '{"stopped":true}' }] };
        }
        return {};
      }),
    } as unknown as FreefallManager;

    const slowRunner = new FreefallTaskRunner(hangingManager, config);
    const timedOut = await slowRunner.runTask({
      command: 'Slow task',
      mode: 'dry-run',
      pollIntervalMs: 10,
      timeoutMs: 45,
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.state).toBe('Failed');
    expect(timedOut.error).toMatch(/timed out/i);
    expect(stopCalls.length).toBeGreaterThanOrEqual(1);

    // 6b. Manual cancellation marks task Interrupted and sends freefall_stop
    const cancelRunner = new FreefallTaskRunner(hangingManager, config);
    const activePromise = cancelRunner.runTask({
      command: 'Long running task',
      mode: 'dry-run',
      pollIntervalMs: 20,
      timeoutMs: 2000,
    });
    await new Promise((r) => setTimeout(r, 15));
    await cancelRunner.stopActiveTask('User stopped task');
    const cancelled = await activePromise;
    expect(cancelled.state).toBe('Interrupted');

    // 6c. Unexpected MCP exit schedules recovery without crashing caller; disconnect cancels recovery
    const firstProc = new FakeChildProcess();
    const secondProc = new FakeChildProcess();
    let mcpIndex = 0;
    const attachMcp = (proc: FakeChildProcess) => {
      proc.stdin.on('data', (chunk) => {
        for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
          const msg = JSON.parse(line) as { id?: number; method?: string };
          if (!msg.id) continue;
          if (msg.method === 'initialize') {
            proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} })}\n`);
          } else if (msg.method === 'tools/list') {
            proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [] } })}\n`);
          }
        }
      });
    };
    attachMcp(firstProc);
    attachMcp(secondProc);

    const crashManager = new FreefallManager({
      config: resolveLocalFreefallConfig({ FREEFALL_BIN: 'freefall' } as unknown as NodeJS.ProcessEnv),
      spawnFn: vi.fn((_b: string, args: readonly string[]) => {
        if (args.includes('--version')) {
          const p = new FakeChildProcess();
          queueMicrotask(() => p.emit('exit', 0));
          return p as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }
        mcpIndex += 1;
        return (mcpIndex === 1 ? firstProc : secondProc) as unknown as ReturnType<
          typeof import('node:child_process').spawn
        >;
      }) as unknown as typeof import('node:child_process').spawn,
      probePortFn: vi.fn(async () => true),
      probeOllamaFn: vi.fn(async () => ({ reachable: true, modelAvailable: true, sizeVram: 0 })),
      probeWindowsClientFn: vi.fn(async () => false),
    });

    await crashManager.ensureConnected();
    firstProc.emit('exit', 1); // unexpected crash -> enters Starting (backoff scheduled)
    const afterCrash = await crashManager.getStatus(false);
    expect(afterCrash.connected).toBe(false);
    expect(afterCrash.restartAttempts).toBe(1);
    expect(afterCrash.state).toBe('Starting');
    await crashManager.disconnect();
    expect((await crashManager.getStatus(false)).state).toBe('Disconnected');
  });

  it('7. enforces command intent routing separation and Guard safety levels', () => {
    expect(isConversationalOrGeneralQuery('Hello ARC.')).toBe(true);
    expect(isCapabilityQuery('What can you do?')).toBe(true);

    expect(isDesktopObservationIntent('ARC, describe my desktop')).toBe(true);
    expect(isDesktopObservationIntent('What is currently displayed on my screen?')).toBe(true);
    expect(isComputerCommandIntent('Open Chrome, visit YouTube, and search for startup interviews')).toBe(true);
    expect(isDesktopObservationIntent('Open Chrome, visit YouTube, and search for startup interviews')).toBe(false);
    expect(isComputerCommandIntent('Find my Downloads folder')).toBe(true);
    expect(isStopCommandIntent('Stop')).toBe(true);

    expect(classifyActionRisk({ actionType: 'freefall.describe', commandText: 'Describe my desktop' }).riskLevel).toBe('L0');
    expect(classifyActionRisk({ actionType: 'freefall.run_task', commandText: 'Open Chrome' }).requiresApproval).toBe(true);

    const enforcer = new LocalPolicyEnforcer({
      port: 47821,
      pairingSecret: 'secret-token',
      allowedOrigins: [],
      allowedDirectories: ['C:\\Users\\test\\Desktop\\ARC'],
      emergencyStop: false,
    });
    expect(enforcer.assertActionPermitted({ actionType: 'shell.exec', approvalId: 'ap_1' }).ok).toBe(false);
    expect(
      enforcer.verifyAuthHeader('Bearer secret-token') &&
        !enforcer.verifyAuthHeader('Bearer wrong-token')
    ).toBe(true);

    const bridge = new LocalAgentBridge({ port: 47999, token: 'test-token' });
    expect(bridge).toBeDefined();
  });

  it('8. classifies "ARC, open Windows Calculator." as ACTION while keeping "Hello ARC" as CHAT', () => {
    expect(isConversationalOrGeneralQuery('Hello ARC')).toBe(true);
    expect(isConversationalOrGeneralQuery('Hello ARC.')).toBe(true);
    expect(isComputerCommandIntent('Hello ARC.')).toBe(false);

    expect(extractDesktopOpenTarget('ARC, open Windows Calculator.')).toBe('Windows Calculator');
    expect(isComputerCommandIntent('ARC, open Windows Calculator.')).toBe(true);
    expect(isConversationalOrGeneralQuery('ARC, open Windows Calculator.')).toBe(false);
    expect(extractWindowsLaunchTarget('ARC, open Windows Calculator.')).toBe('Calculator');

    expect(isComputerCommandIntent('Open Windows Calculator')).toBe(true);
    expect(classifyActionRisk({ actionType: 'computer.execute', commandText: 'ARC, open Windows Calculator.' }).requiresApproval).toBe(true);
    expect(classifyActionRisk({ actionType: 'computer.execute', commandText: 'ARC, open Windows Calculator.' }).riskLevel).toBe('L2');
  });

  it('9. executes approved Windows app launch via Freefall act and requires post-action vision verification', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);
    const calledTools: Array<{ name: string; args: Record<string, unknown> }> = [];
    let currentMode = 'dry-run';

    const manager = {
      setTaskRunning: vi.fn(),
      getMode: () => currentMode,
      setMode: vi.fn(async (mode: string) => {
        currentMode = mode;
        return { mode };
      }),
      callTool: vi.fn(async (name: string, args: Record<string, unknown>) => {
        calledTools.push({ name, args });
        if (name === 'freefall_observe') {
          return {
            content: [
              { type: 'text', text: JSON.stringify({ seq: calledTools.length, mode: currentMode }) },
              { type: 'image', data: makeValidJpegBase64(1280, 800), mimeType: 'image/jpeg' },
            ],
          };
        }
        if (name === 'freefall_act') {
          return { content: [{ type: 'text', text: 'pressed win; typed Calculator; pressed return' }] };
        }
        return { content: [{ type: 'text', text: '{}' }] };
      }),
    } as unknown as FreefallManager;

    // 9a. Negative verification must FAIL loudly and NEVER claim completion
    const negativeVisionFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ verified: false, observed: 'Only the ARC dashboard is visible; Calculator did not open.' }) } }],
        }),
        { status: 200 }
      )
    );

    const runnerFail = new FreefallTaskRunner(manager, config);
    const failedRes = await runnerFail.runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      fetchFn: negativeVisionFetch as unknown as typeof fetch,
    });
    expect(failedRes.ok).toBe(false);
    expect(failedRes.verified).toBe(false);
    expect(failedRes.state).toBe('Failed');
    expect(failedRes.error).toMatch(/did not confirm/i);
    // Dry-run safety mode must be restored cleanly after execution
    expect(currentMode).toBe('dry-run');

    // 9b. Positive verification returns ok=true, verified=true with screen proof
    const positiveVisionFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ verified: true, observed: 'Windows Calculator is open in the foreground.' }) } }],
        }),
        { status: 200 }
      )
    );

    calledTools.length = 0;
    const runnerOk = new FreefallTaskRunner(manager, config);
    const okRes = await runnerOk.runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      fetchFn: positiveVisionFetch as unknown as typeof fetch,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.verified).toBe(true);
    expect(okRes.state).toBe('Completed');
    expect(okRes.observed).toContain('Windows Calculator is open');
    expect(calledTools.some((c) => c.name === 'freefall_act')).toBe(true);
    expect(calledTools.filter((c) => c.name === 'freefall_observe').length).toBe(2);
    expect(currentMode).toBe('dry-run');
  });

  it('10. fails loudly on 0-action / background-refused responses and records structured WindowsBackend diagnostics', async () => {
    const config = resolveLocalFreefallConfig({} as unknown as NodeJS.ProcessEnv);

    // 10a. If Freefall returns background refusal ("press win (refused: background mode)"), must FAIL with 0 dispatched
    const refusedManager = {
      setTaskRunning: vi.fn(),
      isConnected: () => true,
      getMode: () => 'dry-run',
      setMode: vi.fn(async () => ({ mode: 'background' })),
      callTool: vi.fn(async (name: string) => {
        if (name === 'freefall_observe') {
          return {
            content: [
              { type: 'text', text: JSON.stringify({ seq: 1, mode: 'background' }) },
              { type: 'image', data: makeValidJpegBase64(), mimeType: 'image/jpeg' },
            ],
          };
        }
        if (name === 'freefall_act') {
          return {
            content: [
              { type: 'text', text: 'press win (refused: background mode)' },
              { type: 'text', text: 'type "Calculator" (skipped: an earlier line was refused)' },
            ],
          };
        }
        return { content: [{ type: 'text', text: '{}' }] };
      }),
    } as unknown as FreefallManager;

    const refusedRes = await new FreefallTaskRunner(refusedManager, config).runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      taskId: 'task-refused-1',
      executionId: 'exec-refused-1',
    });
    expect(refusedRes.ok).toBe(false);
    expect(refusedRes.state).toBe('Failed');
    expect(refusedRes.diagnostics?.actionsDispatched).toBe(0);
    expect(refusedRes.error).toMatch(/refused or skipped/i);

    // 10b. Live WindowsBackend dispatching 0 events (e.g., DryRunBackend no-op) must FAIL cleanly
    const zeroDispatchManager = {
      setTaskRunning: vi.fn(),
      isConnected: () => true,
      getMode: () => 'dry-run',
      setMode: vi.fn(async () => ({ mode: 'background' })),
      callTool: vi.fn(async () => ({
        content: [
          { type: 'text', text: JSON.stringify({ seq: 1, mode: 'background' }) },
          { type: 'image', data: makeValidJpegBase64(), mimeType: 'image/jpeg' },
        ],
      })),
      executeLiveWindowsLines: vi.fn(async () => ({
        ok: false,
        backend: 'dryrun',
        actionsDispatched: 0,
        lineResults: [],
      })),
    } as unknown as FreefallManager;

    const zeroRes = await new FreefallTaskRunner(zeroDispatchManager, config).runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      taskId: 'task-zero-1',
      executionId: 'exec-zero-1',
    });
    expect(zeroRes.ok).toBe(false);
    expect(zeroRes.diagnostics?.actionsDispatched).toBe(0);
    expect(zeroRes.error).toMatch(/No keyboard events were dispatched/i);

    // 10c. Live WindowsBackend dispatching 24 events + mode switch + Qwen verification populates full diagnostics
    let activeMode = 'dry-run';
    const liveManager = {
      setTaskRunning: vi.fn(),
      isConnected: () => true,
      getMode: () => activeMode,
      setMode: vi.fn(async (next: string) => {
        activeMode = next;
        return { mode: next };
      }),
      callTool: vi.fn(async () => ({
        content: [
          { type: 'text', text: JSON.stringify({ seq: 2, mode: activeMode }) },
          { type: 'image', data: makeValidJpegBase64(1280, 800), mimeType: 'image/jpeg' },
        ],
      })),
      executeLiveWindowsLines: vi.fn(async (lines: string[]) => ({
        ok: true,
        backend: 'sendinput',
        actionsDispatched: 24,
        lineResults: lines.map((line) => ({
          line,
          verb: line.split(' ')[0],
          injected: !line.startsWith('wait'),
          events: line.startsWith('wait') ? 0 : 2,
          error: null,
        })),
      })),
    } as unknown as FreefallManager;

    const okVision = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ verified: true, observed: 'Calculator app window is visible.' }) } }],
        }),
        { status: 200 }
      )
    );

    const liveRes = await new FreefallTaskRunner(liveManager, config).runTask({
      command: 'ARC, open Windows Calculator.',
      mode: 'background',
      taskId: 'task-live-1',
      executionId: 'exec-live-1',
      fetchFn: okVision as unknown as typeof fetch,
    });

    expect(liveRes.ok).toBe(true);
    expect(liveRes.verified).toBe(true);
    expect(liveRes.state).toBe('Completed');
    expect(liveRes.diagnostics?.taskId).toBe('task-live-1');
    expect(liveRes.diagnostics?.executionId).toBe('exec-live-1');
    expect(liveRes.diagnostics?.modeBeforeExecution).toBe('dry-run');
    expect(liveRes.diagnostics?.requestedMode).toBe('background');
    expect(liveRes.diagnostics?.modeSwitchResult).toEqual({ ok: true, mode: 'background' });
    expect(liveRes.diagnostics?.actionsDispatched).toBe(24);
    expect(liveRes.diagnostics?.postActionScreenshotAt).toBeTruthy();
    expect(liveRes.diagnostics?.verificationResult?.verified).toBe(true);
    expect(activeMode).toBe('dry-run');
  });
});
