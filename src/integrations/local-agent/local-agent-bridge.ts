import { stageTimer } from '@/lib/ai/stage-timer';
import { isCloudDeployment } from '@/lib/config';
import crypto from 'node:crypto';
import type {
  DesktopRuntimeDiagnosticsDto,
  DesktopTaskDiagnosticEntryDto,
  DesktopVisionDescribeResult,
  FreefallMode,
} from '@/integrations/freefall/types';

export type LocalAgentConnectionState =
  | 'online'
  | 'slow'
  | 'timeout'
  | 'offline'
  | 'cloud_mode'
  | 'unpaired'
  | 'wrong_owner'
  | 'wrong_device'
  | 'http_error';

export interface LocalAgentStatusDto {
  reachable: boolean;
  paired: boolean;
  pairingConfigured: boolean;
  connectionState?: LocalAgentConnectionState;
  latencyMs?: number;
  baseUrl: string;
  freefallInstalled: boolean;
  freefallConnected: boolean;
  freefallState?: string;
  freefallMode?: FreefallMode;
  wakeEngine: string;
  wakeActive: boolean;
  wakeModelReady?: boolean;
  microphoneEnabled: boolean;
  orbState: string;
  emergencyStop: boolean;
  lastError: string | null;
}

export interface DesktopHealthSnapshot {
  recovering?: boolean;
  ok: boolean;
  reachable: boolean;
  paired: boolean;
  emergencyStop: boolean;
  taskRunning: boolean;
  desktop: DesktopRuntimeDiagnosticsDto | null;
  recentTasks: DesktopTaskDiagnosticEntryDto[];
  error?: string;
}

let cachedStatus: { key: string; expires: number; value: Promise<LocalAgentStatusDto> } | undefined;
const inFlightActivityStatus = new Map<
  string,
  Promise<{
    ok: boolean;
    status?: Record<string, unknown>;
    connectionState?: LocalAgentConnectionState;
    latencyMs?: number;
    error?: string;
  }>
>();

export function classifyLocalAgentFetchError(err: unknown): {
  state: 'timeout' | 'offline';
  error: string;
} {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
    return {
      state: 'timeout',
      error: 'Windows Local Agent is running slowly or timed out. Check if it is starting up or busy.',
    };
  }
  return {
    state: 'offline',
    error: 'Windows Local Agent is not running on 127.0.0.1.',
  };
}

export function classifyLocalAgentHttpStatus(
  status: number,
  errorText?: string | null
): { state: LocalAgentConnectionState; error: string } {
  const detail = (errorText || '').trim();
  if (status === 401) {
    return {
      state: 'unpaired',
      error: detail || 'ARC_LOCAL_AGENT_TOKEN does not match the running Windows Local Agent.',
    };
  }
  if (status === 403) {
    if (/device/i.test(detail)) {
      return {
        state: 'wrong_device',
        error: detail || 'Forbidden: desktop agent is bound to a different ARC device ID.',
      };
    }
    return {
      state: 'wrong_owner',
      error: detail || 'Forbidden: desktop agent is paired to a different ARC user.',
    };
  }
  return {
    state: 'http_error',
    error: detail || `Local agent returned HTTP ${status}.`,
  };
}

export class LocalAgentBridge {
  private readonly baseUrl: string;
  private readonly pairingToken: string;
  private readonly expectedFingerprint: string | null;
  private readonly ownerUserId?: string;
  private readonly configuredOwnerId?: string;
  private readonly deviceId?: string;

  constructor(options?: { port?: number; token?: string; ownerUserId?: string; deviceId?: string }) {
    const port = options?.port ?? (Number(process.env.ARC_LOCAL_AGENT_PORT) || 47821);
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.pairingToken = (options?.token || process.env.ARC_LOCAL_AGENT_TOKEN || '').trim();
    // Strictly preserve the caller's authenticated userId — NEVER substitute ARC_LOCAL_AGENT_OWNER_ID
    this.ownerUserId = options?.ownerUserId?.trim() || undefined;
    this.configuredOwnerId = process.env.ARC_LOCAL_AGENT_OWNER_ID?.trim() || undefined;
    this.deviceId = options?.deviceId?.trim() || process.env.ARC_LOCAL_AGENT_DEVICE_ID?.trim() || undefined;
    this.expectedFingerprint = this.pairingToken
      ? crypto.createHash('sha256').update(this.pairingToken).digest('hex').slice(0, 12)
      : null;
  }

  private checkOwnership(): { ok: true } | { ok: false; error: string } {
    if (!this.configuredOwnerId) return { ok: true };
    if (!this.ownerUserId) {
      return {
        ok: false,
        error: 'Authenticated ARC user identity is required to access the paired desktop agent.',
      };
    }
    if (this.ownerUserId !== this.configuredOwnerId) {
      return {
        ok: false,
        error: 'Forbidden: desktop agent is paired exclusively to a different ARC user.',
      };
    }
    return { ok: true };
  }

  private headers(): Record<string, string> {
    const check = this.checkOwnership();
    if (!check.ok) {
      throw new Error(check.error);
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.pairingToken) {
      headers.Authorization = `Bearer ${this.pairingToken}`;
    }
    if (this.ownerUserId) {
      headers['X-ARC-User-Id'] = this.ownerUserId;
    }
    if (this.deviceId) {
      headers['X-ARC-Device-Id'] = this.deviceId;
    }
    return headers;
  }

  async localSearch(plan:import('@/core/universal').SearchPlan, signal:AbortSignal):Promise<import('@/core/universal').Hit[]> {
    const response=await fetch(this.baseUrl+'/local-search',{method:'POST',headers:this.headers(),
      body:JSON.stringify({source:plan.sources[0],query:plan.query,project:plan.project,extension:plan.extension}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(16000)])});
    if(!response.ok) throw Error('Windows search unavailable');
    return (await response.json()).hits;
  }

  async speech(action: string, owner: string, options?: { text?:string; speed?:number; hindi?:boolean }, signal?:AbortSignal) {
    const timeout = AbortSignal.timeout(action === 'synthesize' ? 32000 : 4000);
    const res = await fetch(this.baseUrl + '/speech', {
      method: 'POST', headers: this.headers(), signal: signal ? AbortSignal.any([timeout,signal]) : timeout,
      body: JSON.stringify({ action, owner, text:options?.text, speed:options?.speed, hindi:options?.hindi }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Offline speech unavailable.');
    return data;
  }

  getChatStatus(): Promise<LocalAgentStatusDto> {
    const key = `${this.baseUrl}:${this.expectedFingerprint}:${this.ownerUserId || 'none'}`;
    if (cachedStatus?.key === key && cachedStatus.expires > Date.now()) return cachedStatus.value;
    const finished = stageTimer('agent status');
    const value = this.getStatus().finally(finished);
    cachedStatus = { key, expires: Date.now() + 4000, value };
    return value;
  }

  async getStatus(): Promise<LocalAgentStatusDto> {
    if (isCloudDeployment()) {
      return {
        reachable: false,
        paired: false,
        pairingConfigured: Boolean(this.pairingToken),
        connectionState: 'cloud_mode',
        baseUrl: this.baseUrl,
        freefallInstalled: false,
        freefallConnected: false,
        wakeEngine: 'disabled',
        wakeActive: false,
        microphoneEnabled: false,
        orbState: 'sleeping',
        emergencyStop: false,
        lastError: 'Cloud deployment mode: Windows Local Agent connects via outbound HTTPS sync (no loopback connection attempted).',
      };
    }
    const ownership = this.checkOwnership();
    if (!ownership.ok) {
      return {
        reachable: false,
        paired: false,
        pairingConfigured: Boolean(this.pairingToken),
        connectionState: 'wrong_owner',
        baseUrl: this.baseUrl,
        freefallInstalled: false,
        freefallConnected: false,
        wakeEngine: 'offline',
        wakeActive: false,
        microphoneEnabled: false,
        orbState: 'sleeping',
        emergencyStop: false,
        lastError: ownership.error,
      };
    }
    const startedAt = Date.now();
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(4000),
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        const bodyErr = await res.json().catch(() => null) as { error?: string } | null;
        const classified = classifyLocalAgentHttpStatus(res.status, bodyErr?.error);
        return {
          reachable: false,
          paired: false,
          pairingConfigured: Boolean(this.pairingToken),
          connectionState: classified.state,
          latencyMs,
          baseUrl: this.baseUrl,
          freefallInstalled: false,
          freefallConnected: false,
          wakeEngine: 'offline',
          wakeActive: false,
          microphoneEnabled: false,
          orbState: 'sleeping',
          emergencyStop: false,
          lastError: classified.error,
        };
      }
      const data = (await res.json()) as Partial<LocalAgentStatusDto> & {
        pairingConfigured?: boolean;
        pairingFingerprint?: string;
      };
      const paired = Boolean(
        this.expectedFingerprint &&
          data.pairingFingerprint &&
          data.pairingFingerprint === this.expectedFingerprint
      );
      const connectionState: LocalAgentConnectionState = !paired
        ? 'unpaired'
        : latencyMs >= 1500
          ? 'slow'
          : 'online';
      const pairingWarning = !paired
        ? this.pairingToken
          ? 'ARC_LOCAL_AGENT_TOKEN does not match the running local-agent process.'
          : 'ARC_LOCAL_AGENT_TOKEN is not configured; local-agent pairing is required for control commands.'
        : null;
      return {
        reachable: true,
        paired,
        pairingConfigured: Boolean(data.pairingConfigured ?? this.pairingToken),
        connectionState,
        latencyMs,
        baseUrl: this.baseUrl,
        freefallInstalled: Boolean(data.freefallInstalled),
        freefallConnected: Boolean(data.freefallConnected),
        freefallState: data.freefallState ? String(data.freefallState) : undefined,
        freefallMode: data.freefallMode,
        wakeEngine: String(data.wakeEngine || 'hotkey'),
        wakeActive: Boolean(data.wakeActive),
        wakeModelReady: Boolean(data.wakeModelReady),
        microphoneEnabled: Boolean(data.microphoneEnabled),
        orbState: String(data.orbState || 'sleeping'),
        emergencyStop: Boolean(data.emergencyStop),
        lastError: data.lastError || pairingWarning,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyLocalAgentFetchError(err);
      return {
        reachable: false,
        paired: false,
        pairingConfigured: Boolean(this.pairingToken),
        connectionState: classified.state,
        latencyMs,
        baseUrl: this.baseUrl,
        freefallInstalled: false,
        freefallConnected: false,
        wakeEngine: 'offline',
        wakeActive: false,
        microphoneEnabled: false,
        orbState: 'sleeping',
        emergencyStop: false,
        lastError: classified.error,
      };
    }
  }

  async configureWake(enabled: boolean, engine: string, phrases: string[]) {
    const response = await fetch(this.baseUrl + '/wake/configure', {
      method: 'POST', headers: this.headers(), body: JSON.stringify({ enabled, engine, phrases }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('Wake configuration rejected.');
  }

  async sendOrbState(state: string, detail?: string): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/overlay/state`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ state, detail }),
        signal: AbortSignal.timeout(1500),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async resetEmergencyStop(): Promise<void> {
    const res = await fetch(this.baseUrl + '/emergency-stop/reset', {
      method: 'POST', headers: this.headers(), body: '{}', signal: AbortSignal.timeout(5000),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || result.ok !== true || result.emergencyStop !== false) {
      throw new Error(result.error || 'Windows Local Agent did not confirm the reset.');
    }
  }

  async triggerEmergencyStop(): Promise<boolean> {
    const res = await this.triggerEmergencyStopWithDetail();
    return res.ok;
  }

  async triggerEmergencyStopWithDetail(): Promise<{ ok: boolean; stillRunning?: boolean; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/emergency-stop`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ reason: 'ARC Guard emergency stop triggered' }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        stillRunning?: boolean;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok !== false),
        stillRunning: Boolean(json.stillRunning),
        error: json.error || (!res.ok ? `Local agent returned HTTP ${res.status}.` : undefined),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach Windows Local Agent.',
      };
    }
  }

  async getDesktopHealth(): Promise<DesktopHealthSnapshot> {
    const ownership = this.checkOwnership();
    if (!ownership.ok) {
      return {
        ok: false,
        reachable: false,
        paired: false,
        emergencyStop: false,
        taskRunning: false,
        desktop: null,
        recentTasks: [],
        error: ownership.error,
      };
    }
    try {
      const res = await fetch(`${this.baseUrl}/desktop/health`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json()) as Partial<DesktopHealthSnapshot> & { error?: string };
      if (!res.ok) {
        return {
          ok: false,
          reachable: true,
          paired: false,
          emergencyStop: Boolean(json.emergencyStop),
          taskRunning: false,
          desktop: json.desktop ?? null,
          recentTasks: Array.isArray(json.recentTasks) ? json.recentTasks : [],
          error: json.error || `Local agent returned HTTP ${res.status}.`,
        };
      }
      return {
        ok: true,
        reachable: true,
        paired: true,
        emergencyStop: Boolean(json.emergencyStop),
        taskRunning: Boolean(json.taskRunning),
        recovering: Boolean(json.recovering),
        desktop: json.desktop ?? null,
        recentTasks: Array.isArray(json.recentTasks) ? json.recentTasks : [],
      };
    } catch {
      const basic = await this.getStatus();
      return {
        ok: false,
        reachable: basic.reachable,
        paired: basic.paired,
        emergencyStop: basic.emergencyStop,
        taskRunning: false,
        desktop: null,
        recentTasks: [],
        error: basic.reachable ? 'Agent reachable. Desktop probes unavailable.' : 'Windows Local Agent is unreachable.',
      };
    }
  }

  async connectDesktop(): Promise<{ ok: boolean; desktop?: DesktopRuntimeDiagnosticsDto; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/connect`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        desktop?: DesktopRuntimeDiagnosticsDto;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok),
        desktop: json.desktop,
        error: json.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed connecting Freefall desktop runtime.',
      };
    }
  }

  async disconnectDesktop(): Promise<{ ok: boolean; desktop?: DesktopRuntimeDiagnosticsDto; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/disconnect`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(6000),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        desktop?: DesktopRuntimeDiagnosticsDto;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok),
        desktop: json.desktop,
        error: json.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed disconnecting Freefall desktop runtime.',
      };
    }
  }

  async testDesktopConnection(): Promise<{
    ok: boolean;
    checks?: Array<{ name: string; ok: boolean; detail: string }>;
    status?: DesktopRuntimeDiagnosticsDto;
    error?: string;
  }> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/test`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(18000),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        checks?: Array<{ name: string; ok: boolean; detail: string }>;
        status?: DesktopRuntimeDiagnosticsDto;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok),
        checks: json.checks,
        status: json.status,
        error: json.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Desktop connection self-test failed.',
      };
    }
  }

  async describeDesktop(prompt?: string): Promise<DesktopVisionDescribeResult> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/describe`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ prompt }),
        signal: AbortSignal.timeout(175000),
      });
      const json = (await res.json()) as DesktopVisionDescribeResult;
      if (!res.ok) {
        return {
          ok: false,
          error: json.error || `Local agent desktop vision returned HTTP ${res.status}.`,
        };
      }
      return json;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach Windows Local Agent for desktop vision.',
      };
    }
  }

  async setDesktopMode(
    mode: FreefallMode,
    confirmDrive = false
  ): Promise<{ ok: boolean; mode?: FreefallMode; desktop?: DesktopRuntimeDiagnosticsDto; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/mode`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ mode, confirmDrive }),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        mode?: FreefallMode;
        desktop?: DesktopRuntimeDiagnosticsDto;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok),
        mode: json.mode,
        desktop: json.desktop,
        error: json.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed updating Freefall mode.',
      };
    }
  }

  async stopDesktopTask(
    reason?: string
  ): Promise<{ ok: boolean; stillRunning?: boolean; taskId?: string | null; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/desktop/stop`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ reason }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        stillRunning?: boolean;
        taskId?: string | null;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && json.ok),
        stillRunning: Boolean(json.stillRunning),
        taskId: json.taskId,
        error: json.error || (!res.ok ? `Local agent returned HTTP ${res.status}.` : undefined),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed stopping active desktop task.',
      };
    }
  }

  async executeFreefallCommand(params: {
    actionType: string;
    payload: Record<string, unknown>;
    approvalId: string;
  }): Promise<{ ok: boolean; output?: unknown; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/execute/freefall`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(210000),
      });
      const json = (await res.json()) as { ok?: boolean; output?: unknown; error?: string };
      if (!res.ok) {
        return {
          ok: false,
          output: json.output,
          error: json.error || `Local agent rejected execution (${res.status}).`,
        };
      }
      return { ok: Boolean(json.ok), output: json.output, error: json.error };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach Windows Local Agent.',
      };
    }
  }

  async getActivityStatus(): Promise<{
    ok: boolean;
    status?: Record<string, unknown>;
    connectionState?: LocalAgentConnectionState;
    latencyMs?: number;
    error?: string;
  }> {
    if (isCloudDeployment()) {
      return {
        ok: false,
        connectionState: 'cloud_mode',
        error: 'Cloud deployment mode: activity status is reported via outbound device heartbeats.',
      };
    }
    const ownership = this.checkOwnership();
    if (!ownership.ok) {
      return { ok: false, connectionState: 'wrong_owner', error: ownership.error };
    }
    const dedupeKey = `${this.baseUrl}|${this.expectedFingerprint || 'none'}|${this.ownerUserId || 'none'}|${this.deviceId || 'none'}`;
    const existing = inFlightActivityStatus.get(dedupeKey);
    if (existing) return existing;

    const promise = (async () => {
      const startedAt = Date.now();
      try {
        const res = await fetch(`${this.baseUrl}/activity/status`, {
          headers: this.headers(),
          signal: AbortSignal.timeout(5000),
        });
        const latencyMs = Date.now() - startedAt;
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          status?: Record<string, unknown>;
          error?: string;
        };
        if (res.ok) {
          return {
            ok: true,
            status: json.status,
            connectionState: (latencyMs >= 1500 ? 'slow' : 'online') as LocalAgentConnectionState,
            latencyMs,
          };
        }
        const classified = classifyLocalAgentHttpStatus(res.status, json.error);
        return {
          ok: false,
          connectionState: classified.state,
          latencyMs,
          error: classified.error,
        };
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        const classified = classifyLocalAgentFetchError(err);
        return {
          ok: false,
          connectionState: classified.state,
          latencyMs,
          error: classified.error,
        };
      } finally {
        inFlightActivityStatus.delete(dedupeKey);
      }
    })();

    inFlightActivityStatus.set(dedupeKey, promise);
    return promise;
  }

  async configureActivity(patch: Record<string, unknown>): Promise<{ ok: boolean; status?: Record<string, unknown>; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/activity/configure`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(4000),
      });
      const json = (await res.json()) as { ok?: boolean; status?: Record<string, unknown>; error?: string };
      return res.ok ? { ok: true, status: json.status } : { ok: false, error: json.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to configure local activity tracker.' };
    }
  }

  async getLocalActivityPreview(limit = 20): Promise<{
    ok: boolean;
    localOnly?: boolean;
    status?: Record<string, unknown>;
    aggregates?: Array<{
      appName: string;
      totalSeconds: number;
      isIdle: boolean;
      startedAt: string;
      endedAt: string;
      entryCount: number;
      projectId?: string | null;
      projectName?: string | null;
      category?: string;
      confidence?: string;
      matchReason?: string;
    }>;
    recentBlocks?: Array<{
      id: string;
      appName: string;
      category: string;
      projectId: string | null;
      projectName: string | null;
      confidence: string;
      matchReason: string;
      startedAt: string;
      endedAt: string;
      durationSeconds: number;
      isIdle: boolean;
      isLocked: boolean;
      sessionBoundary: string;
    }>;
    error?: string;
  }> {
    if (isCloudDeployment()) {
      return {
        ok: false,
        error: 'Cloud deployment mode: on-device raw activity preview is only available on localhost.',
      };
    }
    const ownership = this.checkOwnership();
    if (!ownership.ok) return { ok: false, error: ownership.error };
    try {
      const res = await fetch(`${this.baseUrl}/activity/preview?limit=${Math.min(100, Math.max(1, limit))}`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(5000),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return res.ok ? { ok: true, ...json } : { ok: false, error: String(json.error || 'Preview unavailable.') };
    } catch (err) {
      return { ok: false, error: classifyLocalAgentFetchError(err).error };
    }
  }

  async clearLocalActivity(): Promise<{ ok: boolean; error?: string }> {
    const ownership = this.checkOwnership();
    if (!ownership.ok) return { ok: false, error: ownership.error };
    try {
      const res = await fetch(`${this.baseUrl}/activity/clear`, {
        method: 'POST',
        headers: this.headers(),
        body: '{}',
        signal: AbortSignal.timeout(4000),
      });
      return { ok: res.ok };
    } catch {
      return { ok: false, error: 'Windows Local Agent unreachable.' };
    }
  }

  async syncActivity(params?: {
    sinceIso?: string;
    aggregatesOnly?: boolean;
    limit?: number;
  }): Promise<{
    ok: boolean;
    localOnly?: boolean;
    entries?: Array<{
      id: string;
      appName: string;
      sanitizedLabel: string;
      repoPathHint: string | null;
      startedAt: string;
      endedAt: string;
      durationSeconds: number;
      isIdle: boolean;
    }>;
    aggregates?: Array<{
      appName: string;
      totalSeconds: number;
      isIdle: boolean;
      startedAt?: string;
      endedAt?: string;
      entryCount?: number;
      projectId?: string | null;
      projectName?: string | null;
      category?: string;
      confidence?: 'high' | 'medium' | 'none';
      matchReason?: string;
    }>;
    connectionState?: LocalAgentConnectionState;
    latencyMs?: number;
    error?: string;
  }> {
    if (isCloudDeployment()) {
      return {
        ok: false,
        connectionState: 'cloud_mode',
        error: 'Cloud deployment mode: use outbound cloud sync request instead of loopback sync.',
      };
    }
    const ownership = this.checkOwnership();
    if (!ownership.ok) return { ok: false, connectionState: 'wrong_owner', error: ownership.error };
    const startedAt = Date.now();
    try {
      const res = await fetch(`${this.baseUrl}/activity/sync`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(params || {}),
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - startedAt;
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        localOnly?: boolean;
        entries?: Array<{
          id: string;
          appName: string;
          sanitizedLabel: string;
          repoPathHint: string | null;
          startedAt: string;
          endedAt: string;
          durationSeconds: number;
          isIdle: boolean;
        }>;
        aggregates?: Array<{
          appName: string;
          totalSeconds: number;
          isIdle: boolean;
          startedAt?: string;
          endedAt?: string;
          entryCount?: number;
          projectId?: string | null;
          projectName?: string | null;
          category?: string;
          confidence?: 'high' | 'medium' | 'none';
          matchReason?: string;
        }>;
        error?: string;
      };
      if (res.ok) {
        return {
          ok: true,
          ...json,
          connectionState: latencyMs >= 2500 ? 'slow' : 'online',
          latencyMs,
        };
      }
      const classified = classifyLocalAgentHttpStatus(res.status, json.error);
      return {
        ok: false,
        connectionState: classified.state,
        latencyMs,
        error: classified.error,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const classified = classifyLocalAgentFetchError(err);
      return {
        ok: false,
        connectionState: classified.state,
        latencyMs,
        error: classified.error,
      };
    }
  }
}
