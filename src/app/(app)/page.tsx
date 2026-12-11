'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Command,
  Copy,
  Eye,
  EyeOff,
  FolderKanban,
  Library,
  ListTodo,
  Plus,
  Quote as QuoteIcon,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import {
  FloatingCommandCapsule,
  WinkCharacter,
} from '@/components/brand/ArcCharacters';
import {
  AnimatedNumber,
  ReadinessGauge,
  StaggerItem,
} from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  CornerActionLink,
  EmptyState,
  HatchedBar,
  LoadingCards,
  Modal,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { TaskMutationTracker } from '@/lib/domain/task-optimistic';
import type {
  Contact,
  DashboardWidgetConfig,
  Note,
  Profile,
  Project,
  Quote,
  Task,
  TaskStatus,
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
  studyTodos?: {
    pending: Task[];
    pendingCount: number;
    completedCount: number;
  };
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
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [widgetsDraft, setWidgetsDraft] = useState<DashboardWidgetConfig[]>([]);
  const [savingWidgets, setSavingWidgets] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);
  const [layoutDensity, setLayoutDensity] = useState<'compact' | 'expanded'>('expanded');
  const taskTrackerRef = useRef(new TaskMutationTracker());

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/dashboard');
      if (!res.ok) {
        setError('Unable to load command center data.');
        return;
      }
      const json = (await res.json()) as DashboardPayload;
      setData(json);
      const rawWidgets = [...(json.profile.dashboard_widgets || [])].sort(
        (a, b) => a.order - b.order
      );
      const hasStudyTodos = rawWidgets.some((w) => w.id === 'study_todos');
      if (!hasStudyTodos) {
        const studyIdx = rawWidgets.findIndex((w) => w.id === 'study');
        const insertAt = studyIdx >= 0 ? studyIdx + 1 : 2;
        rawWidgets.splice(insertAt, 0, {
          id: 'study_todos',
          label: 'Study To-Do',
          visible: true,
          order: insertAt,
        });
      }
      setWidgetsDraft(rawWidgets);
      setError('');
    } catch {
      setError('Network error while loading dashboard.');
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
    if (!data) return;
    const tracker = taskTrackerRef.current;
    const beg = tracker.begin(task.id, 'toggle', task);
    if (!beg.accepted || !beg.snapshot) return;

    const nextStatus: TaskStatus = task.status === 'done' ? 'todo' : 'done';
    const nextCompletedAt = nextStatus === 'done' ? new Date().toISOString() : null;
    const prevSnapshot = {
      topThreeTasks: data.topThreeTasks,
      todayTasks: data.todayTasks,
      studyTodos: data.studyTodos,
      metrics: data.metrics,
    };

    // Optimistic state update across matching dashboard slices (no full refetch blocking)
    setData((prev) => {
      if (!prev) return prev;
      const updateRow = (row: Task) =>
        row.id === task.id
          ? { ...row, status: nextStatus, completed_at: nextCompletedAt }
          : row;
      const nextTopThree = prev.topThreeTasks.map(updateRow);
      const nextToday =
        nextStatus === 'done'
          ? prev.todayTasks.filter((t) => t.id !== task.id)
          : prev.todayTasks.some((t) => t.id === task.id)
            ? prev.todayTasks.map(updateRow)
            : prev.todayTasks;

      let nextStudyTodos = prev.studyTodos;
      if (prev.studyTodos) {
        const wasPendingStudy = prev.studyTodos.pending.some((t) => t.id === task.id);
        if (wasPendingStudy && nextStatus === 'done') {
          nextStudyTodos = {
            pending: prev.studyTodos.pending.filter((t) => t.id !== task.id),
            pendingCount: Math.max(0, prev.studyTodos.pendingCount - 1),
            completedCount: prev.studyTodos.completedCount + 1,
          };
        }
      }

      const deltaDone = nextStatus === 'done' ? 1 : -1;
      const nextCompletedToday = Math.max(0, prev.metrics.completedTodayCount + deltaDone);
      const nextOpenCount = Math.max(0, prev.metrics.openTasksCount - deltaDone);

      return {
        ...prev,
        topThreeTasks: nextTopThree,
        todayTasks: nextToday,
        studyTodos: nextStudyTodos,
        metrics: {
          ...prev.metrics,
          completedTodayCount: nextCompletedToday,
          openTasksCount: nextOpenCount,
        },
      };
    });

    showToast({
      title: nextStatus === 'done' ? 'Task completed' : 'Task reopened',
      description: task.title,
      tone: nextStatus === 'done' ? 'green' : 'neutral',
      durationMs: 1800,
    });

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
        if (shouldRollback) {
          setData((prev) => (prev ? { ...prev, ...prevSnapshot } : prev));
        }
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        showToast({
          title: 'Could not update task — reverted',
          description: errJson.error || 'Server rejected task update.',
          tone: 'red',
        });
        return;
      }

      const json = (await res.json().catch(() => ({}))) as { task?: Task };
      if (tracker.finishSuccess(task.id, 'toggle', beg.seq) && json.task) {
        setData((prev) => {
          if (!prev) return prev;
          const syncRow = (row: Task) => (row.id === task.id ? json.task! : row);
          return {
            ...prev,
            topThreeTasks: prev.topThreeTasks.map(syncRow),
          };
        });
      }
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
      if (shouldRollback) {
        setData((prev) => (prev ? { ...prev, ...prevSnapshot } : prev));
      }
      showToast({
        title: 'Network error — reverted',
        description: `Restored "${task.title}" to previous state.`,
        tone: 'red',
      });
    }
  };

  const saveWidgets = async () => {
    setSavingWidgets(true);
    try {
      const normalized = widgetsDraft.map((w, idx) => ({ ...w, order: idx + 1 }));
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dashboard_widgets: normalized }),
      });
      if (res.ok) {
        setCustomizeOpen(false);
        showToast({ title: 'Home layout updated', tone: 'green' });
        await loadDashboard();
      }
    } finally {
      setSavingWidgets(false);
    }
  };

  const moveWidget = (index: number, dir: -1 | 1) => {
    const next = [...widgetsDraft];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setWidgetsDraft(next);
  };

  const toggleWidgetVisibility = (id: DashboardWidgetConfig['id']) => {
    setWidgetsDraft((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w))
    );
  };

  if (loading) return <LoadingCards count={6} />;

  if (!data) {
    return (
      <Card>
        <p className="text-sm text-[var(--arc-danger)]">{error || 'Error loading ARC.'}</p>
        <Button className="mt-3" onClick={() => void loadDashboard()}>
          Retry
        </Button>
      </Card>
    );
  }

  const baseWidgets = [...(data.profile.dashboard_widgets || [])].sort(
    (a, b) => a.order - b.order
  );
  const widgetsWithStudyTodos = baseWidgets.some((w) => w.id === 'study_todos')
    ? baseWidgets
    : (() => {
        const copy = [...baseWidgets];
        const studyIdx = copy.findIndex((w) => w.id === 'study');
        copy.splice(studyIdx >= 0 ? studyIdx + 1 : 2, 0, {
          id: 'study_todos',
          label: 'Study To-Do',
          visible: true,
          order: 2,
        });
        return copy;
      })();
  const orderedWidgets = widgetsWithStudyTodos.filter((w) => w.visible);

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
              <CornerActionLink href="/plan" label="Manage priorities" />
            </div>
            {data.topThreeTasks.length === 0 ? (
              <EmptyState
                icon={<WinkCharacter mood="focus" size={38} />}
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
                    className="flex items-center gap-3 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 transition-colors hover:border-[var(--arc-border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(task)}
                      aria-label={`Complete ${task.title}`}
                      className="text-[var(--arc-accent-text)] cursor-pointer shrink-0 transition-transform active:scale-90"
                    >
                      {task.status === 'done' ? (
                        <CheckCircle2 className="h-5 w-5 text-[var(--arc-success)]" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{task.title}</div>
                      {task.due_date && (
                        <div className="arc-mono text-[11px] text-[var(--arc-text-muted)]">
                          Due {task.due_date}
                        </div>
                      )}
                    </div>
                    <Badge
                      withStatusIcon
                      tone={task.priority === 'urgent' ? 'red' : 'accent'}
                    >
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
                <BookOpen className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-sm font-semibold">Study Allocation</h2>
              </div>
              <CornerActionLink href="/study" label="Open Study Center" />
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
              <Badge tone={studyPct >= 75 ? 'green' : 'accent'}>{studyPct}%</Badge>
            </div>
            <div className="mt-3">
              <HatchedBar
                percent={studyPct}
                color={studyPct >= 75 ? 'green' : 'accent'}
                heightClass="h-3"
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
              <span className="arc-mono">{data.metrics.studyMinutesToday}m logged today</span>
              <span className="arc-mono">{data.metrics.revisionsDueCount} revisions due</span>
            </div>
          </Card>
        );

      case 'study_todos': {
        const pendingStudy = data.studyTodos?.pending || [];
        const pendingStudyCount = data.studyTodos?.pendingCount ?? pendingStudy.length;
        const completedStudyCount = data.studyTodos?.completedCount ?? 0;

        return wrap(
          <Card interactive data-testid="home-study-todo-widget">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListTodo className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-sm font-semibold">Study To-Do</h2>
                <Badge tone={pendingStudyCount > 0 ? 'accent' : 'green'}>
                  {pendingStudyCount}
                </Badge>
              </div>
              <CornerActionLink href="/study" label="Open Study Center" />
            </div>

            {pendingStudy.length === 0 ? (
              <EmptyState
                icon={<ListTodo className="h-5 w-5" />}
                title="No pending study tasks"
                description="Add chapters or practice assignments in Study to track them here."
                action={
                  <Link href="/study">
                    <Button size="sm" variant="secondary">
                      Add Study Task
                    </Button>
                  </Link>
                }
              />
            ) : (
              <ul className="space-y-2">
                {pendingStudy.slice(0, 5).map((task) => {
                  const overdue = Boolean(task.due_date && task.due_date < data.todayStr);
                  return (
                    <li
                      key={task.id}
                      className="flex items-center gap-2.5 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 transition-colors hover:border-[var(--arc-border-strong)]"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTaskDone(task)}
                        aria-label={`Complete study task ${task.title}`}
                        className="flex h-10 w-10 -my-1.5 -ml-1.5 shrink-0 items-center justify-center rounded-lg text-[var(--arc-accent-text)] hover:bg-[var(--arc-surface)] cursor-pointer transition-transform active:scale-90"
                      >
                        <Circle className="h-5 w-5" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{task.title}</div>
                        {task.due_date && (
                          <div
                            className={`arc-mono text-[11px] ${
                              overdue ? 'text-[var(--arc-danger)]' : 'text-[var(--arc-text-muted)]'
                            }`}
                          >
                            {overdue ? `Overdue (${task.due_date})` : `Due ${task.due_date}`}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="mt-3 flex items-center justify-between border-t border-[var(--arc-border)] pt-2.5 text-xs text-[var(--arc-text-muted)]">
              <span className="arc-mono">
                {pendingStudyCount} pending · {completedStudyCount} completed
              </span>
              <Link href="/study" className="text-[var(--arc-accent-text)] font-medium hover:underline">
                Manage in Study
              </Link>
            </div>
          </Card>
        );
      }

      case 'tasks':
        return wrap(
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Today&apos;s Tasks</h2>
              <button
                type="button"
                onClick={() => setQuickOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--arc-accent-text)] cursor-pointer hover:underline"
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
                    className="flex items-center gap-3 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 transition-colors hover:border-[var(--arc-border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(task)}
                      aria-label={`Toggle ${task.title}`}
                      className="text-[var(--arc-text-muted)] hover:text-[var(--arc-accent-text)] cursor-pointer shrink-0 transition-transform active:scale-90"
                    >
                      <Circle className="h-5 w-5" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{task.title}</div>
                      {task.due_date && task.due_date < data.todayStr && (
                        <div className="arc-mono text-[11px] text-[var(--arc-danger)]">
                          Overdue ({task.due_date})
                        </div>
                      )}
                    </div>
                    <Badge
                      withStatusIcon
                      tone={
                        task.priority === 'urgent'
                          ? 'red'
                          : task.priority === 'high'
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
                <Calendar className="h-4 w-4 text-[var(--arc-accent-text)]" />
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
                      className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{d.title}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)]">{d.kind}</div>
                      </div>
                      <Badge withStatusIcon tone="amber">
                        {d.date}
                      </Badge>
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
                <FolderKanban className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-sm font-semibold">Active Ventures</h2>
              </div>
              <CornerActionLink href="/business" label="Open Business Command" />
            </div>
            {data.projectSummaries.length === 0 ? (
              <EmptyState
                icon={<FolderKanban className="h-5 w-5" />}
                title="No project workspaces yet"
                description="Create LeadSense, Startup Diaries, or your next venture in Business."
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
                    className="block rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{p.name}</span>
                      <span className="arc-mono text-xs font-semibold text-[var(--arc-accent-text)]">
                        {p.progress.percent}%
                      </span>
                    </div>
                    <div className="mt-2">
                      <HatchedBar
                        percent={p.progress.percent}
                        color={p.progress.percent >= 75 ? 'green' : 'accent'}
                        heightClass="h-2"
                      />
                    </div>
                    <div className="mt-1.5 arc-mono text-[11px] text-[var(--arc-text-muted)]">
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
                <Users className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-sm font-semibold">Contacts &amp; Follow-ups</h2>
              </div>
              <CornerActionLink href="/network" label="Open Network CRM" />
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
                      className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{c.name}</div>
                        <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                          {c.company || c.category}
                        </div>
                      </div>
                      {c.next_follow_up_date && (
                        <Badge
                          withStatusIcon={c.next_follow_up_date <= data.todayStr}
                          tone={c.next_follow_up_date <= data.todayStr ? 'amber' : 'neutral'}
                        >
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
                <Library className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <h2 className="text-sm font-semibold">Recent Vault Notes</h2>
              </div>
              <CornerActionLink href="/vault" label="Open Knowledge Vault" />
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
                      className="block rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-border-strong)] transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium truncate">{n.title}</span>
                        <Badge tone="neutral">{n.record_type.replace(/_/g, ' ')}</Badge>
                      </div>
                      {n.content && (
                        <p className="mt-1 text-xs text-[var(--arc-text-secondary)] line-clamp-1">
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
          <Card interactive>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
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
                      showToast({ title: 'Quote copied', tone: 'green', durationMs: 1800 });
                      window.setTimeout(() => setCopiedQuote(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
                  >
                    {copiedQuote ? (
                      <>
                        <Check className="h-3 w-3 text-[var(--arc-success)]" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                )}
                <CornerActionLink href="/quotes" label="Open Quote Library" />
              </div>
            </div>
            {data.dailyQuote ? (
              <div className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-4">
                <blockquote className="font-editorial text-base sm:text-lg leading-relaxed text-[var(--arc-text)]">
                  &ldquo;{data.dailyQuote.quote_text}&rdquo;
                </blockquote>
                <div className="mt-2.5 text-xs text-[var(--arc-text-secondary)]">
                  — <strong className="text-[var(--arc-text)]">{data.dailyQuote.author}</strong>
                  {data.dailyQuote.source ? ` · ${data.dailyQuote.source}` : ''}
                </div>
              </div>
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
      {/* Playful Executive Masthead (Ref 7 Winkfold headline + Ref 6 Resize Capsule) */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 border-b border-[var(--arc-border)] pb-5">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-1 text-[11px] font-medium text-[var(--arc-text-secondary)]">
            <WinkCharacter
              mood={data.metrics.dailyProgressPercent >= 70 ? 'happy' : 'chill'}
              size={18}
            />
            <span className="arc-mono uppercase tracking-[0.12em]">
              Mission Control · {formattedDate}
            </span>
          </div>
          <h1 className="font-editorial text-3xl sm:text-[42px] font-medium leading-[1.12] tracking-tight flex flex-wrap items-center gap-2.5">
            <span>
              {data.greeting}, {data.profile.display_name}. One
            </span>
            <WinkCharacter
              mood={
                data.metrics.dailyProgressPercent >= 70
                  ? 'happy'
                  : data.metrics.dailyProgressPercent > 0
                    ? 'wink'
                    : 'focus'
              }
              size={44}
              label="ARC daily execution mood"
              className="mx-0.5 align-middle"
            />
            <span>step at a time.</span>
          </h1>
          <p className="text-xs sm:text-sm text-[var(--arc-text-secondary)]">
            {data.profile.tagline}
          </p>
        </div>

        <FloatingCommandCapsule
          label={layoutDensity === 'expanded' ? 'Resize' : 'Compact'}
          subLabel="arc / mission-control"
          density={layoutDensity}
          onToggleDensity={() =>
            setLayoutDensity((d) => (d === 'expanded' ? 'compact' : 'expanded'))
          }
          onQuickCapture={() => setQuickOpen(true)}
          className="self-start lg:self-auto"
        />
      </div>

      {/* Signature Bento Command Grid (adapts smoothly to Resize capsule) */}
      <div
        className={`grid gap-4 ${
          layoutDensity === 'compact'
            ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'
            : 'grid-cols-1 md:grid-cols-2'
        }`}
      >
        {/* Top-Left: Primary ARC Orange Priority Focal Card (#FF6D1F background, #222222 ink = 5.66:1 WCAG AA) */}
        <StaggerItem index={0}>
          <Card accent className="flex flex-col justify-between h-full">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="arc-mono text-[11px] font-semibold uppercase tracking-wider text-[#222222]/85">
                  Daily Priorities
                </span>
                <CornerActionLink href="/plan" label="Manage daily priorities" onAccent />
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-editorial text-4xl font-semibold tracking-tight text-[#222222]">
                  <AnimatedNumber value={data.metrics.dailyProgressPercent} suffix="%" />
                </span>
                <span className="text-xs font-medium text-[#222222]/80">
                  {data.metrics.completedTodayCount} completed · {data.metrics.openTasksCount} open
                </span>
              </div>
            </div>

            <div className="mt-4 space-y-1.5 border-t border-[#222222]/20 pt-3">
              {data.topThreeTasks.length === 0 ? (
                <div className="flex items-center justify-between text-xs font-medium text-[#222222]/85">
                  <span>No Top 3 priorities pinned yet</span>
                  <Link href="/plan" className="underline font-semibold text-[#222222]">
                    Pin in Plan
                  </Link>
                </div>
              ) : (
                data.topThreeTasks.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void toggleTaskDone(t)}
                    className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs font-semibold text-[#222222] hover:bg-[#222222]/10 cursor-pointer transition-colors"
                  >
                    {t.status === 'done' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0" />
                    )}
                    <span className="truncate">{t.title}</span>
                  </button>
                ))
              )}
            </div>
          </Card>
        </StaggerItem>

        {/* Top-Right: Command Score Semicircular Gauge */}
        <StaggerItem index={1}>
          <Card interactive className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Command Score
              </span>
              <CornerActionLink href="/progress" label="Open Performance Ledger" />
            </div>
            <div className="my-2 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-center sm:text-left">
                <div className="font-editorial text-3xl font-medium">
                  <AnimatedNumber value={data.metrics.dailyProgressPercent} />
                  <span className="text-sm text-[var(--arc-text-muted)]"> / 100</span>
                </div>
                <p className="mt-1 text-xs text-[var(--arc-text-secondary)]">
                  Calculated strictly from logged study time &amp; completed tasks.
                </p>
              </div>
              <ReadinessGauge
                value={data.metrics.dailyProgressPercent}
                label={
                  data.metrics.dailyProgressPercent === 0
                    ? 'Awaiting today activity'
                    : 'Live execution score'
                }
                tone={
                  data.metrics.dailyProgressPercent >= 70
                    ? 'green'
                    : data.metrics.dailyProgressPercent >= 35
                    ? 'amber'
                    : 'accent'
                }
              />
            </div>
          </Card>
        </StaggerItem>

        {/* Bottom-Left: Study Today Hatched Allocation Bar */}
        <StaggerItem index={2}>
          <Card interactive className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[var(--arc-accent-text)]" />
                <span className="arc-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                  Study Today
                </span>
              </div>
              <CornerActionLink href="/study" label="Open Study Focus Lab" />
            </div>

            <div className="mt-3 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="font-editorial text-3xl font-medium">
                  <AnimatedNumber value={data.metrics.studyMinutesToday} suffix="m" />
                  <span className="ml-1.5 font-sans text-xs text-[var(--arc-text-muted)]">
                    / {data.metrics.studyTargetMinutes}m daily goal
                  </span>
                </div>
                <Badge withStatusIcon tone={studyPct >= 75 ? 'green' : 'accent'}>
                  {studyPct}%
                </Badge>
              </div>
              <HatchedBar
                percent={studyPct}
                color={studyPct >= 75 ? 'green' : 'accent'}
                heightClass="h-3"
              />
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[var(--arc-border)] pt-2.5 text-xs text-[var(--arc-text-secondary)]">
              <span>{data.metrics.revisionsDueCount} revisions due today</span>
              <Link href="/study" className="text-[var(--arc-accent-text)] hover:underline">
                Start focus session
              </Link>
            </div>
          </Card>
        </StaggerItem>

        {/* Bottom-Right: Executive Radar */}
        <StaggerItem index={3}>
          <Card interactive className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Executive Radar
              </span>
              <CornerActionLink href="/business" label="Open Business Command Desk" />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <Link
                href="/plan"
                className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 hover:border-[var(--arc-border-strong)] transition-colors"
              >
                <div className="text-[11px] text-[var(--arc-text-muted)]">Deadlines</div>
                <div className="arc-mono mt-1 text-lg font-semibold">
                  {data.upcomingDeadlines.length}
                </div>
              </Link>
              <Link
                href="/network"
                className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 hover:border-[var(--arc-border-strong)] transition-colors"
              >
                <div className="text-[11px] text-[var(--arc-text-muted)]">Follow-ups</div>
                <div className="arc-mono mt-1 text-lg font-semibold">
                  {data.followUpsDue.length}
                </div>
              </Link>
              <Link
                href="/business"
                className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-2.5 hover:border-[var(--arc-border-strong)] transition-colors"
              >
                <div className="text-[11px] text-[var(--arc-text-muted)]">Ventures</div>
                <div className="arc-mono mt-1 text-lg font-semibold">
                  {data.projectSummaries.length}
                </div>
              </Link>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-[var(--arc-border)] pt-2.5 text-xs">
              <span className="text-[var(--arc-text-secondary)]">
                {data.metrics.overdueTasksCount > 0
                  ? `${data.metrics.overdueTasksCount} overdue items require triage`
                  : 'All deadlines currently inside window'}
              </span>
              <Link
                href="/arc"
                className="inline-flex items-center gap-1 font-medium text-[var(--arc-accent-text)] hover:underline"
              >
                Brief <Command className="h-3 w-3" />
              </Link>
            </div>
          </Card>
        </StaggerItem>
      </div>

      {/* Dashboard Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--arc-text-secondary)]">
          <Badge withStatusIcon tone={data.runtime.mode === 'supabase' ? 'green' : 'amber'}>
            {data.runtime.mode === 'supabase' ? 'Supabase Cloud' : 'Local Private Store'}
          </Badge>
          {data.metrics.overdueTasksCount > 0 && (
            <Badge withStatusIcon tone="red">
              {data.metrics.overdueTasksCount} overdue
            </Badge>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={() => setCustomizeOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" />
          Customize Home
        </Button>
      </div>

      {/* Configured Widgets Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {orderedWidgets.map((w, idx) => renderWidget(w.id, idx))}
      </div>

      <Modal
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Customize Command Center Widgets"
      >
        <div className="space-y-2.5">
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Show, hide, or reorder your Home Command Center widgets.
          </p>
          {widgetsDraft.map((w, idx) => (
            <div
              key={w.id}
              className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3"
            >
              <span className="text-sm font-medium">{w.label}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveWidget(idx, -1)}
                  disabled={idx === 0}
                  aria-label={`Move ${w.label} up`}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--arc-border)] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => moveWidget(idx, 1)}
                  disabled={idx === widgetsDraft.length - 1}
                  aria-label={`Move ${w.label} down`}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--arc-border)] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleWidgetVisibility(w.id)}
                  aria-label={`Toggle ${w.label} visibility`}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--arc-border)] cursor-pointer"
                >
                  {w.visible ? (
                    <Eye className="h-4 w-4 text-[var(--arc-accent-text)]" />
                  ) : (
                    <EyeOff className="h-4 w-4 text-[var(--arc-text-muted)]" />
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
        onCaptured={() => {
          showToast({ title: 'Captured into ARC', tone: 'green' });
          void loadDashboard();
        }}
      />
    </div>
  );
}
