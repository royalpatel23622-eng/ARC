import { existsSync } from 'node:fs';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  resolveLocalFreefallConfig,
  type FreefallMode,
  type LocalFreefallConfig,
} from './freefall-config.js';

const execFileAsync = promisify(execFile);

export type FreefallLifecycleState =
  | 'Disconnected'
  | 'Starting'
  | 'Initializing'
  | 'Ready'
  | 'Running'
  | 'Failed';

export interface FreefallRuntimeStatus {
  installed: boolean;
  connected: boolean;
  state: FreefallLifecycleState;
  transportMode: 'stdio' | 'http' | 'unavailable';
  binaryPath: string | null;
  windowsExePath: string | null;
  discoveredTools: string[];
  brainRunning: boolean;
  brainManagedByArc: boolean;
  brainUrl: string;
  controlFilePresent: boolean;
  windowsClientRunning: boolean;
  provider: string;
  decider: string;
  mode: FreefallMode;
  ollamaReachable: boolean;
  ollamaModelAvailable: boolean;
  ollamaSizeVram: number | null;
  validationErrors: string[];
  restartAttempts: number;
  lastError: string | null;
}

export interface FreefallConnectionTestResult {
  ok: boolean;
  checks: Array<{
    name: string;
    ok: boolean;
    detail: string;
  }>;
  status: FreefallRuntimeStatus;
}

export interface FreefallLiveActResult {
  ok: boolean;
  backend: string;
  actionsDispatched: number;
  lineResults: Array<{
    line: string;
    verb: string;
    injected: boolean;
    events: number;
    error: string | null;
  }>;
  error?: string;
}

export interface FreefallManagerDeps {
  config?: LocalFreefallConfig;
  spawnFn?: typeof spawn;
  existsFn?: (targetPath: string) => boolean;
  probePortFn?: (host: string, port: number) => Promise<boolean>;
  probeOllamaFn?: (
    baseUrl: string,
    model: string
  ) => Promise<{ reachable: boolean; modelAvailable: boolean; sizeVram: number | null; error?: string }>;
  probeWindowsClientFn?: () => Promise<boolean>;
  executeLiveLinesFn?: (lines: string[], signal?: AbortSignal) => Promise<FreefallLiveActResult>;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ProbeCandidate {
  bin: string;
  args: string[];
  label: string;
}

async function defaultProbePort(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function defaultProbeOllama(
  baseUrl: string,
  model: string
): Promise<{ reachable: boolean; modelAvailable: boolean; sizeVram: number | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const tagsRes = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    if (!tagsRes.ok) {
      return {
        reachable: false,
        modelAvailable: false,
        sizeVram: null,
        error: `Ollama /api/tags returned HTTP ${tagsRes.status}.`,
      };
    }
    const tagsData = (await tagsRes.json()) as { models?: Array<{ name?: string; model?: string }> };
    const modelBase = model.toLowerCase();
    const modelAvailable = Boolean(
      tagsData.models?.some((m) => {
        const n = String(m.name || m.model || '').toLowerCase();
        return n === modelBase || n.startsWith(`${modelBase}:`) || modelBase.startsWith(`${n}:`);
      })
    );

    let sizeVram: number | null = null;
    try {
      const psRes = await fetch(`${baseUrl}/api/ps`, { signal: controller.signal });
      if (psRes.ok) {
        const psData = (await psRes.json()) as {
          models?: Array<{ name?: string; size_vram?: number }>;
        };
        const active = psData.models?.find((m) =>
          String(m.name || '').toLowerCase().includes(modelBase.split(':')[0])
        );
        if (active && typeof active.size_vram === 'number') {
          sizeVram = active.size_vram;
        }
      }
    } catch {
      // /api/ps is diagnostic only
    }

    return { reachable: true, modelAvailable, sizeVram };
  } catch (err) {
    return {
      reachable: false,
      modelAvailable: false,
      sizeVram: null,
      error: err instanceof Error ? err.message : 'Ollama unreachable.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function defaultProbeWindowsClient(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const { stdout } = await execFileAsync(
      'tasklist',
      ['/FI', 'IMAGENAME eq freefall-windows.exe', '/NH'],
      { timeout: 1500, windowsHide: true }
    );
    return stdout.toLowerCase().includes('freefall-windows.exe');
  } catch {
    return false;
  }
}

export class FreefallManager {
  private readonly config: LocalFreefallConfig;
  private readonly spawnFn: typeof spawn;
  private readonly existsFn: (targetPath: string) => boolean;
  private readonly probePortFn: (host: string, port: number) => Promise<boolean>;
  private readonly probeOllamaFn: (
    baseUrl: string,
    model: string
  ) => Promise<{ reachable: boolean; modelAvailable: boolean; sizeVram: number | null; error?: string }>;
  private readonly probeWindowsClientFn: () => Promise<boolean>;
  private readonly executeLiveLinesFn?: (
    lines: string[],
    signal?: AbortSignal
  ) => Promise<FreefallLiveActResult>;

  private proc: ChildProcess | null = null;
  private brainProc: ChildProcess | null = null;
  private activeInputProc: ChildProcess | null = null;
  private brainManagedByArc = false;
  private connected = false;
  private installed: boolean | null = null;
  private lifecycleState: FreefallLifecycleState = 'Disconnected';
  private taskActive = false;
  private binaryPath: string | null = null;
  private binaryLabel: string | null = null;
  private baseArgs: string[] = [];
  private discoveredTools: string[] = [];
  private currentMode: FreefallMode;
  private lastError: string | null = null;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private connectInFlight: Promise<void> | null = null;
  private manualDisconnect = false;
  private restartAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: FreefallManagerDeps = {}) {
    this.config = deps.config ?? resolveLocalFreefallConfig();
    this.spawnFn = deps.spawnFn ?? spawn;
    this.existsFn = deps.existsFn ?? existsSync;
    this.probePortFn = deps.probePortFn ?? defaultProbePort;
    this.probeOllamaFn = deps.probeOllamaFn ?? defaultProbeOllama;
    this.probeWindowsClientFn = deps.probeWindowsClientFn ?? defaultProbeWindowsClient;
    this.executeLiveLinesFn = deps.executeLiveLinesFn;
    this.currentMode = this.config.defaultMode;
  }

  getConfig(): LocalFreefallConfig {
    return this.config;
  }

  getMode(): FreefallMode {
    return this.currentMode;
  }

  setTaskRunning(running: boolean): void {
    this.taskActive = running;
    if (this.connected) {
      this.lifecycleState = running ? 'Running' : 'Ready';
    }
  }

  private getCandidates(): ProbeCandidate[] {
    const candidates: ProbeCandidate[] = [];
    if (this.config.globalBinary) {
      candidates.push({ bin: this.config.globalBinary, args: [], label: this.config.globalBinary });
    }
    if (this.config.pythonPath && this.existsFn(this.config.pythonPath)) {
      candidates.push({
        bin: this.config.pythonPath,
        args: ['-B', '-m', 'freefall.cli'],
        label: `${this.config.pythonPath} -B -m freefall.cli`,
      });
    }
    candidates.push({ bin: 'freefall', args: [], label: 'freefall' });
    return candidates;
  }

  private probeBinary(bin: string, args: string[]): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      try {
        const p = this.spawnFn(bin, [...args, '--version'], { stdio: 'ignore', windowsHide: true });
        p.on('error', () => resolve(false));
        p.on('exit', (code) => resolve(code === 0));
      } catch {
        resolve(false);
      }
    });
  }

  async detect(): Promise<{ installed: boolean; binaryPath: string | null }> {
    for (const candidate of this.getCandidates()) {
      const ok = await this.probeBinary(candidate.bin, candidate.args);
      if (ok) {
        this.installed = true;
        this.binaryPath = candidate.bin;
        this.binaryLabel = candidate.label;
        this.baseArgs = candidate.args;
        if (this.lifecycleState === 'Failed') {
          this.lifecycleState = this.connected ? 'Ready' : 'Disconnected';
        }
        return { installed: true, binaryPath: candidate.label };
      }
    }
    this.installed = false;
    this.binaryPath = null;
    this.binaryLabel = null;
    this.baseArgs = [];
    this.lastError =
      'Freefall CLI not found in FREEFALL_BIN, bundled Freefall Python runtime, or PATH.';
    return { installed: false, binaryPath: null };
  }

  private buildChildEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(ARC_|SUPABASE_|NEXT_PUBLIC_|GROQ_|GOOGLE_|META_|INSTAGRAM_|WHATSAPP_)|PASSWORD|SECRET|TOKEN|API_KEY/i.test(key)) delete env[key];
    }
    return {
      ...env,
      FREEFALL_PROVIDER: this.config.provider,
      FREEFALL_DECIDER: this.config.decider,
      FREEFALL_BRAIN_HOST: this.config.brainHost,
      FREEFALL_BRAIN_PORT: String(this.config.brainPort),
      OLLAMA_BASE_URL: this.config.ollamaBaseUrl,
      PYTHONNOUSERSITE: '1',
    };
  }

  private async ensureBrainRunning(): Promise<void> {
    const alreadyUp = await this.probePortFn(this.config.brainHost, this.config.brainPort);
    if (alreadyUp) {
      return;
    }
    if (!this.binaryPath) return;

    const child = this.spawnFn(
      this.binaryPath,
      [
        ...this.baseArgs,
        'serve',
        '--host',
        this.config.brainHost,
        '--port',
        String(this.config.brainPort),
        '--provider',
        this.config.provider,
        '--decider',
        this.config.decider,
      ],
      {
        stdio: 'ignore',
        windowsHide: true,
        env: this.buildChildEnv(),
      }
    );
    this.brainProc = child;
    this.brainManagedByArc = true;
    child.on('exit', () => {
      if (this.brainProc === child) {
        this.brainProc = null;
        this.brainManagedByArc = false;
      }
    });

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (await this.probePortFn(this.config.brainHost, this.config.brainPort)) {
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  async ensureConnected(): Promise<void> {
    if (this.connected && this.proc && !this.proc.killed) {
      return;
    }
    if (this.connectInFlight) {
      return this.connectInFlight;
    }

    this.connectInFlight = this.doConnect().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
  }

  private async doConnect(): Promise<void> {
    this.manualDisconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.config.validationErrors.length > 0) {
      this.lifecycleState = 'Failed';
      this.lastError = this.config.validationErrors.join(' ');
      throw new Error(this.lastError);
    }

    if (!this.config.mcpEnabled) {
      this.lifecycleState = 'Failed';
      this.lastError = 'Freefall MCP integration is disabled via FREEFALL_MCP_ENABLED=false.';
      throw new Error(this.lastError);
    }

    this.lifecycleState = 'Starting';
    const check = await this.detect();
    if (!check.installed || !this.binaryPath) {
      this.lifecycleState = 'Failed';
      throw new Error(this.lastError || 'Freefall is not installed on this Windows machine.');
    }

    await this.ensureBrainRunning().catch(() => {
      // MCP still initializes even if serve warmup is slow; health reflects brain status truthfully.
    });

    this.buffer = '';
    const child = this.spawnFn(this.binaryPath, [...this.baseArgs, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: this.buildChildEnv(),
    });
    this.proc = child;

    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        this.buffer += chunk;
        let idx: number;
        while ((idx = this.buffer.indexOf('\n')) !== -1) {
          const line = this.buffer.slice(0, idx).trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as {
              id?: number;
              result?: unknown;
              error?: { message?: string };
            };
            if (typeof parsed.id === 'number' && this.pending.has(parsed.id)) {
              const p = this.pending.get(parsed.id)!;
              this.pending.delete(parsed.id);
              clearTimeout(p.timer);
              if (parsed.error) p.reject(new Error(parsed.error.message || 'Freefall MCP error'));
              else p.resolve(parsed.result);
            }
          } catch {
            // Ignore non-JSON stderr/stdout chatter
          }
        }
      });
    }

    child.on('exit', (code) => {
      if (this.proc !== child) return;
      const wasConnected = this.connected;
      this.connected = false;
      this.taskActive = false;
      const exitMsg = `Freefall MCP exited with code ${code ?? 'unknown'}.`;
      for (const [id, p] of this.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error(exitMsg));
        this.pending.delete(id);
      }

      if (this.manualDisconnect) {
        this.lifecycleState = 'Disconnected';
        return;
      }

      this.lastError = exitMsg;
      if (wasConnected && this.restartAttempts < 3) {
        const delayMs = 1000 * 2 ** this.restartAttempts;
        this.restartAttempts += 1;
        this.lifecycleState = 'Starting';
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.manualDisconnect) {
            void this.ensureConnected().catch(() => null);
          }
        }, delayMs);
        this.reconnectTimer.unref();
      } else {
        this.lifecycleState = 'Failed';
      }
    });

    this.lifecycleState = 'Initializing';
    try {
      await this.sendRpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'arc-windows-local-agent', version: '2.0.0' },
      });

      if (this.proc?.stdin?.writable) {
        this.proc.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`
        );
      }

      const listed = (await this.sendRpc('tools/list', {}, 10000).catch(() => null)) as {
        tools?: Array<{ name?: string }>;
      } | null;
      if (listed?.tools && Array.isArray(listed.tools)) {
        this.discoveredTools = listed.tools
          .map((t) => String(t.name || '').trim())
          .filter(Boolean);
      }

      this.connected = true;
      this.restartAttempts = 0;
      this.lastError = null;
      this.lifecycleState = this.taskActive ? 'Running' : 'Ready';

      if (this.discoveredTools.includes('freefall_set_mode')) {
        await this.sendRpc(
          'tools/call',
          { name: 'freefall_set_mode', arguments: { mode: this.currentMode } },
          8000
        ).catch(() => null);
      }
    } catch (err) {
      this.connected = false;
      this.lifecycleState = 'Failed';
      this.lastError = err instanceof Error ? err.message : 'Freefall MCP initialization failed.';
      this.killMcpProcessOnly();
      throw err instanceof Error ? err : new Error(this.lastError);
    }
  }

  private killMcpProcessOnly(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
  }

  private sendRpc(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 15000,
    signal?: AbortSignal
  ): Promise<unknown> {
    if (signal?.aborted) {
      const abortedErr = new Error(`Freefall MCP ${method} aborted by stop or timeout request.`);
      abortedErr.name = 'TaskAbortedError';
      return Promise.reject(abortedErr);
    }
    if (!this.proc?.stdin?.writable) {
      return Promise.reject(new Error('Freefall MCP stdio pipe unavailable.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        cleanup();
        const abortedErr = new Error(`Freefall MCP ${method} aborted by stop or timeout request.`);
        abortedErr.name = 'TaskAbortedError';
        reject(abortedErr);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        cleanup();
        reject(new Error(`Freefall MCP ${method} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (val) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(val);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
        timer,
      });
      try {
        this.proc!.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          this.pending.delete(id);
          reject(err instanceof Error ? err : new Error('Failed writing to Freefall MCP stdin.'));
        }
      }
    });
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 45000,
    signal?: AbortSignal
  ): Promise<unknown> {
    if (signal?.aborted) {
      const abortedErr = new Error(`Freefall MCP tool "${name}" aborted by stop or timeout request.`);
      abortedErr.name = 'TaskAbortedError';
      throw abortedErr;
    }
    await this.ensureConnected();
    const res = await this.sendRpc('tools/call', { name, arguments: args }, timeoutMs, signal);
    if (res && typeof res === 'object' && (res as { isError?: boolean }).isError === true) {
      const content = (res as { content?: Array<{ text?: string }> }).content;
      const msg =
        content?.map((c) => c.text).filter(Boolean).join('; ').trim() ||
        `Freefall MCP tool "${name}" reported an execution error.`;
      throw new Error(msg);
    }
    return res;
  }

  isConnected(): boolean {
    return this.connected && Boolean(this.proc && !this.proc.killed);
  }

  async executeLiveWindowsLines(
    lines: string[],
    timeoutMs = 25000,
    signal?: AbortSignal
  ): Promise<FreefallLiveActResult> {
    if (signal?.aborted) {
      const abortedErr = new Error('Freefall WindowsBackend input aborted by stop or timeout request.');
      abortedErr.name = 'TaskAbortedError';
      throw abortedErr;
    }
    if (this.executeLiveLinesFn) {
      return this.executeLiveLinesFn(lines, signal);
    }

    const detected = await this.detect();
    if (!detected.installed) {
      throw new Error('Freefall runtime is not installed; cannot dispatch Windows input.');
    }

    const pyExe =
      this.config.pythonPath && this.existsFn(this.config.pythonPath)
        ? this.config.pythonPath
        : this.baseArgs.includes('-m') && this.binaryPath
          ? this.binaryPath
          : null;

    if (!pyExe) {
      throw new Error(
        'Freefall bundled Python runtime is unavailable; cannot invoke Freefall WindowsBackend.'
      );
    }

    const pyScript = [
      'import asyncio, json, sys',
      'from freefall.act.backend import live_backend',
      'from freefall.act.executor import Executor',
      'from freefall.clock import SessionClock',
      'from freefall.commands import parse_line',
      'async def main():',
      '    data = json.loads(sys.stdin.read() or "{}")',
      '    lines = data.get("lines") or []',
      '    backend = live_backend()',
      '    ex = Executor(backend, SessionClock(), live=True)',
      '    results = []',
      '    dispatched = 0',
      '    for line in lines:',
      '        cmd = parse_line(str(line))',
      '        res = await ex.execute(cmd, None)',
      '        ev_count = len([e for e in res.events if e.kind != "sleep"])',
      '        if res.injected:',
      '            dispatched += max(ev_count, 1)',
      '        results.append({"line": str(line), "verb": cmd.verb, "injected": bool(res.injected), "events": ev_count, "error": res.error})',
      '        if res.error:',
      '            ex.release_all()',
      '            print(json.dumps({"ok": False, "backend": getattr(backend, "name", "unknown"), "actionsDispatched": dispatched, "lineResults": results, "error": res.error}))',
      '            return',
      '    print(json.dumps({"ok": dispatched > 0, "backend": getattr(backend, "name", "unknown"), "actionsDispatched": dispatched, "lineResults": results}))',
      'asyncio.run(main())',
    ].join('\n');

    return new Promise<FreefallLiveActResult>((resolve, reject) => {
      const child = this.spawnFn(pyExe, ['-B', '-c', pyScript], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: this.buildChildEnv(),
      });
      this.activeInputProc = child;

      let settled = false;
      let stdout = '';
      let stderr = '';
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.activeInputProc === child) {
          this.activeInputProc = null;
        }
      };
      const killChild = () => {
        try {
          child.kill();
        } catch {
          // ignore
        }
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        killChild();
        const abortedErr = new Error('Freefall WindowsBackend input aborted by stop or timeout request.');
        abortedErr.name = 'TaskAbortedError';
        reject(abortedErr);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        killChild();
        reject(new Error(`Freefall WindowsBackend input timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
      child.on('exit', (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        const lastLine = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        if (lastLine) {
          try {
            const parsed = JSON.parse(lastLine) as FreefallLiveActResult;
            resolve(parsed);
            return;
          } catch {
            // fall through
          }
        }
        reject(
          new Error(
            `Freefall WindowsBackend exited with code ${code ?? 'unknown'}${stderr ? `: ${stderr.trim().slice(0, 240)}` : ''}`
          )
        );
      });

      child.stdin?.end(JSON.stringify({ lines }));
    });
  }

  async setMode(
    mode: FreefallMode,
    options?: { confirmDrive?: boolean }
  ): Promise<{ mode: FreefallMode; mcpModeApplied?: boolean; note?: string }> {
    if (!['dry-run', 'background', 'drive', 'guide'].includes(mode)) {
      throw new Error(`Unsupported Freefall mode "${String(mode)}".`);
    }
    if (mode === 'drive' && options?.confirmDrive !== true) {
      throw new Error(
        'Switching Freefall to "drive" mode requires explicit user confirmation (confirmDrive: true).'
      );
    }
    if (this.connected) {
      try {
        await this.callTool('freefall_set_mode', { mode }, 8000);
        this.currentMode = mode;
        return { mode: this.currentMode, mcpModeApplied: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/mode unavailable on this client/i.test(msg)) throw new Error('Freefall client does not allow this mode. MCP mode remains unchanged.');
        throw err;
      }
    }
    this.currentMode = mode;
    return { mode: this.currentMode, mcpModeApplied: false };
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    this.taskActive = false;
    if (this.activeInputProc && !this.activeInputProc.killed) {
      try {
        this.activeInputProc.kill();
      } catch {
        // ignore
      }
      this.activeInputProc = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connected && this.proc?.stdin?.writable) {
      await this.sendRpc('tools/call', { name: 'freefall_stop', arguments: {} }, 2500).catch(
        () => null
      );
    }
    this.killMcpProcessOnly();
    if (this.brainManagedByArc && this.brainProc && !this.brainProc.killed) {
      try {
        this.brainProc.kill();
      } catch {
        // ignore
      }
    }
    this.brainProc = null;
    this.brainManagedByArc = false;
    this.connected = false;
    this.lifecycleState = 'Disconnected';
  }

  async emergencyStop(): Promise<void> {
    await this.disconnect();
  }

  async shutdown(): Promise<void> {
    await this.disconnect();
  }

  async testConnection(): Promise<FreefallConnectionTestResult> {
    const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

    const detected = await this.detect();
    checks.push({
      name: 'Freefall Runtime & Python',
      ok: detected.installed,
      detail: detected.installed
        ? `Verified (${detected.binaryPath})`
        : this.lastError || 'Not detected',
    });

    if (detected.installed) {
      try {
        await this.ensureConnected();
        checks.push({
          name: 'Freefall MCP Handshake',
          ok: this.connected,
          detail:
            this.discoveredTools.length > 0
              ? `Connected (${this.discoveredTools.length} tools: ${this.discoveredTools.slice(0, 5).join(', ')}${this.discoveredTools.length > 5 ? '…' : ''})`
              : 'Connected',
        });
      } catch (err) {
        checks.push({
          name: 'Freefall MCP Handshake',
          ok: false,
          detail: err instanceof Error ? err.message : 'MCP handshake failed',
        });
      }
    }

    const ollama = await this.probeOllamaFn(this.config.ollamaBaseUrl, this.config.ollamaModel);
    checks.push({
      name: `Local Ollama (${this.config.ollamaModel})`,
      ok: ollama.reachable && ollama.modelAvailable,
      detail: !ollama.reachable
        ? ollama.error || 'Ollama unreachable on loopback'
        : ollama.modelAvailable
          ? ollama.sizeVram === 0
            ? `Model available (CPU-only active; timeout ${Math.round(this.config.visionTimeoutMs / 1000)}s)`
            : 'Model available and reachable'
          : `Ollama reachable, but model "${this.config.ollamaModel}" is missing`,
    });

    const status = await this.getStatus(true);
    return {
      ok: checks.every((c) => c.ok),
      checks,
      status,
    };
  }

  /**
   * Returns cached runtime status synchronously without running OS/filesystem probes.
   * Safe for fast non-blocking `/health` probes during startup, sleep/resume, or high load.
   */
  getCachedStatus(): FreefallRuntimeStatus {
    const controlPath = path.join(os.homedir(), '.freefall', `control-${this.config.brainPort}.json`);
    return {
      installed: Boolean(this.installed),
      connected: Boolean(this.connected),
      state: this.lifecycleState,
      transportMode: this.connected ? 'stdio' : 'unavailable',
      binaryPath: this.binaryLabel || this.binaryPath,
      windowsExePath: this.config.windowsExePath,
      discoveredTools: [...this.discoveredTools],
      brainRunning: this.connected,
      brainManagedByArc: this.brainManagedByArc,
      brainUrl: `http://${this.config.brainHost}:${this.config.brainPort}`,
      controlFilePresent: this.existsFn(controlPath),
      windowsClientRunning: false,
      provider: this.config.provider,
      decider: this.config.decider,
      mode: this.currentMode,
      ollamaReachable: false,
      ollamaModelAvailable: false,
      ollamaSizeVram: null,
      validationErrors: [...this.config.validationErrors],
      restartAttempts: this.restartAttempts,
      lastError: this.lastError,
    };
  }

  async getStatus(includeLiveProbes = true): Promise<FreefallRuntimeStatus> {
    if (this.installed === null) {
      await this.detect();
    }
    const controlPath = path.join(os.homedir(), '.freefall', `control-${this.config.brainPort}.json`);
    const controlFilePresent = this.existsFn(controlPath);

    let brainRunning = false;
    let windowsClientRunning = false;
    let ollama = {
      reachable: false,
      modelAvailable: false,
      sizeVram: null as number | null,
    };

    if (includeLiveProbes) {
      const [portUp, winUp, ollamaCheck] = await Promise.all([
        this.probePortFn(this.config.brainHost, this.config.brainPort),
        this.probeWindowsClientFn(),
        this.probeOllamaFn(this.config.ollamaBaseUrl, this.config.ollamaModel),
      ]);
      brainRunning = portUp;
      windowsClientRunning = winUp;
      ollama = ollamaCheck;
    }

    return {
      installed: Boolean(this.installed),
      connected: Boolean(this.connected),
      state: this.lifecycleState,
      transportMode: this.connected ? 'stdio' : 'unavailable',
      binaryPath: this.binaryLabel || this.binaryPath,
      windowsExePath: this.config.windowsExePath,
      discoveredTools: [...this.discoveredTools],
      brainRunning,
      brainManagedByArc: this.brainManagedByArc,
      brainUrl: `http://${this.config.brainHost}:${this.config.brainPort}`,
      controlFilePresent,
      windowsClientRunning,
      provider: this.config.provider,
      decider: this.config.decider,
      mode: this.currentMode,
      ollamaReachable: ollama.reachable,
      ollamaModelAvailable: ollama.modelAvailable,
      ollamaSizeVram: ollama.sizeVram,
      validationErrors: [...this.config.validationErrors],
      restartAttempts: this.restartAttempts,
      lastError: this.lastError,
    };
  }
}
