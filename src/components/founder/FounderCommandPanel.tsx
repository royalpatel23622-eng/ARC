'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Clock,
  Compass,
  FolderKanban,
  RotateCcw,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { ProjectHealthBadge } from '@/components/founder/ProjectHealthBadge';
import { Badge, Button, Card, EmptyState } from '@/components/ui/Primitives';
import { formatCurrency } from '@/lib/domain/calculations';
import type {
  PrioritizedTaskRecommendation,
  ProjectHealthReport,
  ProjectHealthStatus,
  ProjectTemplateId,
} from '@/lib/domain/project-intelligence';

export interface FounderProjectRow {
  id: string;
  name: string;
  category: string;
  status: string;
  deadline: string | null;
  template: ProjectTemplateId;
  templateLabel: string;
  health: ProjectHealthReport;
  progress: {
    percent: number;
    completedMilestones: number;
    totalMilestones: number;
    completedTasks: number;
    totalTasks: number;
  };
  productivity: {
    recordedTaskMinutes: number;
    recordedSessionMinutes: number;
    totalRecordedMinutes: number;
    openTasksCount: number;
    lastActivityAt: string | null;
  };
  finance: {
    totalIncome: number;
    totalExpense: number;
    netCashflow: number;
  };
}

export interface FounderProjectsPayload {
  projects: FounderProjectRow[];
  total: number;
  founderSummary: {
    totalActiveProjects: number;
    healthCounts: Record<ProjectHealthStatus, number>;
    attentionProjectIds: string[];
    upcomingMilestones: Array<{
      id: string;
      title: string;
      projectId: string | null;
      projectName: string | null;
      dueDate: string;
      daysRemaining: number;
      overdue: boolean;
    }>;
    overdueDeliverables: Array<{
      id: string;
      title: string;
      projectId: string | null;
      projectName: string | null;
      dueDate: string;
      priority: string;
    }>;
    pendingBlockers: Array<{
      projectId: string;
      projectName: string;
      blocker: string;
    }>;
    totalRecordedProjectMinutes: number;
    totalProjectIncome: number;
    totalProjectExpense: number;
  };
  topNextTasks: PrioritizedTaskRecommendation[];
  todayStr: string;
}

const OVERRIDE_STORAGE_KEY = 'arc_founder_next_task_override_v1';

export function FounderCommandPanel({
  compact = false,
  currency = 'INR',
}: {
  compact?: boolean;
  currency?: string;
}) {
  const [data, setData] = useState<FounderProjectsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrideTaskId, setOverrideTaskId] = useState<string | null>(null);

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(OVERRIDE_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    const timer = window.setTimeout(() => {
      if (saved) setOverrideTaskId(saved);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const loadData = useCallback(async (overrideId: string | null) => {
    setError(null);
    try {
      const qs = overrideId ? `?overrideTaskId=${encodeURIComponent(overrideId)}` : '';
      const res = await fetch(`/api/projects${qs}`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Projects API returned HTTP ${res.status}.`);
      }
      const json = (await res.json()) as FounderProjectsPayload;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load founder intelligence.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(overrideTaskId), 0);
    const onRefresh = () => void loadData(overrideTaskId);
    window.addEventListener('arc:data-updated', onRefresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onRefresh);
    };
  }, [loadData, overrideTaskId]);

  const applyOverride = (taskId: string | null) => {
    setOverrideTaskId(taskId);
    try {
      if (taskId) window.localStorage.setItem(OVERRIDE_STORAGE_KEY, taskId);
      else window.localStorage.removeItem(OVERRIDE_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  if (loading) {
    return (
      <Card className="animate-pulse space-y-3" aria-label="Loading founder intelligence">
        <div className="h-4 w-44 rounded bg-[var(--arc-surface-muted)]" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="h-20 rounded-xl bg-[var(--arc-surface-muted)]" />
          <div className="h-20 rounded-xl bg-[var(--arc-surface-muted)]" />
          <div className="h-20 rounded-xl bg-[var(--arc-surface-muted)]" />
        </div>
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error || 'Founder intelligence unavailable.'}</span>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void loadData(overrideTaskId)}>
          Retry
        </Button>
      </Card>
    );
  }

  const { founderSummary, topNextTasks, projects } = data;
  const primaryRec = topNextTasks[0] || null;
  const attentionProjects = projects.filter((p) =>
    founderSummary.attentionProjectIds.includes(p.id)
  );
  const netCash = founderSummary.totalProjectIncome - founderSummary.totalProjectExpense;

  return (
    <section
      aria-label="Founder Command Intelligence"
      className="arc-bento-card p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-[var(--arc-accent-text)]" />
          <h2 className="text-sm font-bold text-[var(--arc-text)]">
            {compact ? 'Founder Pulse' : 'Founder Command Intelligence'}
          </h2>
          {founderSummary.healthCounts.needs_attention > 0 && (
            <Badge tone="red">
              {founderSummary.healthCounts.needs_attention} need attention
            </Badge>
          )}
          {founderSummary.healthCounts.at_risk > 0 && (
            <Badge tone="amber">{founderSummary.healthCounts.at_risk} at risk</Badge>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/ideas"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--arc-text-secondary)] hover:text-[var(--arc-accent-text)] hover:underline"
          >
            Ideas
          </Link>
          <Link
            href="/business"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--arc-accent-text)] hover:underline"
          >
            Business Desk <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Strip (Real stored totals only) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <KpiMini
          icon={<FolderKanban className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />}
          label="Active projects"
          value={`${founderSummary.totalActiveProjects}`}
          sub={
            attentionProjects.length > 0
              ? `${attentionProjects.length} flagged`
              : founderSummary.totalActiveProjects > 0
                ? 'No recorded alerts'
                : 'Add in Plan'
          }
        />
        <KpiMini
          icon={<CalendarClock className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />}
          label="Milestones (14d)"
          value={`${founderSummary.upcomingMilestones.length}`}
          sub={
            founderSummary.overdueDeliverables.length > 0
              ? `${founderSummary.overdueDeliverables.length} overdue tasks`
              : '0 overdue tasks'
          }
        />
        <KpiMini
          icon={<Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />}
          label="Recorded project time"
          value={
            founderSummary.totalRecordedProjectMinutes > 0
              ? `${Math.round((founderSummary.totalRecordedProjectMinutes / 60) * 10) / 10}h`
              : '0m'
          }
          sub={`${founderSummary.totalRecordedProjectMinutes}m logged`}
        />
        <KpiMini
          icon={<Wallet className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />}
          label="Project net cash"
          value={formatCurrency(netCash, currency)}
          sub={`In ${formatCurrency(founderSummary.totalProjectIncome, currency)}`}
        />
      </div>

      {/* Recommended Next Best Task with Explainable Rationale & User Override */}
      <div className="rounded-2xl border border-[var(--arc-accent)]/30 bg-[var(--arc-accent-soft)]/60 p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-accent-text)]">
            <Sparkles className="h-3.5 w-3.5" />
            {primaryRec?.isOverride ? 'Next Best Task (User Override)' : 'Recommended Next Task'}
          </div>
          {overrideTaskId && (
            <button
              type="button"
              onClick={() => applyOverride(null)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" /> Reset auto pick
            </button>
          )}
        </div>

        {primaryRec ? (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[var(--arc-text)] truncate">
                  {primaryRec.task.title}
                </span>
                {primaryRec.projectName && (
                  <Badge tone="neutral">{primaryRec.projectName}</Badge>
                )}
                <Badge tone={primaryRec.task.priority === 'urgent' ? 'red' : 'amber'}>
                  {primaryRec.task.priority}
                </Badge>
              </div>
              <p className="text-xs text-[var(--arc-text-secondary)]">
                Why: {primaryRec.explanation}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {topNextTasks.length > 1 && !compact && (
                <select
                  aria-label="Override recommended task"
                  value={overrideTaskId || primaryRec.task.id}
                  onChange={(e) => applyOverride(e.target.value)}
                  className="h-8 max-w-[180px] rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-2.5 text-[11px] text-[var(--arc-text)]"
                >
                  {topNextTasks.map((rec) => (
                    <option key={rec.task.id} value={rec.task.id}>
                      {rec.task.title} (score {rec.score})
                    </option>
                  ))}
                </select>
              )}
              <Link href="/plan">
                <Button size="sm">Open Task</Button>
              </Link>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--arc-text-secondary)]">
            No open tasks recorded. Capture a deliverable to activate deterministic prioritization.
          </p>
        )}
      </div>

      {/* Attention Projects & Upcoming Milestones */}
      {!compact && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Projects Requiring Attention
              </h3>
              <Link href="/plan?tab=projects" className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline">
                View all
              </Link>
            </div>
            {attentionProjects.length === 0 ? (
              <EmptyState
                icon={<FolderKanban className="h-4 w-4" />}
                title="No project alerts"
                description="Active workspaces currently have zero overdue milestones or multiple overdue tasks."
              />
            ) : (
              <ul className="space-y-2">
                {attentionProjects.slice(0, 4).map((p) => (
                  <li
                    key={p.id}
                    className="rounded-lg border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <Link
                        href={`/projects/${encodeURIComponent(p.id)}`}
                        className="text-xs font-semibold text-[var(--arc-text)] hover:text-[var(--arc-accent-text)] hover:underline"
                      >
                        {p.name}
                      </Link>
                      <ProjectHealthBadge status={p.health.status} compact />
                    </div>
                    <p className="text-[11px] text-[var(--arc-text-secondary)]">
                      {p.health.evidence[0]?.detail}
                    </p>
                    <p className="text-[11px] font-medium text-[var(--arc-accent-text)]">
                      Next: {p.health.nextAction}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                Upcoming &amp; Overdue Milestones
              </h3>
              <Link href="/plan?tab=goals" className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline">
                Roadmap
              </Link>
            </div>
            {founderSummary.upcomingMilestones.length === 0 ? (
              <EmptyState
                icon={<CalendarClock className="h-4 w-4" />}
                title="No dated milestones in next 14 days"
                description="Assign due dates to project or goal milestones to track deadlines here."
              />
            ) : (
              <ul className="space-y-1.5">
                {founderSummary.upcomingMilestones.slice(0, 5).map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{m.title}</div>
                      {m.projectName && (
                        <div className="text-[10.5px] text-[var(--arc-text-muted)] truncate">
                          {m.projectName}
                        </div>
                      )}
                    </div>
                    <Badge tone={m.overdue ? 'red' : m.daysRemaining <= 3 ? 'amber' : 'neutral'}>
                      {m.overdue ? `${Math.abs(m.daysRemaining)}d late` : `${m.daysRemaining}d left`}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function KpiMini({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="arc-mono mt-1 text-lg font-bold text-[var(--arc-text)] truncate">
        {value}
      </div>
      <div className="text-[10.5px] text-[var(--arc-text-muted)] truncate">{sub}</div>
    </div>
  );
}
