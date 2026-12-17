import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolveFreefallConfig } from '@/integrations/freefall/config';
import {
  FREEFALL_COMPAT_VERSION,
  freefallDecisionQuestionSchema,
  freefallRunTaskInputSchema,
  type FreefallDecisionQuestion,
  type FreefallHealthInfo,
  type FreefallMcpToolResponse,
  type FreefallMode,
  type FreefallObserveResult,
} from '@/integrations/freefall/types';

export interface FreefallTransport {
  readonly mode: 'stdio' | 'http' | 'mock';
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<FreefallMcpToolResponse>;
}

interface JsonRpcPending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Standard MCP JSON-RPC 2.0 over stdio transport talking to `freefall mcp`.
 */
export class StdioFreefallTransport implements FreefallTransport {
  readonly mode = 'stdio' as const;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<number, JsonRpcPending>();
  private connected = false;
  private onCrashCallback?: (err: Error) => void;

  constructor(
    private readonly command = process.env.FREEFALL_BIN?.trim() || 'freefall',
    private readonly args: string[] = ['mcp'],
    onCrash?: (err: Error) => void
  ) {
    this.onCrashCallback = onCrash;
  }

  isConnected(): boolean {
    return this.connected && Boolean(this.proc && !this.proc.killed);
  }

  async connect(): Promise<void> {
    if (this.isConnected()) return;
    this.buffer = '';
    const child = spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx: number;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
          if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) {
              p.reject(new Error(msg.error.message || 'Freefall MCP JSON-RPC error'));
            } else {
              p.resolve(msg.result);
            }
          }
        } catch {
          // Ignore non-JSON startup log line
        }
      }
    });

    child.on('error', (err) => {
      this.connected = false;
      this.rejectAllPending(err);
      this.onCrashCallback?.(err);
    });

    child.on('exit', (code) => {
      const wasConnected = this.connected;
      this.connected = false;
      const err = new Error(`Freefall MCP process exited (code ${code ?? 'unknown'}).`);
      this.rejectAllPending(err);
      if (wasConnected) {
        this.onCrashCallback?.(err);
      }
    });

    // MCP initialize handshake
    await this.sendRpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'arc-local-agent', version: '1.0.0' },
    });
    this.sendNotification('notifications/initialized', {});
    this.connected = true;
  }

  private rejectAllPending(err: Error) {
    for (const [id, item] of this.pending.entries()) {
      clearTimeout(item.timer);
      item.reject(err);
      this.pending.delete(id);
    }
  }

  private sendNotification(method: string, params: Record<string, unknown>) {
    if (!this.proc?.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  private sendRpc(method: string, params: Record<string, unknown>, timeoutMs = 15000): Promise<unknown> {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error('Freefall MCP stdio transport is not writable.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Freefall MCP call "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc!.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 20000
  ): Promise<FreefallMcpToolResponse> {
    if (!this.isConnected()) {
      await this.connect();
    }
    const result = (await this.sendRpc('tools/call', { name, arguments: args }, timeoutMs)) as FreefallMcpToolResponse;
    return result;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.rejectAllPending(new Error('Freefall MCP transport disconnected.'));
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}

/**
 * Authenticated loopback HTTP fallback for `freefall mcp --http` (`127.0.0.1:8766` + Bearer FREEFALL_MCP_TOKEN).
 */
export class HttpFreefallTransport implements FreefallTransport {
  readonly mode = 'http' as const;
  private connected = false;

  constructor(
    private readonly baseUrl = 'http://127.0.0.1:8766/mcp',
    private readonly token = process.env.FREEFALL_MCP_TOKEN?.trim() || ''
  ) {
    const parsed = new URL(this.baseUrl);
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      throw new Error('Freefall MCP HTTP transport must strictly bind to loopback (127.0.0.1).');
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  async connect(): Promise<void> {
    if (!this.token || this.token.length < 32) {
      throw new Error('FREEFALL_MCP_TOKEN (32+ chars) is required for Freefall HTTP MCP mode.');
    }
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 20000
  ): Promise<FreefallMcpToolResponse> {
    if (!this.connected) await this.connect();
    const res = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Freefall HTTP MCP returned status ${res.status}.`);
    }
    const json = (await res.json()) as { result?: FreefallMcpToolResponse; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || 'Freefall HTTP MCP error');
    }
    return json.result || { content: [] };
  }
}

/**
 * Deterministic Mock transport strictly for automated testing and offline development.
 */
export class MockFreefallTransport implements FreefallTransport {
  readonly mode = 'mock' as const;
  private connected = false;
  private currentMode: FreefallMode = 'dry-run';
  private nextTaskId = 1;
  private tasks = new Map<number, { id: number; text: string; mode: FreefallMode; status: string }>();
  public readonly callLog: Array<{ name: string; args: Record<string, unknown> }> = [];
  public simulateCrashOnNextCall = false;

  isConnected(): boolean {
    return this.connected;
  }
  async connect(): Promise<void> {
    this.connected = true;
  }
  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<FreefallMcpToolResponse> {
    if (this.simulateCrashOnNextCall) {
      this.simulateCrashOnNextCall = false;
      this.connected = false;
      throw new Error('Simulated Freefall MCP crash');
    }
    if (!this.connected) await this.connect();
    this.callLog.push({ name, args });

    if (name === 'freefall_observe') {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              frame_seq: 1,
              mode: this.currentMode,
              label: 'Mock Windows Desktop',
              tasks: Array.from(this.tasks.values()),
            }),
          },
          { type: 'image', data: 'mock-base64-jpeg', mimeType: 'image/jpeg' },
        ],
      };
    }

    if (name === 'freefall_run_task') {
      const id = this.nextTaskId++;
      const task = {
        id,
        text: String(args.text || ''),
        mode: (args.mode as FreefallMode) || this.currentMode,
        status: 'completed',
      };
      this.tasks.set(id, task);
      return { content: [{ type: 'text', text: JSON.stringify(task) }] };
    }

    if (name === 'freefall_task_status') {
      const task = this.tasks.get(Number(args.id));
      return {
        content: [{ type: 'text', text: JSON.stringify(task || { error: 'not_found' }) }],
      };
    }

    if (name === 'freefall_tasks') {
      return {
        content: [{ type: 'text', text: JSON.stringify(Array.from(this.tasks.values())) }],
      };
    }

    if (name === 'freefall_act') {
      const lines = Array.isArray(args.lines) ? args.lines : [];
      return {
        content: [{ type: 'text', text: JSON.stringify(lines.map((l) => `ok:${String(l)}`)) }],
      };
    }

    if (name === 'freefall_point') {
      return {
        content: [{ type: 'text', text: JSON.stringify([`point:${String(args.instruction || '')}`]) }],
      };
    }

    if (name === 'freefall_decide') {
      const qs = Array.isArray(args.questions) ? args.questions : [];
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(qs.map((q: { name?: string }) => ({ name: q.name, answer: true }))),
          },
        ],
      };
    }

    if (name === 'freefall_stop') {
      for (const task of this.tasks.values()) {
        if (task.status !== 'completed') task.status = 'stopped';
      }
      return { content: [{ type: 'text', text: JSON.stringify({ stopped: true }) }] };
    }

    if (name === 'freefall_set_mode') {
      this.currentMode = (args.mode as FreefallMode) || 'dry-run';
      return { content: [{ type: 'text', text: JSON.stringify({ mode: this.currentMode }) }] };
    }

    throw new Error(`Unknown Freefall MCP tool: ${name}`);
  }
}

export class FreefallClient {
  constructor(private readonly transport: FreefallTransport) {}

  async connect() {
    await this.transport.connect();
  }
  async disconnect() {
    await this.transport.disconnect();
  }
  isConnected() {
    return this.transport.isConnected();
  }
  getMode() {
    return this.transport.mode;
  }

  private parseJsonText<T>(res: FreefallMcpToolResponse): T {
    const textPart = res.content.find((c) => c.type === 'text')?.text || '{}';
    return JSON.parse(textPart) as T;
  }

  async observe(): Promise<FreefallObserveResult> {
    const res = await this.transport.callTool('freefall_observe', {});
    const meta = this.parseJsonText<Record<string, unknown>>(res);
    const img = res.content.find((c) => c.type === 'image')?.data;
    const seqNum =
      typeof meta.seq === 'number'
        ? meta.seq
        : typeof meta.frame_seq === 'number'
          ? meta.frame_seq
          : undefined;
    return {
      frame_seq: seqNum,
      seq: seqNum,
      mode: meta.mode as FreefallMode | undefined,
      label: typeof meta.label === 'string' ? meta.label : undefined,
      tasks: Array.isArray(meta.tasks) ? meta.tasks : undefined,
      jpegBase64: img,
      rawMetadata: meta,
    };
  }

  async runTask(input: {
    text: string;
    mode?: FreefallMode | null;
    provider?: string | null;
    decider?: string | null;
  }): Promise<Record<string, unknown>> {
    const valid = freefallRunTaskInputSchema.parse(input);
    const res = await this.transport.callTool('freefall_run_task', valid);
    return this.parseJsonText<Record<string, unknown>>(res);
  }

  async taskStatus(id: number | string): Promise<Record<string, unknown>> {
    const args = typeof id === 'string' ? { task_id: id } : { id };
    const res = await this.transport.callTool('freefall_task_status', args);
    return this.parseJsonText<Record<string, unknown>>(res);
  }

  async listTasks(): Promise<Record<string, unknown>[]> {
    const res = await this.transport.callTool('freefall_tasks', {});
    return this.parseJsonText<Record<string, unknown>[]>(res);
  }

  async act(lines: string[]): Promise<string[]> {
    const res = await this.transport.callTool('freefall_act', { lines });
    return this.parseJsonText<string[]>(res);
  }

  async point(instruction: string): Promise<string[]> {
    const res = await this.transport.callTool('freefall_point', { instruction });
    return this.parseJsonText<string[]>(res);
  }

  async decide(questions: FreefallDecisionQuestion[]): Promise<Record<string, unknown>[]> {
    const valid = questions.map((q) => freefallDecisionQuestionSchema.parse(q));
    const res = await this.transport.callTool('freefall_decide', { questions: valid });
    return this.parseJsonText<Record<string, unknown>[]>(res);
  }

  async stop(): Promise<Record<string, unknown>> {
    const res = await this.transport.callTool('freefall_stop', {});
    return this.parseJsonText<Record<string, unknown>>(res);
  }

  async setMode(mode: FreefallMode): Promise<Record<string, unknown>> {
    const res = await this.transport.callTool('freefall_set_mode', { mode });
    return this.parseJsonText<Record<string, unknown>>(res);
  }
}

export class FreefallToolAdapter {
  constructor(private readonly client: FreefallClient) {}

  async observeScreen() {
    return this.client.observe();
  }

  async executeTask(text: string, mode: FreefallMode = 'dry-run') {
    return this.client.runTask({ text, mode });
  }

  async executeLines(lines: string[]) {
    return this.client.act(lines);
  }

  async emergencyStop() {
    return this.client.stop();
  }
}

export class FreefallTaskMonitor {
  constructor(private readonly client: FreefallClient) {}

  async waitForCompletion(
    taskId: number | string,
    options?: { pollIntervalMs?: number; maxWaitMs?: number }
  ): Promise<Record<string, unknown>> {
    const pollMs = options?.pollIntervalMs ?? 500;
    const maxWaitMs = options?.maxWaitMs ?? 30_000;
    const deadline = Date.now() + maxWaitMs;

    while (Date.now() < deadline) {
      const status = await this.client.taskStatus(taskId);
      const state = String(status.state ?? status.status ?? '').toLowerCase();
      if (['completed', 'done', 'failed', 'stopped', 'cancelled', 'error'].includes(state)) {
        return status;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`Freefall task ${taskId} timed out after ${maxWaitMs}ms.`);
  }
}

export class FreefallConnectionManager {
  private client: FreefallClient | null = null;
  private lastError: string | null = null;

  constructor(private readonly transportFactory?: () => FreefallTransport) {}

  async detectInstallation(): Promise<{ installed: boolean; binaryPath: string | null }> {
    const config = resolveFreefallConfig();
    const candidates: Array<{ bin: string; args: string[]; label: string }> = [];
    if (config.globalBinary) {
      candidates.push({ bin: config.globalBinary, args: [], label: config.globalBinary });
    }
    if (config.pythonPath) {
      candidates.push({
        bin: config.pythonPath,
        args: ['-B', '-m', 'freefall.cli'],
        label: `${config.pythonPath} -B -m freefall.cli`,
      });
    }
    candidates.push({ bin: 'freefall', args: [], label: 'freefall' });

    for (const candidate of candidates) {
      const ok = await new Promise<boolean>((resolve) => {
        const proc = spawn(candidate.bin, [...candidate.args, '--version'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        proc.on('error', () => resolve(false));
        proc.on('exit', (code) => resolve(code === 0));
      });
      if (ok) {
        return { installed: true, binaryPath: candidate.label };
      }
    }
    return { installed: false, binaryPath: null };
  }

  async connectWithRecovery(): Promise<FreefallClient> {
    if (this.client?.isConnected()) return this.client;
    const config = resolveFreefallConfig();
    const cmd = config.pythonPath || config.globalBinary || 'freefall';
    const args = config.pythonPath ? ['-B', '-m', 'freefall.cli', 'mcp'] : ['mcp'];
    const transport =
      this.transportFactory?.() ||
      new StdioFreefallTransport(cmd, args, (err) => {
        this.lastError = err.message;
      });
    const client = new FreefallClient(transport);
    try {
      await client.connect();
      this.client = client;
      this.lastError = null;
      return client;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Failed to connect to Freefall MCP.';
      throw err;
    }
  }

  async getHealth(): Promise<FreefallHealthInfo> {
    const install = await this.detectInstallation();
    return {
      installed: install.installed,
      connected: Boolean(this.client?.isConnected()),
      transportMode: this.client?.isConnected()
        ? this.client.getMode()
        : install.installed
          ? 'stdio'
          : 'unavailable',
      versionPin: FREEFALL_COMPAT_VERSION,
      platform: process.platform,
      windowsPreviewNote:
        'Freefall Windows support is preview (SendInput/mss/UI Automation); on-screen draw overlay is macOS-only.',
      binaryPath: install.binaryPath,
      lastError: this.lastError,
    };
  }

  async shutdown(): Promise<void> {
    if (this.client) {
      await this.client.disconnect();
      this.client = null;
    }
  }
}
