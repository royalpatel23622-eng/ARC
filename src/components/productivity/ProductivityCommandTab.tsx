'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Download,
  Filter,
  Plus,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ActivityDiagnosticsPanel,
  describeCaptureBadge,
  resolveEffectiveAgentStatus,
  type AgentConnectionState,
  type LocalActivityPreviewPayload,
  type LocalAgentActivityStatusPayload,
} from '@/components/productivity/ActivityDiagnosticsPanel';
import { CloudDevicesPanel } from '@/components/productivity/CloudDevicesPanel';
import { ProductivitySettingsPanel } from '@/components/productivity/ProductivitySettingsPanel';
import { Badge, Button, Card, EmptyState, Input, Select, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { ProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import type { ActivityTrackingSettingsRecord, CloudAgentDeviceDto } from '@/lib/types';

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-3">
      <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
        {label}
      </div>
      <div className="mt-1 font-editorial text-2xl font-medium tabular-nums leading-none">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-[var(--arc-text-secondary)] truncate">{sub}</div>}
    </Card>
  );
}

interface ApiPayload extends ProductivityCommandSnapshot {
  timelineMeta: { total: number; limit: number; offset: number; hasMore: boolean };
  projects: Array<{ id: string; name: string; status: string }>;
  settings: ActivityTrackingSettingsRecord;
  agentMode?: 'cloud' | 'local';
  cloudDevices?: CloudAgentDeviceDto[];
  activeCloudDevice?: CloudAgentDeviceDto | null;
  localAgent: {
    ok: boolean;
    connectionState?: AgentConnectionState;
    latencyMs?: number;
    status?: LocalAgentActivityStatusPayload;
    error?: string;
  };
  localActivityPreview?: LocalActivityPreviewPayload | null;
}

const ANALYST_CHIPS = [
  'What did I accomplish today?',
  'Where did I spend most of my time?',
  'Which project have I been neglecting?',
  'Am I switching projects too much?',
  'Compare planned vs actual productivity',
  'Which tasks took longer than estimated?',
  'How can I improve tomorrow’s schedule?',
];

export function ProductivityCommandTab({ rangePreset }: { rangePreset: '7d' | '30d' | '90d' | 'custom' }) {
  const { showToast } = useToast();
  const effectiveRange = rangePreset === 'custom' ? '7d' : rangePreset;
  const [data, setData] = useState<ApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [subView, setSubView] = useState<'dashboard' | 'timeline' | 'analyst' | 'privacy'>('dashboard');
  const loadAbortRef = useRef<AbortController | null>(null);
  const syncInFlightRef = useRef(false);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);

  const [projectFilter, setProjectFilter] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  // Quick manual session log
  const [logOpen, setLogOpen] = useState(false);
  const [logApp, setLogApp] = useState('VS Code');
  const [logLabel, setLogLabel] = useState('');
  const [logProjectId, setLogProjectId] = useState('');
  const [logMinutes, setLogMinutes] = useState(45);

  // Analyst
  const [question, setQuestion] = useState('');
  const [analystAnswer, setAnalystAnswer] = useState<{
    answer: string;
    citations: string[];
    mode: string;
    privacyNote?: string;
  } | null>(null);
  const [asking, setAsking] = useState(false);

  const loadData = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const qs = new URLSearchParams({ range: effectiveRange });
    if (projectFilter) qs.set('projectId', projectFilter);
    if (appFilter.trim()) qs.set('app', appFilter.trim());
    if (typeFilter) qs.set('type', typeFilter);
    try {
      const res = await fetch(`/api/productivity?${qs.toString()}`, { signal: controller.signal });
      if (res.ok) {
        const json = (await res.json()) as ApiPayload;
        setData(json);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
        setLoading(false);
      }
    }
  }, [appFilter, effectiveRange, projectFilter, typeFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadData(), 0);
    return () => {
      window.clearTimeout(t);
      loadAbortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('arc-productivity-sync');
    syncChannelRef.current = ch;
    ch.onmessage = (ev) => {
      if (ev.data === 'synced') {
        void loadData();
      }
    };
    return () => {
      syncChannelRef.current = null;
      ch.close();
    };
  }, [loadData]);

  const handleLogManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const end = new Date();
    const start = new Date(end.getTime() - Math.max(5, logMinutes) * 60_000);
    const res = await fetch('/api/productivity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'log_manual',
        app_name: logApp.trim() || 'Manual Entry',
        label: logLabel.trim() || `${logMinutes}m work session`,
        project_id: logProjectId || null,
        started_at: start.toISOString(),
        ended_at: end.toISOString(),
      }),
    });
    if (res.ok) {
      showToast({ title: `Logged ${logMinutes}m session`, tone: 'green', durationMs: 2000 });
      setLogLabel('');
      setLogOpen(false);
      await loadData();
    } else {
      showToast({ title: 'Could not log session', tone: 'red' });
    }
  };

  const handleCorrectProject = async (eventId: string, projectId: string) => {
    const res = await fetch('/api/productivity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'correct_project',
        event_id: eventId,
        project_id: projectId || null,
      }),
    });
    if (res.ok) {
      showToast({ title: 'Project association updated', tone: 'green', durationMs: 1800 });
      await loadData();
    }
  };

  const handleSyncAgent = async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setSyncing(true);
    try {
      const res = await fetch('/api/productivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_from_agent' }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        mode?: 'cloud' | 'local';
        status?: string;
        acceptedCount?: number;
        dedupedCount?: number;
        rejectedCount?: number;
        localOnly?: boolean;
        message?: string;
        error?: string;
      };
      if (res.ok) {
        if (json.mode === 'cloud' && json.status === 'sync_pending') {
          showToast({
            dedupeKey: 'cloud-sync-requested',
            title: 'Cloud sync requested (Pending)',
            description:
              json.message ||
              'Your paired Windows Local Agent will upload approved aggregates on its next outbound heartbeat.',
            tone: 'accent',
            durationMs: 4000,
          });
        } else if (json.localOnly) {
          showToast({
            dedupeKey: 'local-agent-sync-local-only',
            title: 'Local-Only Mode Active — Not Uploaded',
            description:
              json.message ||
              'Your activity is being stored on this device. Inspect it in Activity Tracker Diagnostics or turn off Local-Only mode to sync aggregates.',
            tone: 'amber',
            durationMs: 4000,
          });
        } else {
          showToast({
            dedupeKey: 'local-agent-sync-ok',
            title: `Synced ${json.acceptedCount ?? 0} session(s) from local agent`,
            description: json.dedupedCount
              ? `${json.dedupedCount} duplicate(s) skipped.`
              : json.rejectedCount
                ? `${json.rejectedCount} filtered by privacy rules.`
                : undefined,
            tone: 'green',
            durationMs: 2500,
          });
          syncChannelRef.current?.postMessage('synced');
        }
        await loadData();
      } else {
        showToast({
          dedupeKey: 'local-agent-sync-error',
          title: 'Local agent sync unavailable',
          description: json.error || 'Ensure the desktop agent is running and tracking is enabled.',
          tone: 'amber',
        });
      }
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      showToast({
        dedupeKey: 'local-agent-sync-error',
        title: isTimeout ? 'Local agent sync timed out' : 'Local agent sync unavailable',
        description: isTimeout
          ? 'The local agent took too long to reply. Try again in a moment.'
          : 'Could not reach ARC server for local agent sync.',
        tone: 'amber',
      });
    } finally {
      syncInFlightRef.current = false;
      setSyncing(false);
    }
  };

  const handleDeleteEvent = async (eventId: string) => {
    const res = await fetch('/api/productivity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_event', event_id: eventId }),
    });
    if (res.ok) {
      showToast({ title: 'Activity entry removed', tone: 'neutral', durationMs: 1800 });
      await loadData();
    }
  };

  const handleAsk = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setQuestion(trimmed);
    setAsking(true);
    try {
      const res = await fetch('/api/productivity/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, range: effectiveRange }),
      });
      if (res.ok) {
        const json = await res.json();
        setAnalystAnswer(json);
      }
    } finally {
      setAsking(false);
    }
  };

  if (loading && !data) {
    return (
      <Card className="p-6 text-xs text-[var(--arc-text-muted)]">
        Loading Productivity Command Center…
      </Card>
    );
  }
  if (!data) {
    return (
      <Card className="p-6 text-xs text-[var(--arc-text-muted)]">
        Unable to load productivity snapshot right now.
      </Card>
    );
  }

  const k = data.kpis;
  const isMeasured = k.dataOrigin === 'measured_and_logged';

  return (
    <div className="space-y-4">
      {/* Sub-navigation & status strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] p-1">
          {(
            [
              { id: 'dashboard', label: 'Command Center' },
              { id: 'timeline', label: `Timeline (${data.timelineMeta.total})` },
              { id: 'analyst', label: 'AI Analyst' },
              { id: 'privacy', label: 'Privacy & Settings' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubView(item.id)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer',
                subView === item.id
                  ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                  : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={isMeasured ? 'green' : 'neutral'}>
            {isMeasured ? 'Measured + Logged' : 'Logged Sessions Only'}
          </Badge>
          {(() => {
            const { effectiveOnline, effectiveStatus } = resolveEffectiveAgentStatus({
              agentOnline: data.localAgent.ok,
              connectionState: data.localAgent.connectionState,
              cloudDevice: data.activeCloudDevice,
              status: data.localAgent.status,
            });
            const cap = describeCaptureBadge({
              agentOnline: effectiveOnline,
              trackingEnabled: data.settings.tracking_enabled,
              paused: data.settings.paused,
              status: effectiveStatus,
            });
            return (
              <Badge tone={cap.tone}>
                <Shield className="h-3 w-3 mr-1 inline" />
                Capture: {cap.label}
              </Badge>
            );
          })()}
          <a
            href={`/api/productivity/report?period=${effectiveRange === '90d' ? 'monthly' : effectiveRange === '30d' ? 'monthly' : 'weekly'}&format=csv`}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-3 text-xs font-semibold hover:border-[var(--arc-accent)]"
          >
            <Download className="h-3.5 w-3.5" /> CSV Report
          </a>
          <Button size="sm" variant="secondary" disabled={syncing} onClick={() => void handleSyncAgent()}>
            <Activity className={cn('h-3.5 w-3.5', syncing && 'animate-pulse')} />{' '}
            {syncing
              ? data.agentMode === 'cloud'
                ? 'Requesting…'
                : 'Syncing…'
              : data.agentMode === 'cloud'
                ? data.activeCloudDevice?.freshness_state === 'sync_pending'
                  ? 'Sync Pending…'
                  : 'Request Cloud Sync'
                : 'Sync Local Agent'}
          </Button>
          <Button size="sm" onClick={() => setLogOpen((v) => !v)}>
            <Plus className="h-3.5 w-3.5" /> Log Work
          </Button>
        </div>
      </div>

      {/* Quick Manual Session Logger */}
      {logOpen && (
        <Card>
          <form onSubmit={handleLogManual} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <Input value={logApp} onChange={(e) => setLogApp(e.target.value)} placeholder="App / activity" className="sm:col-span-3" />
            <Input value={logLabel} onChange={(e) => setLogLabel(e.target.value)} placeholder="What did you work on?" className="sm:col-span-4" />
            <Select value={logProjectId} onChange={(e) => setLogProjectId(e.target.value)} className="sm:col-span-2">
              <option value="">No project</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            <Input
              type="number"
              min={5}
              max={600}
              value={logMinutes}
              onChange={(e) => setLogMinutes(Number(e.target.value) || 45)}
              className="sm:col-span-1"
            />
            <Button type="submit" size="sm" className="sm:col-span-2">Save Session</Button>
          </form>
        </Card>
      )}

      {subView === 'privacy' && (
        <ProductivitySettingsPanel
          settings={data.settings}
          projects={data.projects}
          localAgentOnline={data.localAgent.ok}
          localAgentError={data.localAgent.error}
          localAgentConnectionState={data.localAgent.connectionState}
          localAgentLatencyMs={data.localAgent.latencyMs}
          cloudDevice={data.activeCloudDevice}
          localAgentStatus={data.localAgent.status}
          localActivityPreview={data.localActivityPreview}
          onRefresh={() => void loadData()}
          onUpdated={() => void loadData()}
          onCleared={() => void loadData()}
        />
      )}

      {subView === 'analyst' && (
        <Card className="space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h3 className="text-sm font-bold">Grounded AI Productivity Analyst</h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ANALYST_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void handleAsk(chip)}
                className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-3 py-1 text-[11px] font-medium hover:border-[var(--arc-accent)] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAsk(question);
            }}
            className="flex gap-2"
          >
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about your time allocation, focus quality, neglected projects…"
              className="flex-1"
            />
            <Button type="submit" disabled={asking}>
              {asking ? 'Analyzing…' : 'Ask'}
            </Button>
          </form>
          {analystAnswer && (
            <div className="rounded-2xl border border-[var(--arc-accent)]/30 bg-[var(--arc-accent-soft)]/35 p-4 space-y-2">
              <p className="text-sm leading-relaxed text-[var(--arc-text)]">{analystAnswer.answer}</p>
              {analystAnswer.privacyNote && (
                <p className="text-[11px] text-[var(--arc-text-secondary)]">{analystAnswer.privacyNote}</p>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {analystAnswer.citations.map((c, idx) => (
                  <Badge key={idx} tone="neutral">{c}</Badge>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {subView === 'timeline' && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
            <Select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="w-44">
              <option value="">All projects</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            <Input
              value={appFilter}
              onChange={(e) => setAppFilter(e.target.value)}
              placeholder="Filter app…"
              className="w-36"
            />
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="w-44">
              <option value="">All sources/types</option>
              <option value="local_agent">Local Agent (Measured)</option>
              <option value="focus_session">Project Focus Session</option>
              <option value="study_session">Study Session</option>
              <option value="manual">Manual Log</option>
              <option value="task_completion">Completed Tasks</option>
              <option value="calendar_event">Calendar (Scheduled)</option>
              <option value="idle">Idle / Break</option>
            </Select>
          </div>

          {data.timeline.length === 0 ? (
            <EmptyState
              icon={<Clock className="h-5 w-5" />}
              title="No activity in this range"
              description="Start a Focus session, log work manually, or opt in to local Windows activity tracking in Privacy & Settings."
            />
          ) : (
            <ul className="space-y-1.5">
              {data.timeline.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/50 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold truncate">{e.title}</span>
                      <Badge tone={e.isCalendarScheduled ? 'neutral' : e.isCompletedOutcome ? 'green' : e.isIdle ? 'amber' : 'accent'}>
                        {e.source.replace(/_/g, ' ')}
                      </Badge>
                      {e.confidence !== 'none' && (
                        <Badge tone={e.confidence === 'high' ? 'green' : 'amber'}>{e.confidence}</Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                      {e.dateKey} · {e.appName} · {e.subtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {e.durationSeconds > 0 && (
                      <span className="arc-mono font-bold">
                        {Math.max(1, Math.round(e.durationSeconds / 60))}m
                      </span>
                    )}
                    {e.id.startsWith('act-') && (
                      <>
                        <Select
                          value={e.projectId || ''}
                          onChange={(ev) => void handleCorrectProject(e.id, ev.target.value)}
                          className="w-32 min-h-[28px] text-[11px]"
                          aria-label="Correct project association"
                        >
                          <option value="">Unassigned</option>
                          {data.projects.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </Select>
                        <button
                          type="button"
                          onClick={() => void handleDeleteEvent(e.id)}
                          aria-label="Delete activity entry"
                          className="text-[var(--arc-text-muted)] hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {subView === 'dashboard' && (
        <div className="space-y-4">
          <ActivityDiagnosticsPanel
            agentOnline={data.localAgent.ok}
            agentError={data.localAgent.error}
            connectionState={data.localAgent.connectionState}
            latencyMs={data.localAgent.latencyMs}
            cloudDevice={data.activeCloudDevice}
            status={data.localAgent.status}
            localOnly={data.settings.local_only}
            trackingEnabled={data.settings.tracking_enabled}
            paused={data.settings.paused}
            lastSyncedAt={data.settings.last_synced_at}
            syncRetrying={syncing}
            preview={data.localActivityPreview}
            onRefresh={() => void loadData()}
          />

          <CloudDevicesPanel
            devices={data.cloudDevices || []}
            agentMode={data.agentMode || 'local'}
            onChanged={() => void loadData()}
          />

          {/* KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <StatCard
              label="Active Work"
              value={`${k.activeMinutes}m`}
              sub={k.overlapRemovedMinutes > 0 ? `${k.overlapRemovedMinutes}m overlap deduped` : 'Deduplicated'}
            />
            <StatCard label="Focused Work" value={`${k.focusedMinutes}m`} sub="Focus & study sessions" />
            <StatCard label="Idle / Break" value={`${k.idleMinutes}m`} sub="Excluded from active" />
            <StatCard label="Calendar Sched." value={`${k.calendarScheduledMinutes}m`} sub="Not confirmed work" />
            <StatCard
              label="Context Switches"
              value={String(k.contextSwitches.totalSwitches)}
              sub={`${k.contextSwitches.switchesPerActiveHour}/active hr`}
            />
            <StatCard
              label="Goal Alignment"
              value={k.goalAlignmentPercent !== null ? `${k.goalAlignmentPercent}%` : '—'}
              sub={`${k.completedTasksCount} task(s) done`}
            />
          </div>

          {data.workloadWarnings.length > 0 && (
            <Card className="border-amber-500/40 bg-amber-500/5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" /> Workload &amp; Focus Advisories
              </div>
              <ul className="space-y-0.5 text-xs text-[var(--arc-text-secondary)]">
                {data.workloadWarnings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            </Card>
          )}

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)] inline-flex items-center gap-1.5">
                  <BarChart3 className="h-3.5 w-3.5" /> Daily Active vs Focused vs Calendar
                </h3>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.dailySeries}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="activeMinutes" name="Active (m)" fill="#FF6D1F" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="focusedMinutes" name="Focused (m)" fill="#52AD76" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="calendarMinutes" name="Scheduled (m)" fill="#ADA38D" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)] inline-flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5" /> Project-Wise Time Allocation
              </h3>
              {data.projectAllocation.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)] py-12 text-center">
                  No project time recorded in this range yet.
                </p>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.projectAllocation.slice(0, 6)} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="projectName" type="category" width={110} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="minutes" name="Active (m)" fill="#FF6D1F" radius={[0, 4, 4, 0]} />
                      <Bar dataKey="plannedMinutes" name="Planned (m)" fill="#ADA38D" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          {/* 30-day activity heatmap */}
          <Card className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
              30-Day Activity Heatmap (Deduplicated Active Minutes)
            </h3>
            <div className="grid grid-cols-10 sm:grid-cols-15 lg:grid-cols-30 gap-1">
              {data.heatmap30.map((cell) => (
                <div
                  key={cell.date}
                  title={`${cell.date}: ${cell.minutes}m`}
                  className={cn(
                    'h-5 rounded-[4px] border border-[var(--arc-border)]/50 transition-colors',
                    cell.level === 0 && 'bg-[var(--arc-bg)]',
                    cell.level === 1 && 'bg-[#FF6D1F]/20',
                    cell.level === 2 && 'bg-[#FF6D1F]/45',
                    cell.level === 3 && 'bg-[#FF6D1F]/70',
                    cell.level === 4 && 'bg-[#FF6D1F]'
                  )}
                />
              ))}
            </div>
          </Card>

          {/* Bottom 3 advisory cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Advisory Time Blocks
              </h4>
              {data.scheduleRecommendations.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">No urgent blocks suggested.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {data.scheduleRecommendations.map((r) => (
                    <li key={r.id} className="rounded-lg bg-[var(--arc-bg)]/70 p-2.5">
                      <div className="font-semibold">{r.title}</div>
                      <div className="arc-mono text-[10.5px] text-[var(--arc-accent-text)]">
                        {r.date} · {r.durationMinutes}m (advisory only)
                      </div>
                      <div className="text-[11px] text-[var(--arc-text-muted)]">{r.rationale}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                App &amp; Source Usage
              </h4>
              {data.appUsage.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">No app usage recorded yet.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {data.appUsage.slice(0, 6).map((a) => (
                    <li key={a.appName} className="flex items-center justify-between gap-2">
                      <span className="truncate">{a.appName}</span>
                      <span className="arc-mono font-bold shrink-0">{a.minutes}m ({a.sharePercent}%)</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Neglected Projects &amp; Overruns
              </h4>
              {data.neglectedProjects.length === 0 && data.tasksOverEstimate.length === 0 ? (
                <p className="text-xs text-[var(--arc-text-muted)]">All active projects and estimates look healthy.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {data.neglectedProjects.slice(0, 3).map((p) => (
                    <li key={p.projectId} className="text-amber-700 dark:text-amber-300">
                      • <strong>{p.projectName}:</strong> {p.reason}
                    </li>
                  ))}
                  {data.tasksOverEstimate.slice(0, 3).map((t) => (
                    <li key={t.taskId} className="text-[var(--arc-text-secondary)]">
                      • <strong>{t.title}:</strong> +{t.overrunMinutes}m over estimate
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
