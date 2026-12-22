import { runWindowAction, windowAction } from './window-action.js';
import { browserAction, runBrowserAction } from './browser-action.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FreefallMode, LocalFreefallConfig } from './freefall-config.js';
import type { FreefallManager } from './freefall-manager.js';
import {
  verifyDesktopOutcomeWithVision,
  type VerifyDesktopOutcomeResult,
} from './vision-pipeline.js';

export type DesktopTaskOutcomeState =
  | 'Starting'
  | 'Running'
  | 'Completed'
  | 'Failed'
  | 'Interrupted';

export type DesktopTaskLifecycleState =
  | 'starting'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'cancelled'
  | 'timed_out';

export interface DesktopExecutionDiagnostics {
  taskId: string | null;
  executionId: string | null;
  localAgentConnected: boolean;
  freefallMcpConnected: boolean;
  modeBeforeExecution: FreefallMode;
  requestedMode: FreefallMode;
  modeSwitchResult: { ok: boolean; mode?: FreefallMode; mcpModeApplied?: boolean; note?: string; error?: string };
  actArguments: unknown;
  freefallToolResponse: unknown;
  actionsDispatched: number;
  taskStatus: DesktopTaskOutcomeState;
  lifecycleState?: DesktopTaskLifecycleState;
  postActionScreenshotAt: string | null;
  verificationResult: {
    verified: boolean;
    observed: string;
    model: string;
    width: number;
    height: number;
    durationMs: number;
  } | null;
}

export interface DesktopTaskDiagnosticEntry {
  correlationId: string;
  taskId: string | null;
  executionId?: string | null;
  commandSummary: string;
  mode: FreefallMode;
  provider: string;
  state: DesktopTaskOutcomeState;
  lifecycleState?: DesktopTaskLifecycleState;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  actionsDispatched?: number;
  notes: string[];
  error: string | null;
  diagnostics?: DesktopExecutionDiagnostics;
}

export interface RunDesktopTaskInput {
  command: string;
  mode?: FreefallMode;
  confirmDrive?: boolean;
  pollIntervalMs?: number;
  timeoutMs?: number;
  verifyAfterExecution?: boolean;
  expectedTarget?: string;
  taskId?: string | null;
  executionId?: string | null;
  fetchFn?: typeof fetch;
}

export interface RunDesktopTaskResult {
  ok: boolean;
  verified: boolean;
  actionsDispatched?: boolean;
  actionsDispatchedCount?: number;
  correlationId: string;
  taskId: string | null;
  executionId?: string | null;
  state: DesktopTaskOutcomeState;
  lifecycleState: DesktopTaskLifecycleState;
  mode: FreefallMode;
  durationMs: number;
  notes: string[];
  summary: string;
  observed?: string;
  verification?: {
    verified: boolean;
    model: string;
    width: number;
    height: number;
    durationMs: number;
  };
  diagnostics?: DesktopExecutionDiagnostics;
  error?: string;
}

export interface FreefallTaskRunnerOptions {
  windowExecutor?: typeof runWindowAction;
  stateFilePath?: string | null;
  stopTimeoutMs?: number;
  stopPollIntervalMs?: number;
}

export interface StopActiveTaskResult {
  stopped: boolean;
  stillRunning?: boolean;
  taskId: string | null;
  correlationId?: string | null;
  lifecycleState?: DesktopTaskLifecycleState;
  error?: string;
}

export interface StartupReconciliationResult {
  reconciledCount: number;
  stoppedCount: number;
  staleClearedCount: number;
  activeBlockError: string | null;
}

interface PersistedActiveLock {
  correlationId: string;
  taskId: string | null;
  remoteFreefallTaskId: string | null;
  executionId: string;
  commandSummary: string;
  lifecycleState: DesktopTaskLifecycleState;
  startedAt: string;
}

interface PersistedRunnerStore {
  version: 1;
  activeLock: PersistedActiveLock | null;
  history: DesktopTaskDiagnosticEntry[];
}

interface ActiveTaskExecution {
  correlationId: string;
  taskId: string | null;
  remoteFreefallTaskId: string | null;
  executionId: string;
  commandSummary: string;
  startedAtMs: number;
  abortController: AbortController;
  cancelled: boolean;
  cancelMode: 'cancelled' | 'interrupted' | null;
  stopReason: string | null;
  timedOut: boolean;
  settled: boolean;
  settledPromise: Promise<void>;
  resolveSettled: () => void;
}

const APP_SEARCH_ALIASES: Record<string, string> = {
  'windows calculator': 'Calculator',
  calculator: 'Calculator',
  calc: 'Calculator',
  notepad: 'Notepad',
  chrome: 'Google Chrome',
  'google chrome': 'Google Chrome',
  edge: 'Microsoft Edge',
  'microsoft edge': 'Microsoft Edge',
  explorer: 'File Explorer',
  'file explorer': 'File Explorer',
  'ms paint': 'Paint',
  mspaint: 'Paint',
  paint: 'Paint',
  'command prompt': 'Command Prompt',
  cmd: 'Command Prompt',
  powershell: 'Windows PowerShell',
  terminal: 'Terminal',
  'task manager': 'Task Manager',
  settings: 'Settings',
  vscode: 'Visual Studio Code',
  'vs code': 'Visual Studio Code',
  'visual studio code': 'Visual Studio Code',
};

export function extractWindowsLaunchTarget(command: string): string | null {
  const cleaned = command
    .trim()
    .replace(/^(?:(?:hey|ok|okay|hi)\s+)?arc[\s,.:;-]+/i, '')
    .replace(/^(?:please|can\s+you|could\s+you|would\s+you)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();

  const match = cleaned.match(/^(?:open|launch|start)\s+(?:the\s+|my\s+)?(.+)$/i);
  if (!match) return null;
  const rawTarget = match[1].trim();
  if (
    !rawTarget ||
    rawTarget.split(/\s+/).length > 4 ||
    /\b(?:and|then|with|for|to|from|on|in|visit|search)\b/i.test(rawTarget) ||
    /[,;:!?]/.test(rawTarget)
  ) {
    return null;
  }

  const normalized = rawTarget.replace(/\s+(?:app|application|program)$/i, '').trim();
  const alias = APP_SEARCH_ALIASES[normalized.toLowerCase()];
  return alias || normalized;
}

interface ParsedToolJson {
  task_id?: unknown;
  id?: unknown;
  title?: unknown;
  state?: unknown;
  status?: unknown;
  notes?: unknown;
  mode?: unknown;
  error?: unknown;
}

function extractToolText(res: unknown): string | null {
  if (!res || typeof res !== 'object') return null;
  const content = (res as { content?: Array<{ type?: string; text?: string }> }).content;
  const text = content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text;
  return text ?? null;
}

function parseToolJson(res: unknown): ParsedToolJson {
  const text = extractToolText(res);
  if (!text) return {};
  try {
    return JSON.parse(text) as ParsedToolJson;
  } catch {
    return { title: text };
  }
}

function parseTasksListResponse(res: unknown): ParsedToolJson[] {
  const structured = (res as {structuredContent?: {result?: unknown}} | null)?.structuredContent?.result;
  if (Array.isArray(structured)) return structured;
  if (Array.isArray(res)) {
    return res as ParsedToolJson[];
  }
  const text = extractToolText(res);
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) return parsed as ParsedToolJson[];
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { tasks?: unknown }).tasks)) {
        return (parsed as { tasks: ParsedToolJson[] }).tasks;
      }
      if (parsed && typeof parsed === 'object' && ('state' in parsed || 'status' in parsed)) {
        return [parsed as ParsedToolJson];
      }
    } catch {
      throw Error('Malformed Freefall task list.');
    }
  }
  if (res && typeof res === 'object' && Array.isArray((res as { tasks?: unknown }).tasks)) {
    return (res as { tasks: ParsedToolJson[] }).tasks;
  }
  throw Error('Missing Freefall task list.');
}

function isFreefallTaskEntryActive(task: ParsedToolJson): boolean {
  const rawState = String(task.state ?? task.status ?? '').trim().toLowerCase();
  return rawState === 'active' || rawState === 'queued' || rawState === 'running' || rawState === 'pending';
}

function toOutcomeState(lifecycle: DesktopTaskLifecycleState): DesktopTaskOutcomeState {
  switch (lifecycle) {
    case 'starting':
      return 'Starting';
    case 'running':
    case 'cancelling':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'interrupted':
    case 'cancelled':
      return 'Interrupted';
    case 'failed':
    case 'timed_out':
      return 'Failed';
  }
}

export function classifyFreefallTaskState(raw: ParsedToolJson): {
  terminal: boolean;
  state: DesktopTaskOutcomeState;
  lifecycleState: DesktopTaskLifecycleState;
  notes: string[];
  reason: string | null;
} {
  const rawState = String(raw.state ?? raw.status ?? '').trim().toLowerCase();
  const notes = Array.isArray(raw.notes) ? raw.notes.map(String).filter(Boolean) : [];
  const joinedNotes = notes.join(' | ').toLowerCase();

  if (!rawState || rawState === 'active' || rawState === 'queued' || rawState === 'running' || rawState === 'pending') {
    return { terminal: false, state: 'Running', lifecycleState: 'running', notes, reason: null };
  }

  if (rawState === 'timed_out' || rawState === 'timeout' || joinedNotes.includes('time limit') || joinedNotes.includes('timed out')) {
    return {
      terminal: true,
      state: 'Failed',
      lifecycleState: 'timed_out',
      notes,
      reason: notes[notes.length - 1] || 'Desktop task exceeded its configured time limit.',
    };
  }

  if (rawState === 'cancelled' || rawState === 'canceled') {
    return {
      terminal: true,
      state: 'Interrupted',
      lifecycleState: 'cancelled',
      notes,
      reason: notes[notes.length - 1] || 'Desktop task was cancelled.',
    };
  }

  if (
    rawState === 'stopped' ||
    rawState === 'interrupted' ||
    joinedNotes.includes('computer.input.nack') ||
    joinedNotes.includes('stopped by user') ||
    joinedNotes.includes('user input')
  ) {
    return {
      terminal: true,
      state: 'Interrupted',
      lifecycleState: 'interrupted',
      notes,
      reason: notes[notes.length - 1] || 'Desktop task was stopped or interrupted by user activity.',
    };
  }

  if (rawState === 'failed' || rawState === 'error' || joinedNotes.includes('task failed:')) {
    return {
      terminal: true,
      state: 'Failed',
      lifecycleState: 'failed',
      notes,
      reason: notes[notes.length - 1] || 'Desktop task failed during execution.',
    };
  }

  if (rawState === 'done' || rawState === 'completed') {
    if (joinedNotes.includes('task stopped')) {
      return {
        terminal: true,
        state: 'Interrupted',
        lifecycleState: 'interrupted',
        notes,
        reason: notes[notes.length - 1] || 'Desktop task stopped before completion.',
      };
    }
    return { terminal: true, state: 'Completed', lifecycleState: 'completed', notes, reason: null };
  }

  return { terminal: false, state: 'Running', lifecycleState: 'running', notes, reason: null };
}

async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    const err = signal.reason instanceof Error ? signal.reason : new Error('Task aborted.');
    err.name = 'TaskAbortedError';
    throw err;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const err = signal.reason instanceof Error ? signal.reason : new Error('Task aborted.');
      err.name = 'TaskAbortedError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function delayWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    const err = signal.reason instanceof Error ? signal.reason : new Error('Task aborted.');
    err.name = 'TaskAbortedError';
    throw err;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const err = signal.reason instanceof Error ? signal.reason : new Error('Task aborted.');
      err.name = 'TaskAbortedError';
      reject(err);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class FreefallTaskRunner {
  private activeTask: ActiveTaskExecution | null = null;
  private cancellationPromise: Promise<StopActiveTaskResult> | null = null;
  private staleActiveError: string | null = null;
  private readonly history: DesktopTaskDiagnosticEntry[] = [];

  constructor(
    private readonly freefall: FreefallManager,
    private readonly config: LocalFreefallConfig,
    private readonly options: FreefallTaskRunnerOptions = {}
  ) {
    this.loadPersistedStateSync();
  }

  private loadPersistedStateSync(): void {
    const filePath = this.options.stateFilePath;
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, 'utf8').trim();
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedRunnerStore>;
      if (Array.isArray(parsed.history)) {
        this.history.splice(0, this.history.length, ...parsed.history.slice(0, 30));
      }
      if (parsed.activeLock) {
        this.staleActiveError = `Previous Freefall desktop task (${
          parsed.activeLock.taskId || parsed.activeLock.correlationId
        }) did not reach a terminal state before restart; reconciliation required.`;
      }
    } catch {
      // Ignore corrupt diagnostics state file; startup reconciliation will verify live state cleanly
    }
  }

  private persistStateSync(activeLock: PersistedActiveLock | null = this.buildPersistedLock()): void {
    const filePath = this.options.stateFilePath;
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const payload: PersistedRunnerStore = {
        version: 1,
        activeLock,
        history: this.history.slice(0, 30),
      };
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      try {
        fs.renameSync(tmpPath, filePath);
      } catch {
        fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
      }
    } catch {
      // Persistence errors should never crash execution control flow
    }
  }

  private buildPersistedLock(): PersistedActiveLock | null {
    if (!this.activeTask) return null;
    return {
      correlationId: this.activeTask.correlationId,
      taskId: this.activeTask.taskId,
      remoteFreefallTaskId: this.activeTask.remoteFreefallTaskId,
      executionId: this.activeTask.executionId,
      commandSummary: this.activeTask.commandSummary,
      lifecycleState: this.activeTask.cancelled ? 'cancelling' : 'running',
      startedAt: new Date(this.activeTask.startedAtMs).toISOString(),
    };
  }

  isRunning(): boolean {
    return Boolean(this.activeTask || this.cancellationPromise || this.staleActiveError);
  }

  isCancelling(): boolean {
    return Boolean(this.cancellationPromise || this.activeTask?.cancelled);
  }

  getActiveTaskSummary(): {
    correlationId: string;
    taskId: string | null;
    executionId: string;
    cancelling: boolean;
    commandSummary: string;
  } | null {
    if (!this.activeTask) return null;
    return {
      correlationId: this.activeTask.correlationId,
      taskId: this.activeTask.taskId,
      executionId: this.activeTask.executionId,
      cancelling: this.activeTask.cancelled,
      commandSummary: this.activeTask.commandSummary,
    };
  }

  getHistory(): DesktopTaskDiagnosticEntry[] {
    return [...this.history];
  }

  private recordEntry(entry: DesktopTaskDiagnosticEntry, activeLockOverride?: PersistedActiveLock | null): void {
    const existingIdx = this.history.findIndex((item) => item.correlationId === entry.correlationId);
    if (existingIdx >= 0) {
      this.history[existingIdx] = entry;
    } else {
      this.history.unshift(entry);
      if (this.history.length > 30) {
        this.history.length = 30;
      }
    }
    this.persistStateSync(activeLockOverride === undefined ? this.buildPersistedLock() : activeLockOverride);
  }

  private shouldQueryRemoteFreefallTasks(expectRemoteTask: boolean): boolean {
    if (typeof this.freefall.callTool !== 'function') return false;
    if (typeof this.freefall.isConnected === 'function') {
      return this.freefall.isConnected() || expectRemoteTask;
    }
    return expectRemoteTask;
  }

  private async stopFreefallAndConfirmTerminal(opts: {
    expectRemoteTask: boolean;
    remoteTaskId: string | null;
  }): Promise<{ confirmedStopped: boolean; error: string | null }> {
    if (typeof this.freefall.callTool !== 'function') {
      return { confirmedStopped: true, error: null };
    }
    const isConnected =
      typeof this.freefall.isConnected === 'function' ? this.freefall.isConnected() : true;
    if (!isConnected && !opts.expectRemoteTask) {
      return { confirmedStopped: true, error: null };
    }

    const stopTimeoutMs = this.options.stopTimeoutMs ?? 5000;
    const pollIntervalMs = this.options.stopPollIntervalMs ?? 150;
    let stopRpcError: string | null = null;

    try {
      await this.freefall.callTool('freefall_stop', {}, Math.min(stopTimeoutMs, 4000));
    } catch (err) {
      stopRpcError = err instanceof Error ? err.message : 'freefall_stop call failed.';
    }

    if (!this.shouldQueryRemoteFreefallTasks(opts.expectRemoteTask)) {
      if (stopRpcError && isConnected) {
        return { confirmedStopped: false, error: stopRpcError };
      }
      return { confirmedStopped: true, error: null };
    }

    const deadline = Date.now() + stopTimeoutMs;
    let lastCheckError: string | null = null;
    while (true) {
      if (opts.remoteTaskId) {
        try {
          const statusArgs = /^\d+$/.test(opts.remoteTaskId)
            ? { id: Number(opts.remoteTaskId) }
            : { task_id: opts.remoteTaskId };
          const statusRes = await this.freefall.callTool('freefall_task_status', statusArgs, 2000);
          const parsed = parseToolJson(statusRes);
          if (parsed && (parsed.state !== undefined || parsed.status !== undefined)) {
            const classified = classifyFreefallTaskState(parsed);
            if (classified.terminal) {
              return { confirmedStopped: true, error: null };
            }
          }
        } catch (err) {
          lastCheckError = err instanceof Error ? err.message : 'Status check failed.';
        }
      }

      try {
        const tasksRes = await this.freefall.callTool('freefall_tasks', {}, 2000);
        const list = parseTasksListResponse(tasksRes);
        const activeRemote = list.filter(isFreefallTaskEntryActive);
        if (activeRemote.length === 0) {
          if (stopRpcError && isConnected && list.length === 0) {
            // If freefall_tasks returned empty or non-array mock, verify stop didn't explicitly error on connected MCP
            const rawText = extractToolText(tasksRes);
            if (rawText === null && stopRpcError) {
              return { confirmedStopped: false, error: stopRpcError };
            }
          }
          return { confirmedStopped: true, error: null };
        }
      } catch (err) {
        lastCheckError = err instanceof Error ? err.message : 'freefall_tasks check failed.';
      }

      if (Date.now() >= deadline) {
        const detail =
          stopRpcError ||
          lastCheckError ||
          'Freefall still reports an active desktop task after stop timeout.';
        return { confirmedStopped: false, error: detail };
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }

  async reconcileOnStartup(): Promise<StartupReconciliationResult> {
    const filePath = this.options.stateFilePath;
    let persistedActive: PersistedActiveLock | null = null;
    if (filePath && fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedRunnerStore>;
        persistedActive = raw.activeLock ?? null;
      } catch {
        throw new Error('Cannot read desktop state. Preserve the file and restore a valid checkpoint before running.');
      }
    }

    const nonTerminalEntries = this.history.filter(
      (item) =>
        item.state === 'Starting' ||
        item.state === 'Running' ||
        item.lifecycleState === 'starting' ||
        item.lifecycleState === 'running' ||
        item.lifecycleState === 'cancelling'
    );

    const cleanStart = !persistedActive && nonTerminalEntries.length === 0 && !this.staleActiveError;

    let remoteActiveTasks: ParsedToolJson[] = [];
    let remoteConnected = false;
    if (typeof this.freefall.isConnected === 'function' && this.freefall.isConnected()) {
      remoteConnected = true;
    } else if (typeof this.freefall.getStatus === 'function') {
      const st = await this.freefall.getStatus(false).catch(() => null);
      remoteConnected = Boolean(st?.connected);
    }

    if (remoteConnected && typeof this.freefall.callTool === 'function') {
      try {
        const tasksRes = await this.freefall.callTool('freefall_tasks', {}, 4000);
        remoteActiveTasks = parseTasksListResponse(tasksRes).filter(isFreefallTaskEntryActive);
      } catch {
        throw new Error('Freefall task list unavailable. Startup reconciliation incomplete.');
      }
    }

    let stoppedCount = 0;
    let staleClearedCount = 0;
    let activeBlockError: string | null = null;

    if (persistedActive?.remoteFreefallTaskId && !remoteConnected) {
      throw new Error('Reconnect Freefall to check the previous remote task before resuming.');
    }
    if (remoteActiveTasks.length > 0) {
      if (cleanStart || !persistedActive?.remoteFreefallTaskId || remoteActiveTasks.some(task =>
        String(task.id ?? task.task_id) !== String(persistedActive?.remoteFreefallTaskId))) {
        throw Error('Another controller owns a Freefall task. Finish it and reconnect.');
      }
      const stopCheck = await this.stopFreefallAndConfirmTerminal({
        expectRemoteTask: true,
        remoteTaskId: persistedActive?.remoteFreefallTaskId ?? null,
      });
      if (!stopCheck.confirmedStopped) {
        activeBlockError = `A previous Freefall task (${
          persistedActive?.taskId || persistedActive?.correlationId || 'active'
        }) is still running and could not be stopped: ${stopCheck.error}`;
        this.staleActiveError = activeBlockError;
        return {
          reconciledCount: 0,
          stoppedCount: 0,
          staleClearedCount: 0,
          activeBlockError,
        };
      }
      stoppedCount = remoteActiveTasks.length;
    }

    const nowIso = new Date().toISOString();
    for (let i = 0; i < this.history.length; i++) {
      const item = this.history[i];
      const isNonTerminal =
        item.state === 'Starting' ||
        item.state === 'Running' ||
        item.lifecycleState === 'starting' ||
        item.lifecycleState === 'running' ||
        item.lifecycleState === 'cancelling';
      if (!isNonTerminal) continue;

      const durationMs = Math.max(0, Date.now() - Date.parse(item.startedAt || nowIso));
      const recoveryNote =
        stoppedCount > 0
          ? 'Recovered and stopped abandoned Freefall task on Local Agent startup.'
          : 'Cleared stale incomplete task lock after Local Agent restart; no active Freefall task found.';
      this.history[i] = {
        ...item,
        state: 'Interrupted',
        lifecycleState: 'interrupted',
        endedAt: nowIso,
        durationMs: Number.isFinite(durationMs) ? durationMs : 0,
        notes: [...item.notes, recoveryNote],
        error: item.error || recoveryNote,
        diagnostics: item.diagnostics
          ? {
              ...item.diagnostics,
              taskStatus: 'Interrupted',
              lifecycleState: 'interrupted',
            }
          : undefined,
      };
      staleClearedCount += 1;
    }

    this.staleActiveError = null;
    this.freefall.setTaskRunning(false);
    this.persistStateSync(null);

    return {
      reconciledCount: staleClearedCount,
      stoppedCount,
      staleClearedCount,
      activeBlockError: null,
    };
  }

  async stopActiveTask(
    reason = 'Stopped by user request.',
    stopMode: 'cancelled' | 'interrupted' = 'interrupted'
  ): Promise<StopActiveTaskResult> {
    if (this.cancellationPromise) {
      return this.cancellationPromise;
    }

    const execCancel = async (): Promise<StopActiveTaskResult> => {
      const active = this.activeTask;
      const expectRemote = Boolean(active?.remoteFreefallTaskId);
      const remoteTaskId = active?.remoteFreefallTaskId ?? null;

      if (active) {
        active.cancelled = true;
        active.cancelMode = stopMode;
        active.stopReason = reason;
        const idx = this.history.findIndex((item) => item.correlationId === active.correlationId);
        if (idx >= 0) {
          this.history[idx] = {
            ...this.history[idx],
            lifecycleState: 'cancelling',
          };
          this.persistStateSync();
        }
        active.abortController.abort(new Error(reason));
      }

      if (active) {
        // Local workers settle on child close. A stop timeout cannot prove that input stopped.
        await active.settledPromise;
      }

      const stopCheck = await this.stopFreefallAndConfirmTerminal({
        expectRemoteTask: expectRemote || Boolean(this.staleActiveError),
        remoteTaskId,
      });

      if (!stopCheck.confirmedStopped) {
        const errMsg = stopCheck.error || 'Unable to confirm that active Freefall task stopped.';
        this.staleActiveError = `A Freefall desktop task (${
          active?.taskId || active?.correlationId || 'active'
        }) is still running and could not be stopped: ${errMsg}`;
        if (active) {
          const idx = this.history.findIndex((item) => item.correlationId === active.correlationId);
          if (idx >= 0) {
            this.history[idx] = {
              ...this.history[idx],
              state: 'Failed',
              lifecycleState: 'failed',
              endedAt: new Date().toISOString(),
              error: errMsg,
            };
          }
          if (this.activeTask?.correlationId === active.correlationId) {
            this.activeTask = null;
          }
        }
        this.persistStateSync();
        return {
          stopped: false,
          stillRunning: true,
          taskId: active?.taskId ?? null,
          correlationId: active?.correlationId ?? null,
          lifecycleState: 'failed',
          error: errMsg,
        };
      }

      this.staleActiveError = null;
      if (active) {
        const idx = this.history.findIndex((item) => item.correlationId === active.correlationId);
        if (idx >= 0) {
          this.history[idx] = {
            ...this.history[idx],
            state: 'Interrupted',
            lifecycleState: stopMode,
            endedAt: this.history[idx].endedAt || new Date().toISOString(),
            error: reason,
            diagnostics: this.history[idx].diagnostics
              ? {
                  ...this.history[idx].diagnostics!,
                  taskStatus: 'Interrupted',
                  lifecycleState: stopMode,
                }
              : undefined,
          };
        }
        if (this.activeTask?.correlationId === active.correlationId) {
          this.activeTask = null;
        }
      }
      this.freefall.setTaskRunning(false);
      this.persistStateSync(null);

      return {
        stopped: true,
        stillRunning: false,
        taskId: active?.taskId ?? null,
        correlationId: active?.correlationId ?? null,
        lifecycleState: stopMode,
      };
    };

    this.cancellationPromise = execCancel().finally(() => {
      this.cancellationPromise = null;
    });
    return this.cancellationPromise;
  }

  async runTask(input: RunDesktopTaskInput): Promise<RunDesktopTaskResult> {
    const command = input.command.trim();
    if (!command) {
      throw new Error('Desktop task command cannot be empty.');
    }
    if (this.cancellationPromise) {
      const activeId = this.activeTask?.taskId || this.activeTask?.correlationId || 'previous';
      throw new Error(
        `Cancellation is already in progress for Freefall task (${activeId}). Wait for cancellation to finish before starting another.`
      );
    }
    if (this.staleActiveError) {
      throw new Error(this.staleActiveError);
    }
    if (this.activeTask) {
      throw new Error(
        `A Freefall desktop task (${this.activeTask.taskId || this.activeTask.correlationId}) is already running. Stop it before starting another.`
      );
    }

    const mode: FreefallMode = input.mode ?? this.config.defaultMode;
    if (mode === 'drive' && input.confirmDrive !== true) {
      throw new Error('Executing a task in "drive" mode requires explicit confirmDrive confirmation.');
    }

    const shouldVerify =
      input.verifyAfterExecution ?? (mode !== 'dry-run' && mode !== 'guide');
    if (input.executionId && this.history.some(item => item.executionId === input.executionId)) {
      throw new Error('Desktop execution ID already used. Check task history before authorizing another action.');
    }
    const launchTarget =
      mode !== 'dry-run' && mode !== 'guide'
        ? extractWindowsLaunchTarget(command)
        : null;

    const correlationId = `ff_${crypto.randomUUID()}`;
    const executionId = input.executionId ?? correlationId;
    if (this.options.stateFilePath) {
      const ledger = this.options.stateFilePath + '.executions';
      fs.mkdirSync(ledger, {recursive: true});
      const key = crypto.createHash('sha256').update(executionId).digest('hex');
      try {
        fs.writeFileSync(path.join(ledger, key), correlationId, {flag: 'wx', flush: true});
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Desktop execution ID already used.');
        throw new Error('Unable to reserve desktop execution ID. No action started.');
      }
    }
    const startedAtMs = Date.now();
    const timeoutMs = input.timeoutMs ?? this.config.taskTimeoutMs;
    const pollIntervalMs = input.pollIntervalMs ?? 900;

    const previousMode: FreefallMode =
      typeof this.freefall.getMode === 'function' ? this.freefall.getMode() : this.config.defaultMode;
    const mcpConnectedBefore =
      typeof this.freefall.isConnected === 'function' ? this.freefall.isConnected() : true;

    const diagnostics: DesktopExecutionDiagnostics = {
      taskId: input.taskId ?? null,
      executionId,
      localAgentConnected: true,
      freefallMcpConnected: mcpConnectedBefore,
      modeBeforeExecution: previousMode,
      requestedMode: mode,
      modeSwitchResult: { ok: mode === previousMode, mode: previousMode },
      actArguments: null,
      freefallToolResponse: null,
      actionsDispatched: 0,
      taskStatus: 'Starting',
      lifecycleState: 'starting',
      postActionScreenshotAt: null,
      verificationResult: null,
    };

    const entry: DesktopTaskDiagnosticEntry = {
      correlationId,
      taskId: input.taskId ?? null,
      executionId,
      commandSummary: command.slice(0, 120),
      mode,
      provider: this.config.provider,
      state: 'Starting',
      lifecycleState: 'starting',
      startedAt: new Date(startedAtMs).toISOString(),
      endedAt: null,
      durationMs: null,
      actionsDispatched: 0,
      notes: [],
      error: null,
      diagnostics: { ...diagnostics },
    };

    let resolveSettled!: () => void;
    const settledPromise = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });

    const abortController = new AbortController();
    const activeState: ActiveTaskExecution = {
      correlationId,
      taskId: input.taskId ?? null,
      remoteFreefallTaskId: null,
      executionId,
      commandSummary: entry.commandSummary,
      startedAtMs,
      abortController,
      cancelled: false,
      cancelMode: null,
      stopReason: null,
      timedOut: false,
      settled: false,
      settledPromise,
      resolveSettled,
    };
    this.activeTask = activeState;
    this.freefall.setTaskRunning(true);
    this.recordEntry(entry);

    const hardTimeoutTimer = setTimeout(() => {
      if (activeState.settled || activeState.cancelled) return;
      activeState.timedOut = true;
      abortController.abort(
        new Error(
          `Desktop task ${activeState.taskId || correlationId} timed out after ${Math.round(timeoutMs / 1000)}s.`
        )
      );
    }, timeoutMs);

    let switchedMode = false;
    let actionsDispatched = false;
    let keepLockBecauseStopFailed = false;

    const syncDiagnostics = (status: DesktopTaskOutcomeState, lifecycle?: DesktopTaskLifecycleState) => {
      diagnostics.taskStatus = status;
      if (lifecycle) {
        diagnostics.lifecycleState = lifecycle;
      }
      entry.actionsDispatched = diagnostics.actionsDispatched;
      entry.diagnostics = { ...diagnostics };
    };

    const buildCancelledResult = (
      notes: string[],
      reason: string
    ): RunDesktopTaskResult => {
      const durationMs = Date.now() - startedAtMs;
      const lifecycle: DesktopTaskLifecycleState = activeState.cancelMode ?? 'interrupted';
      entry.state = 'Interrupted';
      entry.lifecycleState = lifecycle;
      entry.endedAt = new Date().toISOString();
      entry.durationMs = durationMs;
      entry.notes = notes;
      entry.error = reason;
      syncDiagnostics('Interrupted', lifecycle);
      this.recordEntry({ ...entry });
      return {
        ok: false,
        verified: false,
        actionsDispatched,
        actionsDispatchedCount: diagnostics.actionsDispatched,
        correlationId,
        taskId: activeState.taskId,
        executionId,
        state: 'Interrupted',
        lifecycleState: lifecycle,
        mode,
        durationMs,
        notes,
        summary: reason,
        diagnostics: { ...diagnostics },
        error: reason,
      };
    };

    const finalizeWithVerification = async (params: {
      baseTaskId: string | null;
      baseNotes: string[];
      baseSummary: string;
    }): Promise<RunDesktopTaskResult> => {
      if (activeState.cancelled) {
        return buildCancelledResult(params.baseNotes, activeState.stopReason || 'Task interrupted by stop request.');
      }

      if (mode === 'dry-run') {
        const durationMs = Date.now() - startedAtMs;
        const msg = `Dry-run simulation completed (mode=dry-run); no real desktop action executed for "${command}".`;
        entry.state = 'Completed';
        entry.lifecycleState = 'completed';
        entry.endedAt = new Date().toISOString();
        entry.durationMs = durationMs;
        entry.notes = params.baseNotes;
        syncDiagnostics('Completed', 'completed');
        this.recordEntry({ ...entry });
        return {
          ok: true,
          verified: false,
          actionsDispatched,
          actionsDispatchedCount: diagnostics.actionsDispatched,
          correlationId,
          taskId: params.baseTaskId,
          executionId,
          state: 'Completed',
          lifecycleState: 'completed',
          mode,
          durationMs,
          notes: entry.notes,
          summary: msg,
          diagnostics: { ...diagnostics },
        };
      }

      if (!shouldVerify) {
        const durationMs = Date.now() - startedAtMs;
        entry.state = 'Completed';
        entry.lifecycleState = 'completed';
        entry.endedAt = new Date().toISOString();
        entry.durationMs = durationMs;
        entry.notes = params.baseNotes;
        syncDiagnostics('Completed', 'completed');
        this.recordEntry({ ...entry });
        return {
          ok: true,
          verified: true,
          actionsDispatched,
          actionsDispatchedCount: diagnostics.actionsDispatched,
          correlationId,
          taskId: params.baseTaskId,
          executionId,
          state: 'Completed',
          lifecycleState: 'completed',
          mode,
          durationMs,
          notes: entry.notes,
          summary: params.baseSummary,
          diagnostics: { ...diagnostics },
        };
      }

      let verificationRes: VerifyDesktopOutcomeResult;
      try {
        verificationRes = await raceWithAbort(
          verifyDesktopOutcomeWithVision({
            freefall: this.freefall,
            config: this.config,
            command,
            expectedTarget: launchTarget || input.expectedTarget || command,
            fetchFn: input.fetchFn,
            signal: abortController.signal,
            manageRunningFlag: false,
          }),
          abortController.signal
        );
      } catch (verifyErr) {
        if (activeState.cancelled) {
          return buildCancelledResult(params.baseNotes, activeState.stopReason || 'Task cancelled during verification.');
        }
        if (activeState.timedOut) {
          throw verifyErr;
        }
        const durationMs = Date.now() - startedAtMs;
        const errMsg =
          verifyErr instanceof Error
            ? `Action ran, but post-action screen verification failed: ${verifyErr.message}`
            : 'Action ran, but post-action screen verification failed.';
        entry.state = 'Failed';
        entry.lifecycleState = 'failed';
        entry.endedAt = new Date().toISOString();
        entry.durationMs = durationMs;
        entry.notes = [...params.baseNotes, errMsg];
        entry.error = errMsg;
        syncDiagnostics('Failed', 'failed');
        this.recordEntry({ ...entry });
        return {
          ok: false,
          verified: false,
          actionsDispatched,
          actionsDispatchedCount: diagnostics.actionsDispatched,
          correlationId,
          taskId: params.baseTaskId,
          executionId,
          state: 'Failed',
          lifecycleState: 'failed',
          mode,
          durationMs,
          notes: entry.notes,
          summary: errMsg,
          diagnostics: { ...diagnostics },
          error: errMsg,
        };
      }

      diagnostics.postActionScreenshotAt = verificationRes.vision.capturedAt;
      diagnostics.verificationResult = {
        verified: verificationRes.verified,
        observed: verificationRes.observed,
        model: verificationRes.vision.model,
        width: verificationRes.vision.width,
        height: verificationRes.vision.height,
        durationMs: verificationRes.vision.durationMs,
      };

      const durationMs = Date.now() - startedAtMs;
      const noteWithVision = `Post-action screen (${verificationRes.vision.width}x${verificationRes.vision.height}, ${verificationRes.vision.model}): ${verificationRes.observed}`;
      const allNotes = [...params.baseNotes, noteWithVision];

      if (!verificationRes.verified) {
        const unverifiedMsg = `Desktop execution finished (${diagnostics.actionsDispatched} OS events dispatched), but screen observation did not confirm "${launchTarget || command}" is open. Observed: ${verificationRes.observed}`;
        entry.state = 'Failed';
        entry.lifecycleState = 'failed';
        entry.endedAt = new Date().toISOString();
        entry.durationMs = durationMs;
        entry.notes = allNotes;
        entry.error = unverifiedMsg;
        syncDiagnostics('Failed', 'failed');
        this.recordEntry({ ...entry });
        return {
          ok: false,
          verified: false,
          actionsDispatched,
          actionsDispatchedCount: diagnostics.actionsDispatched,
          correlationId,
          taskId: params.baseTaskId,
          executionId,
          state: 'Failed',
          lifecycleState: 'failed',
          mode,
          durationMs,
          notes: allNotes,
          summary: unverifiedMsg,
          observed: verificationRes.observed,
          verification: {
            verified: false,
            model: verificationRes.vision.model,
            width: verificationRes.vision.width,
            height: verificationRes.vision.height,
            durationMs: verificationRes.vision.durationMs,
          },
          diagnostics: { ...diagnostics },
          error: unverifiedMsg,
        };
      }

      const verifiedSummary = `Verified via screen observation (${verificationRes.vision.width}x${verificationRes.vision.height}, ${verificationRes.vision.model}): ${verificationRes.observed}`;
      entry.state = 'Completed';
      entry.lifecycleState = 'completed';
      entry.endedAt = new Date().toISOString();
      entry.durationMs = durationMs;
      entry.notes = allNotes;
      syncDiagnostics('Completed', 'completed');
      this.recordEntry({ ...entry });
      return {
        ok: true,
        verified: true,
        actionsDispatched,
        actionsDispatchedCount: diagnostics.actionsDispatched,
        correlationId,
        taskId: params.baseTaskId,
        executionId,
        state: 'Completed',
        lifecycleState: 'completed',
        mode,
        durationMs,
        notes: allNotes,
        summary: verifiedSummary,
        observed: verificationRes.observed,
        verification: {
          verified: true,
          model: verificationRes.vision.model,
          width: verificationRes.vision.width,
          height: verificationRes.vision.height,
          durationMs: verificationRes.vision.durationMs,
        },
        diagnostics: { ...diagnostics },
      };
    };

    try {
      const native = mode === 'background' ? windowAction(command) : null;
      const browser = mode === 'background' ? browserAction(command) : null;
      const localExecution = Boolean(this.options.windowExecutor && (browser || (native && this.config.pythonPath)));
      if (native?.verb === 'youtube' && !localExecution) {
        throw new Error('The Windows Chrome adapter is unavailable. Check the local agent Python runtime.');
      }
      if (!localExecution && typeof this.freefall.ensureConnected === 'function') {
        await raceWithAbort(this.freefall.ensureConnected(), abortController.signal);
        diagnostics.freefallMcpConnected = true;
      }

      if (this.options.windowExecutor && (browser || (native && this.config.pythonPath))) {
        entry.state = 'Running';
        entry.lifecycleState = 'running';
        diagnostics.actArguments = browser ?? native!;
        diagnostics.modeSwitchResult = { ok: true, mode: previousMode, mcpModeApplied: false, note: 'Windows adapter. MCP mode unchanged.' };
        actionsDispatched = true; // once handed off, never automatically replay an uncertain result
        diagnostics.actionsDispatched = 1;
        syncDiagnostics('Running', 'running');
        this.recordEntry({ ...entry });
        const operation = browser ? runBrowserAction(browser,abortController.signal)
          : this.options.windowExecutor(this.config.pythonPath!,native!,abortController.signal);
        const size = await operation.catch(error => {
          diagnostics.freefallToolResponse = error?.evidence ?? null;
          throw error;
        });
        diagnostics.freefallToolResponse = size.evidence ?? null;
        abortController.signal.throwIfAborted();
        const durationMs = Date.now() - startedAtMs;
        const observed = 'observed' in size ? String(size.observed) : native!.verb === 'type' ? 'Test sentence verified in the Notepad scratch document.'
          : native!.verb === 'youtube' ? 'YouTube is open in Google Chrome.'
          : native!.target + (native!.verb === 'focus' ? ' is in the foreground.' : ' is visible.');
        const windowOnly = size.evidence && 'windowOnly' in size.evidence && size.evidence.windowOnly === true;
        const verification = { verified: true, model: browser ? 'Chrome URL + DOM + screenshot' : windowOnly ? 'Win32 process + visible window' : 'Win32 process + visible window capture', durationMs, width:size.width, height:size.height };
        if (process.env.NODE_ENV === 'development') console.debug('[ARC timing] adapter execution and verification', durationMs, 'ms');
        if (!windowOnly) diagnostics.postActionScreenshotAt = new Date().toISOString();
        diagnostics.verificationResult = { ...verification, observed };
        entry.state = 'Completed';
        entry.lifecycleState = 'completed';
        entry.durationMs = durationMs;
        entry.endedAt = new Date().toISOString();
        entry.notes = [observed];
        syncDiagnostics('Completed', 'completed');
        this.recordEntry({ ...entry });
        return { ok: true, verified: true, actionsDispatched, actionsDispatchedCount: 1,
          correlationId, executionId, taskId: entry.taskId, state: entry.state, lifecycleState: entry.lifecycleState,
          mode, durationMs, notes: entry.notes, summary: observed, observed, verification, diagnostics };
      }
      if (this.options.windowExecutor && launchTarget) {
        throw new Error('No safe Windows adapter available for this application and mode. No input sent.');
      }
      if (mode !== previousMode && typeof this.freefall.setMode === 'function') {
        try {
          const modeRes = await raceWithAbort(
            this.freefall.setMode(mode, { confirmDrive: input.confirmDrive }),
            abortController.signal
          );
          diagnostics.modeSwitchResult = {
            ok: true,
            mode: modeRes.mode,
            mcpModeApplied: modeRes.mcpModeApplied,
            ...(modeRes.note ? { note: modeRes.note } : {}),
          };
          switchedMode = true;
        } catch (modeErr) {
          if (activeState.cancelled || activeState.timedOut) {
            throw modeErr;
          }
          const msg =
            modeErr instanceof Error ? modeErr.message : `Failed switching Freefall to ${mode} mode.`;
          diagnostics.modeSwitchResult = { ok: false, error: msg };
          throw new Error(msg);
        }
      }

      if (launchTarget) {
        const actLines = [
          'press win',
          'wait 450',
          `type ${JSON.stringify(launchTarget)}`,
          'wait 850',
          'press return',
          'wait 1800',
        ];
        diagnostics.actArguments = actLines;
        entry.state = 'Running';
        entry.lifecycleState = 'running';
        entry.notes = [`Launching "${launchTarget}" in mode=${mode}`];
        syncDiagnostics('Running', 'running');
        this.recordEntry({ ...entry });

        await raceWithAbort(
          this.freefall.callTool('freefall_observe', {}, 20000, abortController.signal),
          abortController.signal
        );

        if (typeof this.freefall.executeLiveWindowsLines === 'function') {
          const liveRes = await raceWithAbort(
            this.freefall.executeLiveWindowsLines(actLines, 25000, abortController.signal),
            abortController.signal
          );
          diagnostics.freefallToolResponse = liveRes;
          diagnostics.actionsDispatched = liveRes.actionsDispatched;

          if (!liveRes.ok || liveRes.actionsDispatched <= 0) {
            throw new Error(
              liveRes.error ||
                `No keyboard events were dispatched to Windows desktop (actionsDispatched=${liveRes.actionsDispatched}).`
            );
          }
          actionsDispatched = true;
          return await finalizeWithVerification({
            baseTaskId: input.taskId ?? null,
            baseNotes: [
              ...entry.notes,
              `Freefall WindowsBackend (${liveRes.backend}) injected ${liveRes.actionsDispatched} OS input events.`,
            ],
            baseSummary: `Executed Freefall Windows launch sequence for "${launchTarget}".`,
          });
        }

        const actRes = await raceWithAbort(
          this.freefall.callTool('freefall_act', { lines: actLines }, 30000, abortController.signal),
          abortController.signal
        );
        const rawActLines = Array.isArray((actRes as { content?: Array<{ text?: string }> })?.content)
          ? (actRes as { content: Array<{ text?: string }> }).content
              .map((c) => c.text)
              .filter((t): t is string => Boolean(t))
          : [];
        diagnostics.freefallToolResponse = rawActLines;

        const refusedOrSkipped = rawActLines.find((line) =>
          /\b(?:refused|skipped|dry_run_only|error)\b|needs the Freefall app client/i.test(line)
        );
        if (refusedOrSkipped || rawActLines.length === 0) {
          diagnostics.actionsDispatched = 0;
          throw new Error(
            refusedOrSkipped
              ? `Freefall refused or skipped keyboard input: ${refusedOrSkipped}`
              : 'Freefall returned empty act response; no keyboard events were dispatched.'
          );
        }

        diagnostics.actionsDispatched = rawActLines.length;
        actionsDispatched = true;
        return await finalizeWithVerification({
          baseTaskId: input.taskId ?? null,
          baseNotes: [...entry.notes, ...rawActLines],
          baseSummary: `Executed Freefall Windows launch sequence for "${launchTarget}".`,
        });
      }

      if (
        mode !== 'dry-run' &&
        mode !== 'guide' &&
        diagnostics.modeSwitchResult?.mcpModeApplied === false
      ) {
        throw new Error(
          diagnostics.modeSwitchResult.note ||
            `Freefall MCP local session is locked to dry-run for freefall_run_task; cannot run "${command}" safely in ${mode} mode without a connected Freefall client.`
        );
      }

      const startRes = await raceWithAbort(
        this.freefall.callTool(
          'freefall_run_task',
          { text: command, mode },
          Math.min(timeoutMs, 30000),
          abortController.signal
        ),
        abortController.signal
      );
      diagnostics.actArguments = { text: command, mode };
      diagnostics.freefallToolResponse = startRes;
      actionsDispatched = mode !== 'dry-run';
      if (actionsDispatched) {
        diagnostics.actionsDispatched = 1;
      }
      const parsedStart = parseToolJson(startRes);
      const remoteTaskId =
        parsedStart.task_id != null && String(parsedStart.task_id).trim() !== ''
          ? String(parsedStart.task_id).trim()
          : parsedStart.id != null && String(parsedStart.id).trim() !== ''
            ? String(parsedStart.id).trim()
            : null;
      const numericFreefallId = typeof parsedStart.id === 'number';
      const effectiveTaskId = remoteTaskId ?? input.taskId ?? null;
      activeState.taskId = effectiveTaskId;
      activeState.remoteFreefallTaskId = remoteTaskId;
      entry.taskId = effectiveTaskId;
      entry.state = 'Running';
      entry.lifecycleState = 'running';
      syncDiagnostics('Running', 'running');
      this.recordEntry({ ...entry });

      if (!remoteTaskId) {
        const directCheck = classifyFreefallTaskState(parsedStart);
        if (directCheck.terminal && directCheck.state !== 'Completed') {
          const durationMs = Date.now() - startedAtMs;
          entry.state = directCheck.state;
          entry.lifecycleState = directCheck.lifecycleState;
          entry.endedAt = new Date().toISOString();
          entry.durationMs = durationMs;
          entry.notes = directCheck.notes;
          entry.error = directCheck.reason;
          syncDiagnostics(directCheck.state, directCheck.lifecycleState);
          this.recordEntry({ ...entry });
          return {
            ok: false,
            verified: false,
            actionsDispatched,
            actionsDispatchedCount: diagnostics.actionsDispatched,
            correlationId,
            taskId: effectiveTaskId,
            executionId,
            state: directCheck.state,
            lifecycleState: directCheck.lifecycleState,
            mode,
            durationMs,
            notes: entry.notes,
            summary: directCheck.reason || 'Desktop task did not complete.',
            diagnostics: { ...diagnostics },
            error: directCheck.reason || undefined,
          };
        }

        return await finalizeWithVerification({
          baseTaskId: effectiveTaskId,
          baseNotes: directCheck.notes,
          baseSummary:
            entry.notes[entry.notes.length - 1] || `Freefall accepted task in ${mode} mode.`,
        });
      }

      const deadline = startedAtMs + timeoutMs;
      let latestNotes = Array.isArray(parsedStart.notes) ? parsedStart.notes.map(String) : [];

      while (Date.now() < deadline) {
        if (activeState.cancelled) {
          return buildCancelledResult(latestNotes, activeState.stopReason || 'Task interrupted by stop request.');
        }

        const statusArgs =
          numericFreefallId || /^\d+$/.test(remoteTaskId)
            ? { id: Number(remoteTaskId) }
            : { task_id: remoteTaskId };

        const statusRes = await raceWithAbort(
          this.freefall.callTool(
            'freefall_task_status',
            statusArgs,
            15000,
            abortController.signal
          ),
          abortController.signal
        );
        const parsedStatus = parseToolJson(statusRes);
        const classified = classifyFreefallTaskState(parsedStatus);
        if (classified.notes.length > 0) {
          latestNotes = classified.notes;
        }

        if (classified.terminal) {
          if (classified.state !== 'Completed') {
            const durationMs = Date.now() - startedAtMs;
            entry.state = classified.state;
            entry.lifecycleState = classified.lifecycleState;
            entry.endedAt = new Date().toISOString();
            entry.durationMs = durationMs;
            entry.notes = latestNotes;
            entry.error = classified.reason;
            syncDiagnostics(classified.state, classified.lifecycleState);
            this.recordEntry({ ...entry });
            return {
              ok: false,
              verified: false,
              actionsDispatched,
              actionsDispatchedCount: diagnostics.actionsDispatched,
              correlationId,
              taskId: effectiveTaskId,
              executionId,
              state: classified.state,
              lifecycleState: classified.lifecycleState,
              mode,
              durationMs,
              notes: latestNotes,
              summary: classified.reason || `Desktop task ${effectiveTaskId} ${classified.state}.`,
              diagnostics: { ...diagnostics },
              error: classified.reason || undefined,
            };
          }

          return await finalizeWithVerification({
            baseTaskId: effectiveTaskId,
            baseNotes: latestNotes,
            baseSummary:
              latestNotes[latestNotes.length - 1] || `Desktop task ${effectiveTaskId} completed (${mode}).`,
          });
        }

        await delayWithAbort(pollIntervalMs, abortController.signal);
      }

      // Polling loop exceeded deadline
      activeState.timedOut = true;
      const stopCheck = await this.stopFreefallAndConfirmTerminal({
        expectRemoteTask: Boolean(activeState.remoteFreefallTaskId),
        remoteTaskId: activeState.remoteFreefallTaskId,
      });
      if (!stopCheck.confirmedStopped) {
        keepLockBecauseStopFailed = true;
        this.staleActiveError =
          stopCheck.error || `Desktop task ${effectiveTaskId} timed out and could not be stopped.`;
      }
      const durationMs = Date.now() - startedAtMs;
      const timeoutMsg = `Desktop task ${effectiveTaskId} timed out after ${Math.round(timeoutMs / 1000)}s.`;
      entry.state = 'Failed';
      entry.lifecycleState = 'timed_out';
      entry.endedAt = new Date().toISOString();
      entry.durationMs = durationMs;
      entry.notes = latestNotes;
      entry.error = timeoutMsg;
      syncDiagnostics('Failed', 'timed_out');
      this.recordEntry({ ...entry });
      return {
        ok: false,
        verified: false,
        actionsDispatched,
        actionsDispatchedCount: diagnostics.actionsDispatched,
        correlationId,
        taskId: effectiveTaskId,
        executionId,
        state: 'Failed',
        lifecycleState: 'timed_out',
        mode,
        durationMs,
        notes: latestNotes,
        summary: timeoutMsg,
        diagnostics: { ...diagnostics },
        error: timeoutMsg,
      };
    } catch (err) {
      if (activeState.cancelled) {
        return buildCancelledResult(entry.notes, activeState.stopReason || 'Task interrupted by stop request.');
      }

      if (activeState.timedOut) {
        const stopCheck = await this.stopFreefallAndConfirmTerminal({
          expectRemoteTask: Boolean(activeState.remoteFreefallTaskId),
          remoteTaskId: activeState.remoteFreefallTaskId,
        });
        if (!stopCheck.confirmedStopped) {
          keepLockBecauseStopFailed = true;
          this.staleActiveError =
            stopCheck.error || `Desktop task timed out and could not be confirmed stopped.`;
        }
        const durationMs = Date.now() - startedAtMs;
        const timeoutMsg =
          err instanceof Error && err.message
            ? err.message
            : `Desktop task ${activeState.taskId || correlationId} timed out after ${Math.round(timeoutMs / 1000)}s.`;
        entry.state = 'Failed';
        entry.lifecycleState = 'timed_out';
        entry.endedAt = new Date().toISOString();
        entry.durationMs = durationMs;
        entry.error = timeoutMsg;
        syncDiagnostics('Failed', 'timed_out');
        this.recordEntry({ ...entry });
        return {
          ok: false,
          verified: false,
          actionsDispatched,
          actionsDispatchedCount: diagnostics.actionsDispatched,
          correlationId,
          taskId: activeState.taskId ?? input.taskId ?? null,
          executionId,
          state: 'Failed',
          lifecycleState: 'timed_out',
          mode,
          durationMs,
          notes: entry.notes,
          summary: timeoutMsg,
          diagnostics: { ...diagnostics },
          error: timeoutMsg,
        };
      }

      const durationMs = Date.now() - startedAtMs;
      const errMsg = err instanceof Error ? err.message : 'Desktop task execution failed.';
      entry.state = 'Failed';
      entry.lifecycleState = 'failed';
      entry.endedAt = new Date().toISOString();
      entry.durationMs = durationMs;
      entry.error = errMsg;
      syncDiagnostics('Failed', 'failed');
      this.recordEntry({ ...entry });
      return {
        ok: false,
        verified: false,
        actionsDispatched,
        actionsDispatchedCount: diagnostics.actionsDispatched,
        correlationId,
        taskId: activeState.taskId ?? input.taskId ?? null,
        executionId,
        state: 'Failed',
        lifecycleState: 'failed',
        mode,
        durationMs,
        notes: entry.notes,
        summary: errMsg,
        diagnostics: { ...diagnostics },
        error: errMsg,
      };
    } finally {
      clearTimeout(hardTimeoutTimer);
      if (switchedMode && typeof this.freefall.setMode === 'function') {
        await this.freefall.setMode(previousMode).catch(() => null);
      }
      activeState.settled = true;
      activeState.resolveSettled();

      // Guarantee terminal entry state even if an unforeseen throw happened
      if (
        entry.state === 'Starting' ||
        entry.state === 'Running' ||
        entry.lifecycleState === 'starting' ||
        entry.lifecycleState === 'running'
      ) {
        const fallbackLifecycle: DesktopTaskLifecycleState = activeState.cancelled
          ? activeState.cancelMode ?? 'interrupted'
          : activeState.timedOut
            ? 'timed_out'
            : 'failed';
        entry.state = toOutcomeState(fallbackLifecycle);
        entry.lifecycleState = fallbackLifecycle;
        entry.endedAt = entry.endedAt || new Date().toISOString();
        entry.durationMs = entry.durationMs ?? Date.now() - startedAtMs;
        syncDiagnostics(entry.state, fallbackLifecycle);
      }

      // If cancellation is actively running, stopActiveTask owns clearing the lock after Freefall confirms stopped.
      if (!activeState.cancelled && !keepLockBecauseStopFailed) {
        if (this.activeTask?.correlationId === correlationId) {
          this.activeTask = null;
        }
        this.freefall.setTaskRunning(false);
        this.persistStateSync(null);
      } else {
        this.persistStateSync();
      }
    }
  }
}
