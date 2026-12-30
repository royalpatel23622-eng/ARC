'use client';

import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/Primitives';
import type { CloudAgentDeviceDto } from '@/lib/types';

export interface LocalAgentActivityStatusPayload {
  trackingEnabled?: boolean;
  paused?: boolean;
  localOnly?: boolean;
  isLocked?: boolean;
  isIdle?: boolean;
  captureState?: string;
  workerMode?: string;
  workerRunning?: boolean;
  sessionId?: number | null;
  lastSampleAt?: string | null;
  lastSuccessfulSampleAt?: string | null;
  lastProbeReason?: string | null;
  lastProbeElapsedMs?: number | null;
  consecutiveProbeFailures?: number;
  emptyAppStreak?: number;
  lastError?: string | null;
  bufferedCount?: number;
  currentApp?: string | null;
  currentProjectId?: string | null;
  currentProjectName?: string | null;
  currentConfidence?: string;
  currentMatchReason?: string | null;
  currentSessionDurationSeconds?: number;
  todayActiveSeconds?: number;
  todayIdleSeconds?: number;
  pollIntervalSeconds?: number;
  idleThresholdSeconds?: number;
  projectRuleCount?: number;
}

export interface LocalActivityPreviewPayload {
  ok: boolean;
  localOnly?: boolean;
  status?: LocalAgentActivityStatusPayload;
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
}

export type AgentConnectionState =
  | 'online'
  | 'slow'
  | 'timeout'
  | 'offline'
  | 'cloud_mode'
  | 'unpaired'
  | 'wrong_owner'
  | 'wrong_device'
  | 'http_error';

export function describeConnectionBadge(params: {
  agentOnline: boolean;
  connectionState?: AgentConnectionState;
  latencyMs?: number;
  cloudDevice?: CloudAgentDeviceDto | null;
}): { label: string; tone: 'green' | 'amber' | 'red' | 'neutral'; hint: string | null } {
  const { agentOnline, connectionState, latencyMs, cloudDevice } = params;
  const latSuffix = typeof latencyMs === 'number' && latencyMs >= 0 ? ` (${latencyMs}ms)` : '';
  if (agentOnline) {
    if (connectionState === 'slow') {
      return {
        label: `Slow${latSuffix}`,
        tone: 'amber',
        hint: 'Local Agent is responding slowly (over 1.5s). It may be waking from sleep or under heavy CPU load.',
      };
    }
    return { label: `Online${latSuffix}`, tone: 'green', hint: null };
  }
  if (connectionState === 'cloud_mode') {
    if (!cloudDevice) {
      return {
        label: 'Cloud · No Device',
        tone: 'neutral',
        hint: 'No Windows device is paired for outbound cloud sync yet. Pair your PC below.',
      };
    }
    const f = cloudDevice.freshness_state;
    if (f === 'online') return { label: `Cloud · ${cloudDevice.device_name} Online`, tone: 'green', hint: null };
    if (f === 'sync_pending') return { label: `Cloud · Sync Pending`, tone: 'amber', hint: 'Waiting for your paired Windows device to upload approved aggregates on its next outbound cycle.' };
    if (f === 'paused') return { label: `Cloud · Paused`, tone: 'amber', hint: 'Capture or Emergency Stop is paused on the Windows device.' };
    if (f === 'stale') return { label: `Cloud · Stale (>2m)`, tone: 'amber', hint: 'Last heartbeat is older than 2 minutes — cached state, not confirmed live.' };
    if (f === 'offline') return { label: `Cloud · Offline (>10m)`, tone: 'red', hint: 'Paired PC has not sent a heartbeat in over 10 minutes. Check that ARC Local Agent is running on Windows.' };
    if (f === 'revoked') return { label: `Cloud · Revoked`, tone: 'red', hint: 'Device credential was revoked. Pair a new device to reconnect.' };
    return { label: 'Cloud · Disconnected', tone: 'neutral', hint: 'Waiting for first heartbeat from your paired Windows device.' };
  }
  switch (connectionState) {
    case 'timeout':
      return {
        label: `Timed Out${latSuffix}`,
        tone: 'amber',
        hint: 'The agent port responded too slowly instead of being offline. Wait a few seconds and click Refresh.',
      };
    case 'unpaired':
      return {
        label: 'Unpaired (Token)',
        tone: 'red',
        hint: 'ARC_LOCAL_AGENT_TOKEN does not match the running agent. Stop old agent processes with scripts\\stop-arc-beta.ps1 and relaunch.',
      };
    case 'wrong_owner':
      return {
        label: 'Different User',
        tone: 'red',
        hint: 'This desktop agent is paired exclusively to a different ARC user account.',
      };
    case 'wrong_device':
      return {
        label: 'Wrong Device ID',
        tone: 'red',
        hint: 'ARC_LOCAL_AGENT_DEVICE_ID does not match the paired desktop agent.',
      };
    case 'http_error':
      return {
        label: 'Agent Error',
        tone: 'amber',
        hint: 'The local agent returned an unexpected HTTP error. Check .arc-data\\logs\\local-agent.err.log.',
      };
    default:
      return {
        label: 'Offline',
        tone: 'red',
        hint: 'Start ARC cleanly via START-ARC-BETA.cmd (canonical ports 3000 & 47821).',
      };
  }
}

export function resolveEffectiveAgentStatus(params: {
  agentOnline: boolean;
  connectionState?: AgentConnectionState;
  cloudDevice?: CloudAgentDeviceDto | null;
  status?: LocalAgentActivityStatusPayload;
}): { effectiveOnline: boolean; effectiveStatus?: LocalAgentActivityStatusPayload } {
  const { agentOnline, connectionState, cloudDevice, status } = params;
  const effectiveStatus =
    !agentOnline && connectionState === 'cloud_mode' && cloudDevice
      ? { captureState: cloudDevice.capture_state, ...status }
      : status;
  const effectiveOnline =
    agentOnline || Boolean(connectionState === 'cloud_mode' && cloudDevice?.is_live);
  return { effectiveOnline, effectiveStatus };
}

export function describeCaptureBadge(params: {
  agentOnline: boolean;
  trackingEnabled: boolean;
  paused: boolean;
  status?: LocalAgentActivityStatusPayload;
}): { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' } {
  const { agentOnline, trackingEnabled, paused, status } = params;
  if (!trackingEnabled) return { label: 'Off (Default)', tone: 'neutral' };
  if (paused) return { label: 'Paused', tone: 'amber' };
  if (!agentOnline) return { label: 'Agent Offline', tone: 'red' };

  const state = status?.captureState;
  if (state === 'emergency_stop') return { label: 'Emergency Stop', tone: 'red' };
  if (state === 'probe_error') return { label: 'Probe Failing', tone: 'red' };
  if (state === 'no_window') return { label: 'No Window (Check Session)', tone: 'amber' };
  if (state === 'locked') return { label: 'Locked (Auto-Paused)', tone: 'amber' };
  if (state === 'idle') return { label: 'Idle (Auto-Paused)', tone: 'amber' };
  if (state === 'paused') return { label: 'Paused on Agent', tone: 'amber' };
  if (state === 'disabled') return { label: 'Disabled on Agent', tone: 'amber' };
  if (state === 'capturing') return { label: 'Capturing', tone: 'green' };
  return { label: 'Waiting for Sample', tone: 'amber' };
}

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTimeAgo(iso?: string | null): string {
  if (!iso) return 'Never';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Never';
  const diff = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export function ActivityDiagnosticsPanel({
  agentOnline,
  agentError,
  connectionState,
  latencyMs,
  cloudDevice,
  status,
  localOnly,
  trackingEnabled,
  paused,
  lastSyncedAt,
  syncRetrying,
  preview,
  onRefresh,
}: {
  agentOnline: boolean;
  agentError?: string | null;
  connectionState?: AgentConnectionState;
  latencyMs?: number;
  cloudDevice?: CloudAgentDeviceDto | null;
  status?: LocalAgentActivityStatusPayload;
  localOnly: boolean;
  trackingEnabled: boolean;
  paused: boolean;
  lastSyncedAt: string | null;
  syncRetrying?: boolean;
  preview?: LocalActivityPreviewPayload | null;
  onRefresh?: () => void;
}) {
  const connBadge = describeConnectionBadge({ agentOnline, connectionState, latencyMs, cloudDevice });
  const { effectiveOnline, effectiveStatus: effectiveCaptureStatus } = resolveEffectiveAgentStatus({
    agentOnline,
    connectionState,
    cloudDevice,
    status,
  });
  const badge = describeCaptureBadge({
    agentOnline: effectiveOnline,
    trackingEnabled,
    paused,
    status: effectiveCaptureStatus,
  });
  const aggregates = (preview?.aggregates || []).filter((a) => !a.isIdle);
  const recent = (preview?.recentBlocks || []).slice(0, 6);

  const actionableError =
    status?.lastError ||
    (!agentOnline && connectionState === 'cloud_mode' && connBadge.hint) ||
    (!agentOnline && (trackingEnabled || (connectionState && connectionState !== 'offline'))
      ? agentError || connBadge.hint
      : null) ||
    (connectionState === 'slow' ? connBadge.hint : null) ||
    (agentOnline && trackingEnabled && !paused && status?.trackingEnabled === false
      ? 'Tracking is enabled in ARC, but still disabled on the running Local Agent. Click Save Settings to push config.'
      : null);

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Activity className="h-4 w-4 text-[var(--arc-accent-text)]" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
            Activity Tracker Diagnostics
          </h4>
          <Badge tone={connBadge.tone}>
            Agent: {connBadge.label}
          </Badge>
          <Badge tone={badge.tone}>
            Capture: {badge.label}
          </Badge>
          {syncRetrying && (
            <Badge tone="amber">Syncing…</Badge>
          )}
          <Badge tone={localOnly ? 'neutral' : 'green'}>
            <Lock className="h-3 w-3 mr-1 inline" />
            {localOnly ? 'On-Device Only' : 'Aggregate Cloud Sync'}
          </Badge>
        </div>
        {onRefresh && (
          <Button type="button" size="sm" variant="secondary" onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        )}
      </div>

      {actionableError && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{actionableError}</span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">Current App</div>
          <div className="mt-0.5 font-semibold truncate">{status?.currentApp || '—'}</div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)]">
            {status?.currentApp ? formatDuration(status.currentSessionDurationSeconds) : (status?.lastProbeReason || 'idle')}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">Detected Project</div>
          <div className="mt-0.5 font-semibold truncate">{status?.currentProjectName || 'Unassigned'}</div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)] truncate">
            {status?.currentConfidence && status.currentConfidence !== 'none'
              ? `${status.currentConfidence} confidence`
              : `${status?.projectRuleCount ?? 0} rule(s) loaded`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">
            {connectionState === 'cloud_mode' ? 'Last Heartbeat' : 'Last Good Sample'}
          </div>
          <div className="mt-0.5 font-semibold">
            {connectionState === 'cloud_mode'
              ? formatTimeAgo(cloudDevice?.last_seen_at)
              : formatTimeAgo(status?.lastSuccessfulSampleAt || status?.lastSampleAt)}
          </div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)]">
            {connectionState === 'cloud_mode'
              ? cloudDevice
                ? `${cloudDevice.is_live ? 'Live' : cloudDevice.freshness_state} · v${cloudDevice.agent_version}`
                : 'No device paired'
              : `${status?.lastProbeElapsedMs != null ? `${status.lastProbeElapsedMs}ms` : '—'}${status?.sessionId != null ? ` · Win S${status.sessionId}` : ''}`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">Today (On-Device)</div>
          <div className="mt-0.5 font-semibold">{formatDuration(status?.todayActiveSeconds)}</div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)]">
            {formatDuration(status?.todayIdleSeconds)} idle
          </div>
        </div>

        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">Last Cloud Sync</div>
          <div className="mt-0.5 font-semibold">
            {localOnly ? 'Blocked (Local)' : formatTimeAgo(cloudDevice?.last_cloud_sync_at || lastSyncedAt)}
          </div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)]">
            {connectionState === 'cloud_mode'
              ? `${cloudDevice?.pending_sync_count ?? 0} pending upload(s)`
              : `${status?.bufferedCount ?? 0} local record(s)`}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5">
          <div className="arc-mono text-[9.5px] uppercase text-[var(--arc-text-muted)]">Win32 Worker</div>
          <div className="mt-0.5 font-semibold inline-flex items-center gap-1">
            {status?.workerRunning ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Clock className="h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
            )}
            <span>{status?.workerMode === 'persistent_ps_win32' ? 'Persistent' : 'Standby'}</span>
          </div>
          <div className="text-[10.5px] text-[var(--arc-text-muted)]">
            Poll {status?.pollIntervalSeconds ?? 15}s · Fails {status?.consecutiveProbeFailures ?? 0}
          </div>
        </div>
      </div>

      {/* On-Device Local Preview — makes local-only mode genuinely inspectable without cloud upload */}
      {(aggregates.length > 0 || recent.length > 0) && (
        <div className="space-y-2 pt-2 border-t border-[var(--arc-border)]/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
              <HardDrive className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
              On-Device Activity Preview (Sanitized · Never Uploaded in Local-Only Mode)
            </div>
            <Badge tone="neutral">{aggregates.length} app/project bucket(s)</Badge>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/50 p-2.5 space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Measured On-Device Totals
              </div>
              {aggregates.length === 0 ? (
                <p className="text-[11px] text-[var(--arc-text-muted)]">No active blocks captured yet.</p>
              ) : (
                <ul className="space-y-1">
                  {aggregates.slice(0, 6).map((a, idx) => (
                    <li key={`${a.appName}-${a.projectId || 'none'}-${idx}`} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong>{a.appName}</strong>
                        {a.projectName && (
                          <span className="ml-1.5 rounded-full bg-[var(--arc-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--arc-accent-text)]">
                            {a.projectName}
                          </span>
                        )}
                      </span>
                      <span className="arc-mono font-bold shrink-0">{formatDuration(a.totalSeconds)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/50 p-2.5 space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Recent On-Device Blocks (Titles Hidden)
              </div>
              {recent.length === 0 ? (
                <p className="text-[11px] text-[var(--arc-text-muted)]">No recent blocks recorded.</p>
              ) : (
                <ul className="space-y-1">
                  {recent.slice(0, 6).map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {b.appName}
                        <span className="text-[var(--arc-text-muted)]">
                          {' · '}{b.projectName || b.category}
                        </span>
                      </span>
                      <span className="arc-mono text-[11px] shrink-0">
                        {formatDuration(b.durationSeconds)} · {formatTimeAgo(b.endedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
