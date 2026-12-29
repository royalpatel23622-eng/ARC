'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileBarChart2,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Link2,
  Plus,
  RefreshCw,
  Server,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Input, Select, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { GitHubRepoSnapshot } from '@/lib/integrations/github-connector';
import type { InfraSnapshot } from '@/lib/integrations/infra-connector';
import type { LeadSenseExtendedSnapshot } from '@/lib/integrations/leadsense-extended';
import type {
  MaskedProjectIntegration,
  ProjectIntegrationEventRecord,
  ProjectIntegrationProvider,
} from '@/lib/integrations/project-integration-store';
import type { WeeklyProjectReport } from '@/lib/domain/project-events';

interface IntegrationsApiResponse {
  integrations: MaskedProjectIntegration[];
  events: ProjectIntegrationEventRecord[];
  liveSignals: {
    failedBuildsCount: number;
    openIssuesCount: number;
    failedDeploymentsCount: number;
    staleIntegrations: string[];
  };
}

function statusTone(status: string, stale?: boolean): 'green' | 'amber' | 'red' | 'neutral' {
  if (stale) return 'amber';
  if (status === 'connected') return 'green';
  if (status === 'degraded') return 'amber';
  if (status === 'unavailable') return 'red';
  return 'neutral';
}

export function ProjectLiveIntegrationsPanel({
  projectId,
  mode = 'all',
  onTaskCreated,
}: {
  projectId: string;
  mode?: 'engineering' | 'all';
  onTaskCreated?: () => Promise<void> | void;
}) {
  const { showToast } = useToast();
  const [data, setData] = useState<IntegrationsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add integration form (tokens cleared immediately after submit — never echoed back)
  const [showForm, setShowForm] = useState(false);
  const [provider, setProvider] = useState<ProjectIntegrationProvider>('github_repo');
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState('');
  const [token, setToken] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [refreshMins, setRefreshMins] = useState('30');
  const [submitting, setSubmitting] = useState(false);

  // Weekly Report state
  const [report, setReport] = useState<WeeklyProjectReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const loadIntegrations = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      setData((await res.json()) as IntegrationsApiResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load integrations.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadIntegrations(), 0);
    return () => window.clearTimeout(t);
  }, [loadIntegrations]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'connect',
          provider,
          label: label.trim() || target.trim(),
          target: target.trim(),
          token: token.trim() || undefined,
          webhookSecret: webhookSecret.trim() || undefined,
          refreshIntervalMinutes: Number(refreshMins) || 30,
        }),
      });
      const j = (await res.json().catch(() => null)) as { error?: string; newEventsCount?: number } | null;
      if (!res.ok) {
        showToast({ title: j?.error || 'Could not connect integration', tone: 'red' });
        return;
      }
      setToken('');
      setWebhookSecret('');
      setLabel('');
      setTarget('');
      setShowForm(false);
      showToast({
        title: 'Integration connected',
        description: j?.newEventsCount ? `${j.newEventsCount} new event(s) detected.` : 'Initial sync complete.',
        tone: 'green',
      });
      await loadIntegrations();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSync = async (configId?: string, force = false) => {
    setSyncing(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', configId, force }),
      });
      const j = (await res.json().catch(() => null)) as { error?: string; newEventsCount?: number } | null;
      if (!res.ok) {
        showToast({ title: j?.error || 'Sync failed', tone: 'red' });
        return;
      }
      showToast({
        title: 'Sync complete',
        description: j?.newEventsCount ? `${j.newEventsCount} new event suggestion(s).` : 'Snapshots up to date.',
        tone: 'green',
      });
      await loadIntegrations();
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async (configId: string) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'disconnect', configId }),
    });
    if (res.ok) {
      showToast({ title: 'Integration disconnected', tone: 'neutral' });
      await loadIntegrations();
    }
  };

  const handleCreateTaskFromEvent = async (ev: ProjectIntegrationEventRecord) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create_suggested_task', eventId: ev.id }),
    });
    const j = (await res.json().catch(() => null)) as { duplicate?: boolean; error?: string } | null;
    if (!res.ok) {
      showToast({ title: j?.error || 'Failed to create task', tone: 'red' });
      return;
    }
    showToast({
      title: j?.duplicate ? 'Task already exists' : 'Task created from event',
      tone: j?.duplicate ? 'neutral' : 'green',
    });
    await loadIntegrations();
    if (onTaskCreated) await onTaskCreated();
  };

  const handleDismissEvent = async (eventId: string) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/integrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'dismiss_event', eventId }),
    });
    if (res.ok) await loadIntegrations();
  };

  const loadWeeklyReport = async () => {
    setReportLoading(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, { cache: 'no-store' });
      if (res.ok) {
        const j = (await res.json()) as { report: WeeklyProjectReport };
        setReport(j.report);
      }
    } finally {
      setReportLoading(false);
    }
  };

  if (loading) {
    return (
      <Card className="animate-pulse space-y-2">
        <div className="h-4 w-40 rounded bg-[var(--arc-surface-muted)]" />
        <div className="h-20 rounded-xl bg-[var(--arc-surface-muted)]" />
      </Card>
    );
  }

  const allConfigs = data?.integrations || [];
  const shownConfigs = mode === 'engineering'
    ? allConfigs.filter((c) => c.provider === 'github_repo')
    : allConfigs;
  const events = data?.events || [];

  return (
    <div className="space-y-4">
      {/* Controls bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold inline-flex items-center gap-1.5">
            {mode === 'engineering' ? <GitBranch className="h-4 w-4 text-[var(--arc-accent-text)]" /> : <Link2 className="h-4 w-4 text-[var(--arc-accent-text)]" />}
            {mode === 'engineering' ? 'Connected GitHub Repositories' : 'Live Project Integrations'}
          </h3>
          {data?.liveSignals.failedBuildsCount ? (
            <Badge tone="red">{data.liveSignals.failedBuildsCount} failing build(s)</Badge>
          ) : null}
          {data?.liveSignals.staleIntegrations.length ? (
            <Badge tone="amber">{data.liveSignals.staleIntegrations.length} stale</Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={reportLoading} onClick={() => void loadWeeklyReport()}>
            <FileBarChart2 className="h-3.5 w-3.5" /> {reportLoading ? 'Building…' : 'Weekly Report'}
          </Button>
          {shownConfigs.length > 0 && (
            <Button size="sm" variant="secondary" disabled={syncing} onClick={() => void handleSync(undefined, true)}>
              <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} /> Sync All
            </Button>
          )}
          <Button size="sm" onClick={() => setShowForm((v) => !v)}>
            <Plus className="h-3.5 w-3.5" /> Connect
          </Button>
        </div>
      </div>

      {error && (
        <Card className="border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertOctagon className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </Card>
      )}

      {/* Connect Integration Form (zero-cost read-only tokens, encrypted server-side) */}
      {showForm && (
        <Card className="space-y-3 border-[var(--arc-accent)]/40">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
              Connect Read-Only Integration
            </h4>
            <button type="button" onClick={() => setShowForm(false)} className="text-[var(--arc-text-muted)] cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={(e) => void handleConnect(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Select
              value={provider}
              onChange={(e) => setProvider(e.target.value as ProjectIntegrationProvider)}
            >
              <option value="github_repo">GitHub Repository (owner/repo)</option>
              <option value="vercel">Vercel Project (projectId)</option>
              <option value="render">Render Service (serviceId)</option>
              <option value="supabase">Supabase Project URL (health)</option>
              <option value="leadsense">LeadSense API URL</option>
            </Select>
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Display label (optional)"
            />
            <Input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder={
                provider === 'github_repo'
                  ? 'owner/repo'
                  : provider === 'vercel'
                    ? 'prj_...'
                    : provider === 'render'
                      ? 'srv-...'
                      : 'https://...'
              }
              required
            />
            <Input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Read-only token (encrypted server-side, optional)"
            />
            {provider === 'github_repo' && (
              <Input
                type="password"
                autoComplete="off"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="GitHub webhook secret (optional)"
              />
            )}
            <Input
              type="number"
              min={5}
              max={1440}
              value={refreshMins}
              onChange={(e) => setRefreshMins(e.target.value)}
              placeholder="Refresh interval (min)"
            />
            <div className="sm:col-span-2 flex items-center justify-between gap-2 pt-1">
              <span className="text-[10.5px] text-[var(--arc-text-muted)]">
                Tokens are AES-256-GCM encrypted server-side and never returned to the browser.
              </span>
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? 'Connecting…' : 'Save & Sync'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Weekly Report Drawer Card */}
      {report && (
        <Card className="space-y-3 border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)]/30">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold">Weekly Report ({report.periodStart} → {report.periodEnd})</h4>
              <p className="text-[11px] text-[var(--arc-text-muted)]">Evidence-backed from stored ARC records and cached snapshots.</p>
            </div>
            <button type="button" onClick={() => setReport(null)} className="text-[var(--arc-text-muted)] cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs arc-mono">
            <MiniStat label="Tasks done" value={String(report.tasksCompleted)} />
            <MiniStat label="Logged time" value={`${report.recordedMinutes}m`} />
            <MiniStat label="Commits (7d)" value={report.commitsLast7Days !== null ? String(report.commitsLast7Days) : '—'} />
            <MiniStat label="Failed builds" value={report.failedBuilds !== null ? String(report.failedBuilds) : '—'} />
          </div>
          <ul className="space-y-1 text-xs">
            {report.highlights.map((h, i) => <li key={i} className="text-[var(--arc-text-secondary)]">• {h}</li>)}
            {report.risks.map((r, i) => <li key={`r-${i}`} className="text-amber-700 dark:text-amber-300">! {r}</li>)}
          </ul>
        </Card>
      )}

      {/* Event-driven suggested actions (duplicate-safe) */}
      {events.length > 0 && (
        <Card className="space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
            Event-Driven Action Suggestions ({events.length})
          </h4>
          <ul className="space-y-2">
            {events.slice(0, 8).map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    {ev.kind === 'failed_build' || ev.kind === 'failed_deployment' ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-red-500 shrink-0" />
                    ) : ev.kind === 'new_release' ? (
                      <Tag className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <GitPullRequest className="h-3.5 w-3.5 text-[var(--arc-accent-text)] shrink-0" />
                    )}
                    <span className="truncate">{ev.title}</span>
                  </div>
                  <div className="text-[11px] text-[var(--arc-text-muted)] truncate">{ev.detail}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {ev.sourceUrl && (
                    <a href={ev.sourceUrl} target="_blank" rel="noreferrer" className="text-[var(--arc-accent-text)] p-1">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  {ev.suggestedTaskTitle && !ev.linkedTaskId && (
                    <Button size="sm" variant="secondary" onClick={() => void handleCreateTaskFromEvent(ev)}>
                      + Task
                    </Button>
                  )}
                  {ev.linkedTaskId && <Badge tone="green">Task linked</Badge>}
                  <button
                    type="button"
                    aria-label="Dismiss event"
                    onClick={() => void handleDismissEvent(ev.id)}
                    className="text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] p-1 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Connected cards */}
      {shownConfigs.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Server className="h-5 w-5" />}
            title={mode === 'engineering' ? 'No GitHub repositories connected' : 'No live integrations connected'}
            description="Click Connect to attach read-only GitHub repositories, Vercel, Render, Supabase, or LeadSense. Zero paid APIs required."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {shownConfigs.map((cfg) => (
            <IntegrationDetailCard
              key={cfg.id}
              cfg={cfg}
              syncing={syncing}
              onSync={() => void handleSync(cfg.id, true)}
              onDisconnect={() => void handleDisconnect(cfg.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function IntegrationDetailCard({
  cfg,
  syncing,
  onSync,
  onDisconnect,
}: {
  cfg: MaskedProjectIntegration;
  syncing: boolean;
  onSync: () => void;
  onDisconnect: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const gh = cfg.provider === 'github_repo' ? (cfg.cachedSnapshot as unknown as GitHubRepoSnapshot | null) : null;
  const infra = cfg.provider === 'vercel' || cfg.provider === 'render' || cfg.provider === 'supabase'
    ? (cfg.cachedSnapshot as unknown as InfraSnapshot | null)
    : null;
  const ls = cfg.provider === 'leadsense' ? (cfg.cachedSnapshot as unknown as LeadSenseExtendedSnapshot | null) : null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold truncate">{cfg.label}</span>
            <Badge tone="neutral">{cfg.provider.replace(/_/g, ' ')}</Badge>
            <Badge withStatusIcon tone={statusTone(cfg.lastStatus, cfg.stale)}>
              {cfg.stale ? 'stale' : cfg.lastStatus}
            </Badge>
            {cfg.hasToken && <Badge tone="neutral">token encrypted</Badge>}
          </div>
          <div className="arc-mono text-[10.5px] text-[var(--arc-text-muted)]">
            {cfg.target}
            {cfg.lastSyncedAt ? ` · synced ${new Date(cfg.lastSyncedAt).toLocaleString()}` : ' · never synced'}
            {cfg.rateLimitRemaining !== null ? ` · quota ${cfg.rateLimitRemaining} left` : ''}
          </div>
          {cfg.lastError && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">{cfg.lastError}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button size="sm" variant="secondary" disabled={syncing} onClick={onSync}>
            <RefreshCw className={cn('h-3 w-3', syncing && 'animate-spin')} />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Hide' : 'Details'}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDisconnect} aria-label={`Disconnect ${cfg.label}`}>
            <Trash2 className="h-3.5 w-3.5 text-[var(--arc-danger)]" />
          </Button>
        </div>
      </div>

      {expanded && gh && (
        <div className="space-y-3 border-t border-[var(--arc-border)] pt-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs arc-mono">
            <MiniStat label="Commits" value={String(gh.commits?.length ?? 0)} />
            <MiniStat label="Open Issues" value={gh.openIssuesCount !== null ? String(gh.openIssuesCount) : '—'} />
            <MiniStat label="Open PRs" value={gh.openPullRequestsCount !== null ? String(gh.openPullRequestsCount) : '—'} />
            <MiniStat label="Failed Builds" value={gh.failedBuildsCount !== null ? String(gh.failedBuildsCount) : '—'} />
          </div>
          {gh.commits?.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)] inline-flex items-center gap-1">
                <GitCommit className="h-3 w-3" /> Recent Commits
              </div>
              <ul className="space-y-1 text-xs">
                {gh.commits.slice(0, 5).map((c) => (
                  <li key={c.sha} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5">
                    <span className="truncate"><code className="arc-mono text-[10px] mr-1.5 opacity-70">{c.sha}</code>{c.message}</span>
                    <span className="text-[10.5px] text-[var(--arc-text-muted)] shrink-0">{c.author}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {gh.failedRuns?.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                Failed Workflow Runs
              </div>
              <ul className="space-y-1 text-xs">
                {gh.failedRuns.slice(0, 3).map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-1.5">
                    <span className="truncate font-medium">{r.name} ({r.headBranch})</span>
                    {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="text-red-600 dark:text-red-300 text-[10.5px] hover:underline shrink-0">Logs →</a>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {expanded && infra && (
        <div className="space-y-2 border-t border-[var(--arc-border)] pt-3 text-xs">
          <div className="flex items-center gap-2">
            {infra.healthOk ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <AlertTriangle className="h-4 w-4 text-amber-500" />}
            <span>{infra.statusNote}</span>
          </div>
          {infra.deployments?.length > 0 && (
            <ul className="space-y-1">
              {infra.deployments.slice(0, 5).map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5">
                  <span className="arc-mono text-[11px] truncate">{d.branchOrCommit || d.id.slice(0, 8)}</span>
                  <Badge tone={d.failed ? 'red' : 'green'}>{d.state}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {expanded && ls && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-[var(--arc-border)] pt-3 text-xs arc-mono">
          <MiniStat label="Prospects" value={ls.prospectsCount !== null ? String(ls.prospectsCount) : '—'} />
          <MiniStat label="Clients" value={ls.clientsCount !== null ? String(ls.clientsCount) : '—'} />
          <MiniStat label="Conversion" value={ls.conversionRatePercent !== null ? `${ls.conversionRatePercent}%` : '—'} />
          <MiniStat label="Activities" value={ls.activitiesCount !== null ? String(ls.activitiesCount) : '—'} />
        </div>
      )}
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[var(--arc-bg)]/70 border border-[var(--arc-border)]/70 px-2.5 py-1.5">
      <div className="text-[9.5px] uppercase tracking-wider text-[var(--arc-text-muted)]">{label}</div>
      <div className="font-bold text-sm text-[var(--arc-text)]">{value}</div>
    </div>
  );
}
