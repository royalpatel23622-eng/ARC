'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Monitor,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Square,
  Unplug,
  Wrench,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type {
  DesktopRuntimeDiagnosticsDto,
  DesktopTaskDiagnosticEntryDto,
  DesktopVisionDescribeResult,
  FreefallMode,
} from '@/integrations/freefall/types';

interface DesktopApiSnapshot {
  recovering?: boolean;
  ok: boolean;
  reachable: boolean;
  paired: boolean;
  emergencyStop: boolean;
  taskRunning: boolean;
  desktop: DesktopRuntimeDiagnosticsDto | null;
  recentTasks: DesktopTaskDiagnosticEntryDto[];
  error?: string;
  config?: {
    provider: string;
    decider: string;
    ollamaModel: string;
    defaultMode: FreefallMode;
    brainHost: string;
    brainPort: number;
    mcpEnabled: boolean;
    visionTimeoutMs: number;
    taskTimeoutMs: number;
    validationErrors: string[];
  };
}

interface ConnectionCheckItem {
  name: string;
  ok: boolean;
  detail: string;
}

export function DesktopAgentControlPanel({
  refreshTrigger = 0,
}: {
  refreshTrigger?: number;
} = {}) {
  const { showToast } = useToast();
  const [snapshot, setSnapshot] = useState<DesktopApiSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [testChecks, setTestChecks] = useState<ConnectionCheckItem[] | null>(null);
  const [visionResult, setVisionResult] = useState<DesktopVisionDescribeResult | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/desktop', { cache: 'no-store' });
      if (!res.ok) {
        setSnapshot(null);
        setPanelError(`Unable to load Desktop Agent status (${res.status}).`);
        return;
      }
      const data = (await res.json()) as DesktopApiSnapshot;
      setSnapshot(data);
      if (data.error) {
        setPanelError(data.error);
      } else {
        setPanelError(null);
      }
    } catch {
      setSnapshot(null);
      setPanelError('Failed checking Desktop Agent health endpoint.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadHealth();
    });
  }, [loadHealth, refreshTrigger]);

  useEffect(() => {
    const state = snapshot?.desktop?.state;
    const active = snapshot?.taskRunning || snapshot?.recovering || state === 'Starting' || state === 'Initializing';
    const timer = setTimeout(() => {
      void loadHealth();
    }, active ? 2500 : 15000);
    return () => clearTimeout(timer);
  }, [snapshot, loadHealth]);

  const runAction = async (
    action: 'connect' | 'disconnect' | 'test' | 'describe' | 'stop' | 'set_mode',
    extra?: { mode?: FreefallMode; confirmDrive?: boolean; prompt?: string; reason?: string }
  ) => {
    setBusyAction(action);
    setPanelError(null);
    try {
      const res = await fetch('/api/agent/desktop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      const json = (await res.json()) as Record<string, unknown>;

      if (action === 'test') {
        const checks = Array.isArray(json.checks) ? (json.checks as ConnectionCheckItem[]) : null;
        setTestChecks(checks);
        if (res.ok && json.ok) {
          showToast({ title: 'Desktop runtime self-test passed.', tone: 'green' });
        } else {
          const errMsg = typeof json.error === 'string' ? json.error : 'One or more desktop checks failed.';
          setPanelError(errMsg);
          showToast({ title: errMsg, tone: 'red' });
        }
      } else if (action === 'describe') {
        const vision = json as unknown as DesktopVisionDescribeResult;
        setVisionResult(vision);
        if (res.ok && vision.ok) {
          showToast({
            title: `Screen described via local ${vision.model || 'qwen3.5:4b'}.`,
            tone: 'green',
          });
        } else {
          const errMsg = vision.error || 'Desktop screen vision failed.';
          setPanelError(errMsg);
          showToast({ title: errMsg, tone: 'red' });
        }
      } else if (!res.ok || !json.ok) {
        const errMsg = typeof json.error === 'string' ? json.error : `Desktop action "${action}" failed.`;
        setPanelError(errMsg);
        showToast({ title: errMsg, tone: 'red' });
      } else {
        showToast({
          title:
            action === 'connect'
              ? 'Freefall MCP and Brain runtime connected.'
              : action === 'disconnect'
                ? 'Freefall MCP disconnected cleanly.'
                : action === 'stop'
                  ? 'Active desktop task stop signal sent.'
                  : `Freefall mode updated to ${String(json.mode || extra?.mode)}.`,
          tone: 'green',
        });
      }
      await loadHealth();
    } catch {
      setPanelError(`Network error running desktop action "${action}".`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleModeChange = (nextMode: FreefallMode) => {
    if (nextMode === 'drive') {
      const confirmed = window.confirm(
        'Drive mode permits Freefall GUI actuation on your desktop once ARC Guard approves a task. Keep dry-run for testing or confirm to enable Drive mode?'
      );
      if (!confirmed) return;
      void runAction('set_mode', { mode: 'drive', confirmDrive: true });
      return;
    }
    void runAction('set_mode', { mode: nextMode, confirmDrive: false });
  };

  const desktop = snapshot?.desktop;
  const cfg = snapshot?.config;
  const activeMode = desktop?.connected ? desktop.mode : undefined;
  const stateLabel = snapshot?.emergencyStop
    ? 'Interrupted'
    : loading ? 'Checking' : snapshot?.recovering ? 'Starting' : snapshot?.taskRunning ? 'Running'
    : desktop?.state || (snapshot?.reachable ? 'Degraded' : 'Unavailable');

  const stateTone =
    stateLabel === 'Ready' || stateLabel === 'Completed'
      ? 'green'
      : stateLabel === 'Running' || stateLabel === 'Starting' || stateLabel === 'Initializing'
        ? 'amber'
        : stateLabel === 'Failed' || stateLabel === 'Interrupted'
          ? 'red'
          : 'neutral';

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Monitor className="h-4 w-4 text-[#FF6D1F]" />
            Desktop Agent Control Panel (Freefall + Local Qwen Vision)
          </h2>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Manages Windows Local Agent, Freefall MCP v0.2.0, loopback Brain ({cfg?.brainHost || '127.0.0.1'}:
            {cfg?.brainPort || 8765}), and local Ollama vision ({cfg?.ollamaModel || 'qwen3.5:4b'}) without sending screenshots to cloud LLMs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={stateTone}>State: {stateLabel}</Badge>
          <Badge tone={activeMode === 'dry-run' ? 'green' : activeMode === 'drive' ? 'red' : 'amber'}>
            MCP mode: {activeMode ?? 'Unknown'}
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            disabled={loading || busyAction !== null}
            onClick={() => void loadHealth()}
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Component Readiness Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Windows Local Agent</span>
            <Badge tone={snapshot?.reachable && snapshot?.paired ? 'green' : 'amber'}>
              {snapshot?.reachable ? (snapshot.paired ? 'Paired' : 'Unpaired') : 'Offline'}
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Loopback control daemon on 127.0.0.1:47821
          </p>
        </div>

        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Freefall MCP</span>
            <Badge tone={desktop?.connected ? 'green' : desktop?.installed ? 'amber' : 'red'}>
              {desktop?.connected
                ? `Connected (${desktop.discoveredTools.length} tools)`
                : desktop?.installed
                  ? 'Installed (Idle)'
                  : 'Not Found'}
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)] truncate" title={desktop?.binaryPath || ''}>
            {desktop?.binaryPath || 'Auto-detecting bundled Freefall Python runtime'}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Freefall Brain &amp; Win Client</span>
            <Badge tone={desktop?.brainRunning ? 'green' : 'neutral'}>
              {desktop?.brainRunning ? `Port ${cfg?.brainPort || 8765} Up` : 'Brain Idle'}
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Windows GUI Client: {desktop?.windowsClientRunning ? 'Running' : 'Standby'} · Control JSON:{' '}
            {desktop?.controlFilePresent ? 'Present' : 'Absent'}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Local Ollama Vision</span>
            <Badge
              tone={
                desktop?.ollamaReachable && desktop?.ollamaModelAvailable
                  ? 'green'
                  : desktop?.ollamaReachable
                    ? 'amber'
                    : 'neutral'
              }
            >
              {desktop?.ollamaReachable
                ? desktop.ollamaModelAvailable
                  ? cfg?.ollamaModel || 'qwen3.5:4b'
                  : 'Model Missing'
                : 'Unavailable'}
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            {desktop?.ollamaSizeVram === 0
              ? `CPU inference active (timeout ${Math.round((cfg?.visionTimeoutMs || 150000) / 1000)}s)`
              : desktop?.ollamaReachable
                ? 'Private loopback inference on 127.0.0.1:11434'
                : 'Start Ollama to enable local desktop screen vision'}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Provider Separation</span>
            <Badge tone="green">Privacy Enforced</Badge>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Chat: Groq (`openai/gpt-oss-120b`) · Screen Vision: Ollama (`{cfg?.ollamaModel || 'qwen3.5:4b'}`)
          </p>
        </div>

        <div className="rounded-lg border border-[var(--arc-border)] p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Safety Mode</span>
            <Badge tone="neutral">{desktop?.decider || cfg?.decider || 'local'}</Badge>
          </div>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {(['dry-run', 'background', 'guide', 'drive'] as FreefallMode[]).map((m) => (
              <button
                key={m}
                type="button"
                disabled={!snapshot?.reachable || !snapshot?.paired || busyAction !== null}
                onClick={() => handleModeChange(m)}
                className={`rounded px-1.5 py-0.5 text-[10px] border cursor-pointer disabled:opacity-40 ${
                  activeMode === m
                    ? 'border-[#FF6D1F] bg-[#FF6D1F] text-[#FAF3E1] font-semibold'
                    : 'border-[var(--arc-border)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Capabilities Strip */}
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2.5 py-0.5 text-[var(--arc-text-muted)]">
          <ShieldCheck className="h-3 w-3 text-[#FF6D1F]" /> Read Screen (Local Qwen Only)
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2.5 py-0.5 text-[var(--arc-text-muted)]">
          <ShieldCheck className="h-3 w-3 text-[#FF6D1F]" /> Dry-Run Safe Default
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2.5 py-0.5 text-[var(--arc-text-muted)]">
          <ShieldCheck className="h-3 w-3 text-[#FF6D1F]" /> L3 Approval Before GUI Actions
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2.5 py-0.5 text-[var(--arc-text-muted)]">
          <ShieldCheck className="h-3 w-3 text-[#FF6D1F]" /> User-Input Auto-Yield Enabled
        </span>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!snapshot?.reachable || !snapshot?.paired || busyAction !== null}
          onClick={() => void runAction('connect')}
        >
          <PlugZap className="h-3.5 w-3.5 mr-1.5" />
          {busyAction === 'connect' ? 'Connecting…' : 'Connect'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!desktop?.connected || busyAction !== null}
          onClick={() => void runAction('disconnect')}
        >
          <Unplug className="h-3.5 w-3.5 mr-1.5" />
          {busyAction === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!snapshot?.reachable || !snapshot?.paired || busyAction !== null}
          onClick={() => void runAction('test')}
        >
          <Wrench className="h-3.5 w-3.5 mr-1.5" />
          {busyAction === 'test' ? 'Testing…' : 'Test Connection'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!snapshot?.reachable || !snapshot?.paired || busyAction !== null}
          onClick={() => void runAction('describe')}
        >
          <Eye className="h-3.5 w-3.5 mr-1.5" />
          {busyAction === 'describe' ? 'Analyzing Screen…' : 'Describe My Screen'}
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={!snapshot?.reachable || !snapshot?.paired || busyAction === 'stop'}
          onClick={() => void runAction('stop', { reason: 'Stopped from Desktop Agent Control Panel' })}
        >
          <Square className="h-3.5 w-3.5 mr-1.5" />
          Stop Active Task
        </Button>
      </div>

      {panelError && (
        <div className="rounded-lg border border-[#D14949]/40 bg-[#D14949]/10 px-3 py-2 text-xs text-[#D14949]">
          {panelError}
        </div>
      )}

      {testChecks && (
        <div className="rounded-lg border border-[var(--arc-border)] p-3 space-y-2 text-xs">
          <p className="font-semibold">Self-Test Results</p>
          <div className="space-y-1.5">
            {testChecks.map((check) => (
              <div key={check.name} className="flex items-start gap-2">
                {check.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#3F9E6E] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-[#D14949] shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-medium">{check.name}: </span>
                  <span className="text-[var(--arc-text-muted)]">{check.detail}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {visionResult?.ok && visionResult.description && (
        <div className="rounded-lg border border-[#FF6D1F]/40 bg-[#FF6D1F]/5 p-3 space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#FF6D1F]">Local Vision Screen Description</span>
            <span className="text-[11px] text-[var(--arc-text-muted)]">
              {visionResult.width}×{visionResult.height} · {visionResult.model} ·{' '}
              {Math.round((visionResult.durationMs || 0) / 100) / 10}s
            </span>
          </div>
          <p className="leading-relaxed whitespace-pre-wrap">{visionResult.description}</p>
        </div>
      )}

      {(snapshot?.recentTasks?.length || 0) > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold">Recent Freefall Task Diagnostics</p>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {snapshot!.recentTasks.map((entry) => (
              <div
                key={entry.correlationId}
                className="rounded-md border border-[var(--arc-border)] px-2.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] text-[var(--arc-text-muted)]">
                      {entry.diagnostics?.executionId || entry.executionId || entry.correlationId}
                    </span>
                    <Badge
                      tone={
                        entry.state === 'Completed'
                          ? 'green'
                          : entry.state === 'Failed' || entry.state === 'Interrupted'
                            ? 'red'
                            : 'amber'
                      }
                    >
                      {entry.state}
                    </Badge>
                    <Badge tone="neutral">{entry.mode}</Badge>
                    {typeof (entry.diagnostics?.actionsDispatched ?? entry.actionsDispatched) === 'number' && (
                      <Badge tone={(entry.diagnostics?.actionsDispatched ?? entry.actionsDispatched ?? 0) > 0 ? 'green' : 'amber'}>
                        {entry.diagnostics?.actionsDispatched ?? entry.actionsDispatched ?? 0} OS events
                      </Badge>
                    )}
                  </div>
                  <p className="font-medium truncate mt-0.5">{entry.commandSummary}</p>
                  {entry.diagnostics && (
                    <p className="text-[10px] text-[var(--arc-text-muted)] mt-0.5">
                      Mode: {entry.diagnostics.modeBeforeExecution} → {entry.diagnostics.requestedMode}{' '}
                      ({entry.diagnostics.modeSwitchResult?.ok ? 'switched' : 'unchanged'}) · MCP:{' '}
                      {entry.diagnostics.freefallMcpConnected ? 'Connected' : 'Disconnected'}
                      {entry.diagnostics.postActionScreenshotAt
                        ? ` · Screenshot: ${new Date(entry.diagnostics.postActionScreenshotAt).toLocaleTimeString()}`
                        : ''}
                    </p>
                  )}
                  {entry.error && <p className="text-[11px] text-[#D14949]">{entry.error}</p>}
                </div>
                {entry.durationMs !== null && (
                  <span className="text-[11px] text-[var(--arc-text-muted)] shrink-0">
                    {Math.round(entry.durationMs / 100) / 10}s
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
