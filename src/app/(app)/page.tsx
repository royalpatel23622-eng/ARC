'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Eye,
  EyeOff,
  FolderKanban,
  Library,
  Plus,
  Quote as QuoteIcon,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import { AnimatedNumber, StaggerItem } from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingCards,
  Modal,
} from '@/components/ui/Primitives';
import type {
  Contact,
  DashboardWidgetConfig,
  Note,
  Profile,
  Project,
  Quote,
  Task,
} from '@/lib/types';

interface DashboardPayload {
  greeting: string;
  todayStr: string;
  profile: Profile;
  runtime: {
    mode: 'supabase' | 'local';
    aiConfigured: boolean;
  };
  metrics: {
    studyMinutesToday: number;
    studyTargetMinutes: number;
    openTasksCount: number;
    completedTodayCount: number;
    overdueTasksCount: number;
    revisionsDueCount: number;
    dailyProgressPercent: number;
  };
  topThreeTasks: Task[];
  todayTasks: Task[];
  upcomingDeadlines: Array<{
    id: string;
    title: string;
    date: string;
    kind: string;
    href: string;
  }>;
  projectSummaries: Array<
    Project & {
      progress: {
        percent: number;
        completedMilestones: number;
        totalMilestones: number;
        completedTasks: number;
        totalTasks: number;
      };
    }
  >;
  followUpsDue: Contact[];
  recentContacts: Contact[];
  recentNotes: Note[];
  dailyQuote: Quote | null;
}

export default function HomeCommandCenterPage() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [widgetsDraft, setWidgetsDraft] = useState<DashboardWidgetConfig[]>([]);
  const [savingWidgets, setSavingWidgets] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/dashboard');
      if (!res.ok) {
        setError('Unable to load Command Center.');
        return;
      }
      const json = (await res.json()) as DashboardPayload;
      setData(json);
      setWidgetsDraft(
        [...(json.profile.dashboard_widgets || [])].sort((a, b) => a.order - b.order)
      );
      setError('');
    } catch {
      setError('Failed to fetch dashboard data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboard(), 0);
    const onUpdated = () => void loadDashboard();
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, [loadDashboard]);

  const toggleTaskDone = async (task: Task) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadDashboard();
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    const next = [...widgetsDraft];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setWidgetsDraft(next.map((w, i) => ({ ...w, order: i })));
  };

  const toggleWidgetVisibility = (id: string) => {
    setWidgetsDraft((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w))
    );
  };

  const saveWidgets = async () => {
    setSavingWidgets(true);
    try {
      await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dashboard_widgets: widgetsDraft }),
      });
      await loadDashboard();
      setCustomizeOpen(false);
    } finally {
      setSavingWidgets(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 rounded-3xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        <LoadingCards count={4} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <p className="text-sm text-rose-600 dark:text-rose-400">{error || 'Error loading ARC.'}</p>
        <Button className="mt-3" onClick={() => void loadDashboard()}>
          Retry
        </Button>
      </Card>
    );
  }

  const orderedWidgets = [...(data.profile.dashboard_widgets || [])]
    .sort((a, b) => a.order - b.order)
    .filter((w) => w.visible);

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${data.todayStr}T12:00:00`));

  const studyPct =
    data.metrics.studyTargetMinutes > 0
      ? Math.min(
          100,
          Math.round((data.metrics.studyMinutesToday / data.metrics.studyTargetMinutes) * 100)
        )
      : 0;

  const renderWidget = (id: DashboardWidgetConfig['id'], index: number) => {
    const wrap = (node: React.ReactNode) => (
      <StaggerItem key={id} index={index}>
        {node}
      </StaggerItem>
    );

    switch (id) {
      case 'priorities':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Today&apos;s Top 3 Priorities</h2>
              <Link
                href="/plan"
                className="text-xs font-medium text-[#527553] dark:text-[#EECAC1] hover:underline"
              >
                Manage
              </Link>
            </div>
            {data.topThreeTasks.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="h-5 w-5" />}
                title="No Top 3 priorities pinned"
                description="Pin up to 3 high-impact tasks in Plan to keep today laser-focused."
                action={
                  <Link href="/plan">
                    <Button size="sm" variant="secondary">
                      Open Planner
                    </Button>
                  </Link>
                }
              />
            ) : (
              <ul className="space-y-2">
                {data.topThreeTasks.map((task) => (
                  <li
                    key={task.id}
                    className="flex items-center gap-3 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface-muted)]/45 p-3 transition-colors hover:border-[#527553]/45"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(task)}
                      aria-label={`Complete ${task.title}`}
                      className="text-[#527553] dark:text-[#EECAC1] cursor-pointer shrink-0 transition-transform active:scale-90"
                    >
                      {task.status === 'done' ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{task.title}</div>
                      {task.due_date && (
                        <div className="text-[11px] text-[var(--arc-text-muted)]">
                          Due {task.due_date}
                        </div>
                      )}
                    </div>
                    <Badge tone={task.priority === 'urgent' ? 'red' : 'blue'}>
                      {task.priority}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );

      case 'study':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                <h2 className="text-sm font-semibold">Study Progress</h2>
              </div>
              <Link
                href="/study"
                className="text-xs font-medium text-[#527553] dark:text-[#EECAC1] hover:underline"
              >
                Focus Timer
              </Link>
            </div>
            <div className="flex items-baseline justify-between">
              <div className="text-2xl font-bold tracking-tight">
                <AnimatedNumber
                  value={Number((data.metrics.studyMinutesToday / 60).toFixed(1))}
                  decimals={1}
                  suffix="h"
                />
                <span className="ml-1.5 text-xs font-normal text-[var(--arc-text-muted)]">
                  / {(data.metrics.studyTargetMinutes / 60).toFixed(1)}h target
                </span>
              </div>
              <Badge tone="blue">{studyPct}%</Badge>
            </div>
            <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[var(--arc-surface-muted)]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3C4D3E] via-[#527553] to-[#EECAC1] transition-all duration-700 ease-out"
                style={{ width: `${studyPct}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
              <span>{data.metrics.studyMinutesToday} completed mins today</span>
              <span>{data.metrics.revisionsDueCount} revisions due</span>
            </div>
          </Card>
        );

      case 'tasks':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Today&apos;s Tasks</h2>
              <button
                type="button"
                onClick={() => setQuickOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#527553] dark:text-[#EECAC1] cursor-pointer hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
            {data.todayTasks.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="h-5 w-5" />}
                title="No tasks scheduled for today"
                description="Capture a task or schedule work for today in Plan."
              />
            ) : (
              <ul className="space-y-2">
                {data.todayTasks.slice(0, 6).map((task) => (
                  <li
                    key={task.id}
                    className="flex items-center gap-3 rounded-2xl bg-[var(--arc-surface-muted)]/60 p-3 transition-colors hover:bg-[var(--arc-surface-muted)]"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(task)}
                      aria-label={`Toggle ${task.title}`}
                      className="text-[var(--arc-text-muted)] hover:text-[#527553] cursor-pointer shrink-0 transition-transform active:scale-90"
                    >
                      <Circle className="h-5 w-5" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{task.title}</div>
                      {task.due_date && task.due_date < data.todayStr && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">
                          Overdue ({task.due_date})
                        </div>
                      )}
                    </div>
                    <Badge
                      tone={
                        task.priority === 'urgent' || task.priority === 'high'
                          ? 'amber'
                          : 'neutral'
                      }
                    >
                      {task.priority}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );

      case 'deadlines':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                <h2 className="text-sm font-semibold">Upcoming Deadlines</h2>
              </div>
              <Badge tone="neutral">{data.upcomingDeadlines.length}</Badge>
            </div>
            {data.upcomingDeadlines.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--arc-text-muted)]">
                No upcoming tasks, project deadlines, or exam dates in the next 7 days.
              </p>
            ) : (
              <ul className="space-y-2">
                {data.upcomingDeadlines.slice(0, 6).map((d) => (
                  <li key={`${d.kind}-${d.id}`}>
                    <Link
                      href={d.href}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--arc-border)] p-3 hover:border-[#527553]/45 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{d.title}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)]">{d.kind}</div>
                      </div>
                      <Badge tone="blue">{d.date}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );

      case 'projects':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                <h2 className="text-sm font-semibold">Active Projects</h2>
              </div>
              <Link
                href="/plan?tab=projects"
                className="text-xs font-medium text-[#527553] dark:text-[#EECAC1] hover:underline"
              >
                All Projects
              </Link>
            </div>
            {data.projectSummaries.length === 0 ? (
              <EmptyState
                icon={<FolderKanban className="h-5 w-5" />}
                title="No project workspaces yet"
                description="Create LeadSense, Startup Diaries, or your next venture in Plan."
                action={
                  <Link href="/plan?tab=projects">
                    <Button size="sm" variant="secondary">
                      Create Project
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="space-y-3">
                {data.projectSummaries.map((p) => (
                  <Link
                    key={p.id}
                    href="/plan?tab=projects"
                    className="block rounded-2xl border border-[var(--arc-border)] p-3 hover:border-[#527553]/45 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{p.name}</span>
                      <span className="text-xs font-semibold text-[#527553] dark:text-[#EECAC1]">
                        {p.progress.percent}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--arc-surface-muted)]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#3C4D3E] to-[#527553] transition-all duration-700"
                        style={{ width: `${p.progress.percent}%` }}
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] text-[var(--arc-text-muted)]">
                      {p.progress.completedTasks}/{p.progress.totalTasks} tasks ·{' '}
                      {p.progress.completedMilestones}/{p.progress.totalMilestones} milestones
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        );

      case 'network':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                <h2 className="text-sm font-semibold">Contacts & Follow-ups</h2>
              </div>
              <Link
                href="/network"
                className="text-xs font-medium text-[#527553] dark:text-[#EECAC1] hover:underline"
              >
                Network CRM
              </Link>
            </div>
            {data.followUpsDue.length === 0 && data.recentContacts.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="Network CRM is empty"
                description="Add founders, mentors, or Startup Diaries guests to track interactions."
              />
            ) : (
              <div className="space-y-2">
                {(data.followUpsDue.length > 0 ? data.followUpsDue : data.recentContacts).map(
                  (c) => (
                    <Link
                      key={c.id}
                      href="/network"
                      className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--arc-surface-muted)]/60 p-3 hover:bg-[var(--arc-surface-muted)] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{c.name}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                          {c.company || c.category}
                        </div>
                      </div>
                      {c.next_follow_up_date && (
                        <Badge tone={c.next_follow_up_date <= data.todayStr ? 'amber' : 'blue'}>
                          {c.next_follow_up_date}
                        </Badge>
                      )}
                    </Link>
                  )
                )}
              </div>
            )}
          </Card>
        );

      case 'notes':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Library className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                <h2 className="text-sm font-semibold">Recent Vault Notes</h2>
              </div>
              <Link
                href="/vault"
                className="text-xs font-medium text-[#527553] dark:text-[#EECAC1] hover:underline"
              >
                Open Vault
              </Link>
            </div>
            {data.recentNotes.length === 0 ? (
              <EmptyState
                icon={<Library className="h-5 w-5" />}
                title="No notes in Vault"
                description="Store technical notes, founder lessons, decisions, and bookmarks."
              />
            ) : (
              <ul className="space-y-2">
                {data.recentNotes.map((n) => (
                  <li key={n.id}>
                    <Link
                      href="/vault"
                      className="block rounded-2xl border border-[var(--arc-border)] p-3 hover:border-[#527553]/45 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium truncate">{n.title}</span>
                        <Badge tone="neutral">{n.record_type.replace(/_/g, ' ')}</Badge>
                      </div>
                      {n.content && (
                        <p className="mt-1 text-xs text-[var(--arc-text-muted)] line-clamp-1">
                          {n.content}
                        </p>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );

      case 'quote':
        return wrap(
          <Card className="arc-liquid-hero text-[#FFF3E7] border-[#EECAC1]/30">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FFF3E7]/15 backdrop-blur-md px-2.5 py-0.5 text-[11px] font-medium text-[#EECAC1]">
                <QuoteIcon className="h-3.5 w-3.5" />
                Daily Quote
              </div>
              <div className="flex items-center gap-2">
                {data.dailyQuote && (
                  <button
                    type="button"
                    onClick={async () => {
                      const text = `"${data.dailyQuote!.quote_text}" — ${data.dailyQuote!.author}`;
                      await navigator.clipboard.writeText(text).catch(() => {});
                      setCopiedQuote(true);
                      window.setTimeout(() => setCopiedQuote(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[#FFF3E7]/15 hover:bg-[#FFF3E7]/25 px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                  >
                    {copiedQuote ? (
                      <>
                        <Check className="h-3 w-3" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                )}
                <Link href="/quotes" className="text-xs text-[#EECAC1] hover:underline">
                  All Quotes
                </Link>
              </div>
            </div>
            {data.dailyQuote ? (
              <>
                <blockquote className="text-sm sm:text-base font-medium leading-relaxed">
                  &ldquo;{data.dailyQuote.quote_text}&rdquo;
                </blockquote>
                <div className="mt-2.5 text-xs text-[#EECAC1]/90">
                  — <strong>{data.dailyQuote.author}</strong>
                  {data.dailyQuote.source ? ` · ${data.dailyQuote.source}` : ''}
                </div>
              </>
            ) : (
              <Link href="/quotes">
                <Button size="sm" variant="secondary">
                  Open Quote Library
                </Button>
              </Link>
            )}
          </Card>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Liquid Gradient Hero Welcome & Productivity Overview (UI Card 2.0 Pill Chips) */}
      <div className="arc-liquid-hero relative overflow-hidden rounded-3xl p-5 sm:p-6 text-[#FFF3E7] ring-1 ring-[#EECAC1]/30">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-[#EECAC1]">{formattedDate}</div>
            <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">
              {data.greeting}, {data.profile.display_name}
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-[#FFF3E7]/85">
              {data.profile.tagline}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setQuickOpen(true)}
              className="bg-[#FFF3E7] text-[#3C4D3E] hover:bg-[#EECAC1] border-0 shadow-xs"
            >
              <Plus className="h-4 w-4" />
              Quick Capture
            </Button>
            <Link href="/study">
              <Button
                size="sm"
                className="bg-[#FFF3E7]/15 hover:bg-[#FFF3E7]/25 text-[#FFF3E7] border border-[#EECAC1]/30 backdrop-blur-md"
              >
                <BookOpen className="h-4 w-4" />
                Study
              </Button>
            </Link>
            <Link href="/arc">
              <Button
                size="sm"
                className="bg-[#FFF3E7]/15 hover:bg-[#FFF3E7]/25 text-[#FFF3E7] border border-[#EECAC1]/30 backdrop-blur-md"
              >
                <Bot className="h-4 w-4" />
                Ask ARC
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {/* Floating Pill Stat Chips (inspired by UI Card 2.0) */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-full sm:rounded-2xl bg-[#FFF3E7]/14 backdrop-blur-md border border-[#EECAC1]/30 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,243,231,0.3)]">
            <div className="text-[11px] text-[#EECAC1]">Daily Progress</div>
            <div className="mt-0.5 text-lg sm:text-xl font-bold">
              <AnimatedNumber value={data.metrics.dailyProgressPercent} suffix="%" />
            </div>
          </div>
          <div className="rounded-full sm:rounded-2xl bg-[#FFF3E7]/14 backdrop-blur-md border border-[#EECAC1]/30 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,243,231,0.3)]">
            <div className="text-[11px] text-[#EECAC1]">Study Today</div>
            <div className="mt-0.5 text-lg sm:text-xl font-bold">
              <AnimatedNumber value={data.metrics.studyMinutesToday} suffix="m" />
            </div>
          </div>
          <div className="rounded-full sm:rounded-2xl bg-[#FFF3E7]/14 backdrop-blur-md border border-[#EECAC1]/30 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,243,231,0.3)]">
            <div className="text-[11px] text-[#EECAC1]">Open Tasks</div>
            <div className="mt-0.5 text-lg sm:text-xl font-bold">
              <AnimatedNumber value={data.metrics.openTasksCount} />
            </div>
          </div>
          <div className="rounded-full sm:rounded-2xl bg-[#FFF3E7]/14 backdrop-blur-md border border-[#EECAC1]/30 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,243,231,0.3)]">
            <div className="text-[11px] text-[#EECAC1]">Completed Today</div>
            <div className="mt-0.5 text-lg sm:text-xl font-bold">
              <AnimatedNumber value={data.metrics.completedTodayCount} />
            </div>
          </div>
        </div>
      </div>

      {/* Dashboard Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--arc-text-muted)]">
          <Badge tone={data.runtime.mode === 'supabase' ? 'blue' : 'amber'}>
            {data.runtime.mode === 'supabase' ? 'Supabase Cloud' : 'Local Private Store'}
          </Badge>
          {data.metrics.overdueTasksCount > 0 && (
            <Badge tone="red">{data.metrics.overdueTasksCount} overdue</Badge>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={() => setCustomizeOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" />
          Customize Home
        </Button>
      </div>

      {/* Staggered Configured Widgets Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {orderedWidgets.map((w, idx) => renderWidget(w.id, idx))}
      </div>

      <Modal
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize Command Center Widgets"
      >
        <div className="space-y-2.5">
          <p className="text-xs text-[var(--arc-text-muted)]">
            Show, hide, or reorder your Home Command Center widgets.
          </p>
          {widgetsDraft.map((w, idx) => (
            <div
              key={w.id}
              className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--arc-border)] p-3"
            >
              <span className="text-sm font-medium">{w.label}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveWidget(idx, -1)}
                  disabled={idx === 0}
                  aria-label={`Move ${w.label} up`}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--arc-border)] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => moveWidget(idx, 1)}
                  disabled={idx === widgetsDraft.length - 1}
                  aria-label={`Move ${w.label} down`}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--arc-border)] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleWidgetVisibility(w.id)}
                  aria-label={`Toggle ${w.label} visibility`}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--arc-border)] cursor-pointer"
                >
                  {w.visible ? (
                    <Eye className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
                  ) : (
                    <EyeOff className="h-4 w-4 text-slate-400" />
                  )}
                </button>
              </div>
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="secondary" onClick={() => setCustomizeOpen(false)}>
              Cancel
            </Button>
            <Button loading={savingWidgets} onClick={() => void saveWidgets()}>
              Save Layout
            </Button>
          </div>
        </div>
      </Modal>

      <QuickCaptureModal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        onCaptured={() => void loadDashboard()}
      />
    </div>
  );
}
