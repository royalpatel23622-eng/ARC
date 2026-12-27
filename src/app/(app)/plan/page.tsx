'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Circle,
  Folder,
  History,
  LayoutGrid,
  List,
  Plus,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import {
  FloatingScheduleCalendar,
  type FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import { GoogleCalendarModals } from '@/components/calendar/GoogleCalendarModals';
import { useGoogleCalendarData } from '@/components/calendar/useGoogleCalendarData';
import {
  GoalsView,
  ProjectsView,
  type EnrichedGoal,
  type EnrichedProject,
} from '@/components/plan/ProjectsGoalsViews';
import { TaskBoardView } from '@/components/plan/TaskBoardView';
import { TaskDetailPanel } from '@/components/plan/TaskDetailPanel';
import {
  Button,
  Input,
  LoadingCards,
  Modal,
  Select,
  Textarea,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { addDaysToDateOnly, getWeekBounds } from '@/lib/domain/calculations';
import {
  computeTaskCounts,
  extractTaskDisplayMeta,
  filterTasksForWorkspace,
  formatTaskShortDate,
  groupTasksForWorkspace,
  sortTasksForWorkspace,
  type TaskGroupMode,
  type TaskSortMode,
  type TaskViewFilter,
} from '@/lib/domain/plan-workspace';
import {
  applyOptimisticTaskPatch,
  restoreTaskSnapshot,
  TaskMutationTracker,
} from '@/lib/domain/task-optimistic';
import type {
  Milestone,
  Subject,
  Task,
  TaskPriority,
  TaskRecurrence,
  TaskStatus,
} from '@/lib/types';

type PlanTab = 'tasks' | 'projects' | 'goals';

const PAGE_SIZE = 60;

function priorityChipClass(priority: TaskPriority): string {
  switch (priority) {
    case 'urgent':
      return 'bg-[#fde2de] text-[#a62a24] dark:bg-[#e46c64]/22 dark:text-[#f59f99]';
    case 'high':
      return 'bg-[#f8e7c4] text-[#8b5608] dark:bg-[#e0a73b]/20 dark:text-[#f0c775]';
    case 'medium':
      return 'bg-[#f2ebd9] text-[#5e5543] dark:bg-[#3c3932] dark:text-[#ddd3be]';
    default:
      return 'bg-[var(--arc-surface-muted)] text-[var(--arc-text-muted)]';
  }
}

function PlanPageInner() {
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const initialTab = (searchParams?.get('tab') as PlanTab) || 'tasks';
  const [tab, setTab] = useState<PlanTab>(
    ['tasks', 'projects', 'goals'].includes(initialTab) ? initialTab : 'tasks'
  );

  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<EnrichedProject[]>([]);
  const [goals, setGoals] = useState<EnrichedGoal[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isOffline, setIsOffline] = useState(false);

  // View / filter / sort / group state
  const [taskView, setTaskView] = useState<TaskViewFilter>('all');
  const [taskLayout, setTaskLayout] = useState<'list' | 'board'>('list');
  const [taskSearch, setTaskSearch] = useState('');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('all');
  const [taskProjectFilter, setTaskProjectFilter] = useState('all');
  const [sortMode, setSortMode] = useState<TaskSortMode>('actionable');
  const [groupMode, setGroupMode] = useState<TaskGroupMode>('due_date');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Selection & details panel
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Record<string, boolean>>({});
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [lastUndo, setLastUndo] = useState<{ taskId: string; prevStatus: TaskStatus; title: string } | null>(null);

  // Modals
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('medium');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskStart, setNewTaskStart] = useState('');
  const [newTaskProject, setNewTaskProject] = useState('');
  const [newTaskGoal, setNewTaskGoal] = useState('');
  const [newTaskSubject, setNewTaskSubject] = useState('');
  const [newTaskRecurrence, setNewTaskRecurrence] = useState<TaskRecurrence>('none');
  const [newTaskEstMins, setNewTaskEstMins] = useState('');
  const [newTaskTopThree, setNewTaskTopThree] = useState(false);
  const [newTaskSubtasks, setNewTaskSubtasks] = useState('');
  const [savingTask, setSavingTask] = useState(false);

  // Projects / Goals modal state
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectCat, setNewProjectCat] = useState('Venture');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [newProjectDeadline, setNewProjectDeadline] = useState('');

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalCat, setNewGoalCat] = useState('Personal');
  const [newGoalTargetDate, setNewGoalTargetDate] = useState('');
  const [newGoalDesc, setNewGoalDesc] = useState('');

  const [todayStr, setTodayStr] = useState('');
  const planTrackerRef = useRef(new TaskMutationTracker());
  const gcal = useGoogleCalendarData();

  const weekBounds = useMemo(
    () => (todayStr ? getWeekBounds(todayStr) : { start: '', end: '' }),
    [todayStr]
  );

  const loadAll = useCallback(async () => {
    try {
      const [tRes, pRes, gRes, sRes] = await Promise.all([
        fetch('/api/tasks'),
        fetch('/api/projects'),
        fetch('/api/goals'),
        fetch('/api/study'),
      ]);
      if (!tRes.ok || !pRes.ok || !gRes.ok) {
        setError('Failed to load planning workspace.');
        return;
      }
      const [tJson, pJson, gJson, sJson] = await Promise.all([
        tRes.json() as Promise<{ tasks: Task[] }>,
        pRes.json() as Promise<{ projects: EnrichedProject[] }>,
        gRes.json() as Promise<{ goals: EnrichedGoal[] }>,
        sRes.ok
          ? (sRes.json() as Promise<{ todayStr?: string; subjects: Subject[] }>)
          : Promise.resolve({ todayStr: undefined, subjects: [] }),
      ]);
      setTasks(tJson.tasks || []);
      setProjects(pJson.projects || []);
      setGoals(gJson.goals || []);
      setSubjects(sJson.subjects || []);
      setTodayStr((prev) => prev || sJson.todayStr || new Date().toISOString().slice(0, 10));
      setError('');
    } catch {
      setError('Network error loading Plan workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const syncOnline = () => setIsOffline(typeof navigator !== 'undefined' ? !navigator.onLine : false);
    const timer = window.setTimeout(() => {
      syncOnline();
      void loadAll();
    }, 0);
    const onUpdated = () => void loadAll();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedTaskId(null);
    };
    window.addEventListener('arc:data-updated', onUpdated);
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onUpdated);
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadAll]);

  const safeToday = todayStr || '2026-01-01';

  const counts = useMemo(
    () => computeTaskCounts(tasks, safeToday, weekBounds),
    [safeToday, tasks, weekBounds]
  );

  const filteredSortedTasks = useMemo(() => {
    const filtered = filterTasksForWorkspace({
      tasks,
      view: taskView,
      priorityFilter: taskPriorityFilter,
      projectFilter: taskProjectFilter,
      search: taskSearch,
      todayStr: safeToday,
      weekBounds,
    });
    return sortTasksForWorkspace(filtered, sortMode, safeToday);
  }, [safeToday, sortMode, taskPriorityFilter, taskProjectFilter, taskSearch, taskView, tasks, weekBounds]);

  const paginatedTasks = useMemo(
    () => filteredSortedTasks.slice(0, visibleLimit),
    [filteredSortedTasks, visibleLimit]
  );

  const groupedTasks = useMemo(
    () =>
      groupTasksForWorkspace({
        tasks: paginatedTasks,
        groupMode,
        projects,
        todayStr: safeToday,
      }),
    [groupMode, paginatedTasks, projects, safeToday]
  );

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) || null,
    [selectedTaskId, tasks]
  );

  const bulkIds = useMemo(
    () => Object.keys(selectedBulkIds).filter((id) => selectedBulkIds[id]),
    [selectedBulkIds]
  );

  const calendarItems = useMemo<FloatingCalendarItem[]>(() => {
    const slotHours = [9, 11, 14, 16, 18];
    const taskItems: FloatingCalendarItem[] = filteredSortedTasks
      .filter((t) => Boolean(t.due_date || todayStr))
      .map((t, idx) => {
        const h = slotHours[idx % slotHours.length];
        return {
          id: t.id,
          kind: 'task',
          title: t.title,
          date: t.due_date || safeToday,
          hour: h,
          timeLabel: `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'} · ${t.priority}`,
          priority: t.priority,
          completed: t.status === 'done',
          tone: t.is_top_three
            ? 'yellow'
            : t.priority === 'urgent'
              ? 'rose'
              : t.priority === 'high'
                ? 'sky'
                : t.status === 'done'
                  ? 'mint'
                  : 'ivory',
        };
      });
    return [...gcal.googleFloatingItems, ...taskItems];
  }, [filteredSortedTasks, gcal.googleFloatingItems, safeToday, todayStr]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    setSavingTask(true);
    setError('');
    try {
      const subtasks = newTaskSubtasks
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          description: newTaskDesc.trim(),
          priority: newTaskPriority,
          due_date: newTaskDue || null,
          start_date: newTaskStart || null,
          project_id: newTaskProject || null,
          goal_id: newTaskGoal || null,
          subject_id: newTaskSubject || null,
          recurrence: newTaskRecurrence,
          estimated_minutes: newTaskEstMins ? Number(newTaskEstMins) : null,
          is_top_three: newTaskTopThree,
          subtasks,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not create task.');
        return;
      }
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskDue('');
      setNewTaskStart('');
      setNewTaskEstMins('');
      setNewTaskSubtasks('');
      setNewTaskTopThree(false);
      setTaskModalOpen(false);
      showToast({ title: 'Task created', tone: 'green', durationMs: 2000 });
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadAll();
    } finally {
      setSavingTask(false);
    }
  };

  const patchTask = async (id: string, body: Record<string, unknown>, trackUndo = false) => {
    const current = tasks.find((t) => t.id === id) || null;
    const isStatusToggle = 'status' in body && Object.keys(body).length === 1;
    const op = isStatusToggle ? 'toggle' : 'edit';
    const tracker = planTrackerRef.current;
    const beg = tracker.begin(id, op, current);
    if (!beg.accepted || !beg.snapshot) return;

    const optimisticPatch = { ...body } as Partial<Task>;
    if (body.status === 'done') {
      optimisticPatch.completed_at = new Date().toISOString();
    } else if (body.status && body.status !== 'done') {
      optimisticPatch.completed_at = null;
    }

    if (!('add_subtask' in body) && !('toggle_subtask_id' in body) && !('delete_subtask_id' in body)) {
      setTasks((prev) => applyOptimisticTaskPatch(prev, id, optimisticPatch));
    }

    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as {
        task?: Task;
        spawnedTask?: Task | null;
        error?: string;
      };
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(id, op, beg.seq);
        if (shouldRollback) setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
        setError(json.error || 'Could not update task.');
        return;
      }
      if (tracker.finishSuccess(id, op, beg.seq) && json.task) {
        setTasks((prev) => {
          const next = prev.map((t) => (t.id === id ? json.task! : t));
          return json.spawnedTask ? [json.spawnedTask, ...next] : next;
        });
        if (trackUndo && isStatusToggle && current) {
          setLastUndo({ taskId: id, prevStatus: current.status, title: current.title });
        }
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
      }
    } catch {
      const { shouldRollback } = tracker.finishError(id, op, beg.seq);
      if (shouldRollback) setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
      setError('Network error while updating task. Reverted.');
    }
  };

  const deleteTask = async (id: string) => {
    const current = tasks.find((t) => t.id === id) || null;
    const tracker = planTrackerRef.current;
    const beg = tracker.begin(id, 'delete', current);
    if (!beg.accepted || !beg.snapshot) return;

    let originalIdx = 0;
    setTasks((prev) => {
      originalIdx = Math.max(0, prev.findIndex((t) => t.id === id));
      return prev.filter((t) => t.id !== id);
    });
    if (selectedTaskId === id) setSelectedTaskId(null);

    try {
      const res = await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(id, 'delete', beg.seq);
        if (shouldRollback) setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIdx));
        setError('Could not delete task.');
        return;
      }
      tracker.finishSuccess(id, 'delete', beg.seq);
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    } catch {
      const { shouldRollback } = tracker.finishError(id, 'delete', beg.seq);
      if (shouldRollback) setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIdx));
      setError('Network error while deleting task. Restored.');
    }
  };

  const runBulkPatch = async (patch: Record<string, unknown>, label: string) => {
    if (bulkIds.length === 0) return;
    await Promise.all(
      bulkIds.map((id) =>
        fetch(`/api/tasks/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
      )
    );
    setSelectedBulkIds({});
    setSelectMode(false);
    showToast({ title: `${label} (${bulkIds.length})`, tone: 'green', durationMs: 2200 });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadAll();
  };

  const runBulkDelete = async () => {
    if (bulkIds.length === 0) return;
    await Promise.all(bulkIds.map((id) => fetch(`/api/tasks/${id}`, { method: 'DELETE' })));
    const deletedCount = bulkIds.length;
    setSelectedBulkIds({});
    setSelectMode(false);
    setConfirmBulkDelete(false);
    if (selectedTaskId && bulkIds.includes(selectedTaskId)) setSelectedTaskId(null);
    showToast({ title: `Deleted ${deletedCount} task(s)`, tone: 'neutral', durationMs: 2200 });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadAll();
  };

  // Projects / Goals handlers
  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newProjectName.trim(),
        category: newProjectCat.trim() || 'Venture',
        description: newProjectDesc.trim(),
        deadline: newProjectDeadline || null,
      }),
    });
    setNewProjectName('');
    setNewProjectDesc('');
    setNewProjectDeadline('');
    setProjectModalOpen(false);
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadAll();
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGoalTitle.trim()) return;
    await fetch('/api/goals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: newGoalTitle.trim(),
        category: newGoalCat.trim() || 'Personal',
        target_date: newGoalTargetDate || null,
        description: newGoalDesc.trim(),
      }),
    });
    setNewGoalTitle('');
    setNewGoalDesc('');
    setNewGoalTargetDate('');
    setGoalModalOpen(false);
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadAll();
  };

  const addMilestone = async (opts: { project_id?: string; goal_id?: string; title: string }) => {
    await fetch('/api/milestones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: opts.title,
        project_id: opts.project_id || null,
        goal_id: opts.goal_id || null,
      }),
    });
    await loadAll();
  };

  const toggleMilestone = async (m: Milestone) => {
    await fetch('/api/milestones', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: m.id, completed: !m.completed }),
    });
    await loadAll();
  };

  if (loading) return <LoadingCards count={4} />;

  const viewTitle =
    taskView === 'today'
      ? "Today's tasks"
      : taskView === 'week'
        ? 'This week'
        : taskView === 'overdue'
          ? 'Overdue tasks'
          : taskView === 'done'
            ? 'Completed history'
            : taskView === 'calendar'
              ? 'Calendar view'
              : 'Open tasks';

  const navViews: Array<{ id: TaskViewFilter; label: string; count?: number; icon: React.ReactNode }> = [
    { id: 'all', label: 'Open', count: counts.open, icon: <Folder className="h-4 w-4" /> },
    { id: 'today', label: 'Today', count: counts.today, icon: <Calendar className="h-4 w-4" /> },
    { id: 'week', label: 'This Week', count: counts.week, icon: <CalendarDays className="h-4 w-4" /> },
    { id: 'overdue', label: 'Overdue', count: counts.overdue, icon: <AlertCircle className="h-4 w-4" /> },
    { id: 'calendar', label: 'Calendar View', icon: <CalendarDays className="h-4 w-4" /> },
    { id: 'done', label: 'History (Done)', count: counts.done, icon: <History className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4 pb-8">
      {/* ==================== COMPACT HEADER ==================== */}
      <header className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <div className="arc-mono text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
              Workspace
            </div>
            <h1 className="font-editorial mt-0.5 text-3xl sm:text-[36px] font-medium tracking-tight leading-tight">
              Plan &amp; Execution
            </h1>
            <p className="text-xs text-[var(--arc-text-secondary)]">
              Organize the work. Move it forward.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (tab === 'projects') setProjectModalOpen(true);
              else if (tab === 'goals') setGoalModalOpen(true);
              else setTaskModalOpen(true);
            }}
            className="arc-spring-btn self-start sm:self-center inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-5 text-xs font-bold text-[#222222] shadow-[0_10px_22px_-10px_rgba(255,109,31,0.8)] cursor-pointer"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            {tab === 'projects' ? 'New Project' : tab === 'goals' ? 'New Goal' : 'New Task'}
          </button>
        </div>

        {/* Full-Width 3-Tab Switcher matching Reference */}
        <div
          role="tablist"
          aria-label="Workspace sections"
          className="grid grid-cols-3 gap-2 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/70 p-1"
        >
          {(
            [
              { id: 'tasks', label: 'Tasks', count: counts.open },
              { id: 'projects', label: 'Projects', count: projects.length },
              { id: 'goals', label: 'Goals', count: goals.length },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={cn(
                  'arc-spring-btn inline-flex h-9 items-center justify-center gap-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer',
                  active
                    ? 'bg-[var(--arc-accent)] text-[#222222] shadow-[0_6px_16px_-8px_rgba(255,109,31,0.85)]'
                    : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-bg)]/80 hover:text-[var(--arc-text)]'
                )}
              >
                <span>{item.label}</span>
                <span
                  className={cn(
                    'arc-mono rounded-full px-2 py-0.5 text-[10.5px] font-bold',
                    active
                      ? 'bg-[#fffaf0]/85 text-[#222222]'
                      : 'bg-[var(--arc-bg)] border border-[var(--arc-border)] text-[var(--arc-text-secondary)]'
                  )}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {isOffline && (
        <div className="rounded-xl border border-[var(--arc-warning)]/40 bg-[var(--arc-warning-soft)] px-3.5 py-2 text-xs text-[var(--arc-warning)]">
          You appear to be offline. Changes will fail gracefully until reconnected.
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-3.5 py-2 text-xs text-[var(--arc-danger)]">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="font-semibold underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {lastUndo && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-success)]/40 bg-[var(--arc-success-soft)] px-3.5 py-2 text-xs text-[var(--arc-text)]">
          <span className="truncate">
            Updated <strong>{lastUndo.title}</strong>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const target = lastUndo;
                setLastUndo(null);
                await patchTask(target.taskId, { status: target.prevStatus });
              }}
              className="rounded-full bg-[var(--arc-surface-elevated)] border border-[var(--arc-border-strong)] px-2.5 py-0.5 font-bold cursor-pointer"
            >
              Undo
            </button>
            <button type="button" onClick={() => setLastUndo(null)} className="text-[var(--arc-text-muted)] cursor-pointer">
              ×
            </button>
          </div>
        </div>
      )}

      {/* ==================== TASKS TAB (3-PANE WORKSPACE) ==================== */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT NAVIGATION RAIL */}
          <aside className="arc-bento-card lg:col-span-3 xl:col-span-2 p-3.5 space-y-4">
            <div className="space-y-1">
              <div className="arc-mono px-2 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-muted)]">
                Views
              </div>
              {navViews.map((v) => {
                const active = taskView === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setTaskView(v.id);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] font-bold'
                        : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-bg)]/80 hover:text-[var(--arc-text)]'
                    )}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 truncate">
                      {v.icon}
                      <span className="truncate">{v.label}</span>
                    </span>
                    {typeof v.count === 'number' && v.count > 0 && (
                      <span
                        className={cn(
                          'arc-mono text-[10.5px] shrink-0',
                          v.id === 'overdue' && !active ? 'text-[var(--arc-danger)] font-bold' : ''
                        )}
                      >
                        {v.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 border-t border-[var(--arc-border)]/70 pt-3">
              <div className="arc-mono px-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-muted)]">
                Workspaces
              </div>
              <Select
                aria-label="Filter by project workspace"
                value={taskProjectFilter}
                onChange={(e) => {
                  setTaskProjectFilter(e.target.value);
                  setVisibleLimit(PAGE_SIZE);
                }}
                className="min-h-[34px] text-xs"
              >
                <option value="all">All projects</option>
                <option value="__none__">No project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
              <button
                type="button"
                onClick={() => setProjectModalOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--arc-border-strong)] py-2 text-xs font-semibold text-[var(--arc-accent-text)] hover:border-[var(--arc-accent)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> New project
              </button>
            </div>
          </aside>

          {/* CENTER TASK WORKSPACE (expands cleanly when no task is selected!) */}
          <main
            className={cn(
              'min-w-0 space-y-3',
              selectedTask && taskView !== 'calendar'
                ? 'lg:col-span-9 xl:col-span-7'
                : 'lg:col-span-9 xl:col-span-10'
            )}
          >
            {taskView === 'calendar' ? (
              <div className="scroll-mt-24">
                <FloatingScheduleCalendar
                  items={calendarItems}
                  title="Tasks & Schedule Calendar"
                  defaultView="week"
                  syncState={gcal.syncState}
                  loading={gcal.calLoading}
                  onReschedule={async (item, newDate) => {
                    if (item.kind === 'google') {
                      gcal.requestGoogleReschedule(item, newDate);
                      return;
                    }
                    await patchTask(item.id, { due_date: newDate });
                  }}
                  onSelectItem={(item) => {
                    if (item.kind === 'google') {
                      gcal.selectGoogleItem(item);
                      return;
                    }
                    setSelectedTaskId(item.id);
                    setTaskView('all');
                  }}
                  onQuickAdd={(date) => {
                    setNewTaskDue(date);
                    setTaskModalOpen(true);
                  }}
                />
              </div>
            ) : (
              <div className="arc-bento-card p-4 space-y-3">
                {/* Center Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h2 className="font-editorial text-xl sm:text-2xl font-medium tracking-tight">
                    {viewTitle}
                    <span className="ml-2 arc-mono text-xs font-medium text-[var(--arc-text-muted)]">
                      ({filteredSortedTasks.length})
                    </span>
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label="Sort tasks"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as TaskSortMode)}
                      className="min-h-[34px] h-[34px] w-auto text-xs rounded-full py-0 pl-3 pr-7"
                    >
                      <option value="actionable">Actionable</option>
                      <option value="due_asc">Due date ↑</option>
                      <option value="due_desc">Due date ↓</option>
                      <option value="priority">Priority</option>
                      <option value="estimate">Estimate</option>
                      <option value="title">Title</option>
                    </Select>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectMode((v) => !v);
                        setSelectedBulkIds({});
                      }}
                      className={cn(
                        'h-[34px] rounded-full border px-3 text-[11px] font-semibold cursor-pointer transition-colors',
                        selectMode
                          ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                          : 'border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-secondary)]'
                      )}
                    >
                      {selectMode ? 'Cancel select' : 'Select'}
                    </button>

                    <div className="inline-flex rounded-full border border-[var(--arc-border)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setTaskLayout('list')}
                        aria-label="List view"
                        className={cn(
                          'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
                          taskLayout === 'list' ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                        )}
                      >
                        <List className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setTaskLayout('board')}
                        aria-label="Board view"
                        className={cn(
                          'inline-flex h-7 w-8 items-center justify-center rounded-full cursor-pointer',
                          taskLayout === 'board' ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                        )}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Filter Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="relative sm:col-span-5">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
                    <Input
                      value={taskSearch}
                      onChange={(e) => {
                        setTaskSearch(e.target.value);
                        setVisibleLimit(PAGE_SIZE);
                      }}
                      placeholder="Search tasks..."
                      className="pl-8 min-h-[34px] text-xs py-1 rounded-full"
                    />
                  </div>
                  <Select
                    aria-label="Filter by priority"
                    value={taskPriorityFilter}
                    onChange={(e) => {
                      setTaskPriorityFilter(e.target.value);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className="sm:col-span-2 min-h-[34px] text-xs rounded-full py-0"
                  >
                    <option value="all">All priorities</option>
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </Select>
                  <Select
                    aria-label="Filter by project"
                    value={taskProjectFilter}
                    onChange={(e) => {
                      setTaskProjectFilter(e.target.value);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className="sm:col-span-2 min-h-[34px] text-xs rounded-full py-0"
                  >
                    <option value="all">All projects</option>
                    <option value="__none__">No project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </Select>
                  <Select
                    aria-label="Group tasks by"
                    value={groupMode}
                    onChange={(e) => setGroupMode(e.target.value as TaskGroupMode)}
                    className="sm:col-span-3 min-h-[34px] text-xs rounded-full py-0"
                  >
                    <option value="due_date">Group by: Due date</option>
                    <option value="priority">Group by: Priority</option>
                    <option value="project">Group by: Project</option>
                    <option value="status">Group by: Status</option>
                    <option value="none">No grouping</option>
                  </Select>
                </div>

                {/* Bulk Action Bar */}
                {selectMode && bulkIds.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-3 py-2 text-xs">
                    <span className="font-bold text-[var(--arc-accent-text)]">
                      {bulkIds.length} selected
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" onClick={() => void runBulkPatch({ status: 'done' }, 'Marked done')}>
                        Done
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void runBulkPatch({ status: 'todo' }, 'Moved to To Do')}>
                        To Do
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void runBulkPatch({ due_date: safeToday }, 'Moved to Today')}>
                        Today
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void runBulkPatch({ due_date: addDaysToDateOnly(safeToday, 1) }, 'Moved to Tomorrow')}>
                        Tomorrow
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setConfirmBulkDelete(true)}>
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                  </div>
                )}

                {/* List OR Board Content */}
                {filteredSortedTasks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--arc-border)] py-12 text-center space-y-2.5">
                    <p className="text-sm font-semibold">No tasks match this view</p>
                    <p className="text-xs text-[var(--arc-text-muted)]">
                      Create a new task or adjust your filters.
                    </p>
                    <Button size="sm" onClick={() => setTaskModalOpen(true)}>
                      <Plus className="h-4 w-4" /> New Task
                    </Button>
                  </div>
                ) : taskLayout === 'board' ? (
                  <TaskBoardView
                    tasks={filteredSortedTasks}
                    selectedTaskId={selectedTaskId}
                    todayStr={safeToday}
                    onSelectTask={setSelectedTaskId}
                    onPatchTask={(id, body) => patchTask(id, body, true)}
                  />
                ) : (
                  <div className="space-y-3 overflow-x-auto">
                    {/* Table Column Header */}
                    <div className="hidden md:grid grid-cols-12 items-center gap-2 px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)] border-b border-[var(--arc-border)]/70">
                      <span className="col-span-5">Task</span>
                      <span className="col-span-2">Priority</span>
                      <span className="col-span-1">Due</span>
                      <span className="col-span-1">Est.</span>
                      <span className="col-span-2">State</span>
                      <span className="col-span-1 text-right">Pin</span>
                    </div>

                    {groupedTasks.map((group) => {
                      const collapsed = Boolean(collapsedGroups[group.key]);
                      return (
                        <div key={group.key} className="space-y-1">
                          {groupMode !== 'none' && (
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedGroups((prev) => ({ ...prev, [group.key]: !collapsed }))
                              }
                              aria-expanded={!collapsed}
                              className={cn(
                                'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-bold cursor-pointer transition-colors',
                                group.tone === 'danger'
                                  ? 'bg-[var(--arc-danger-soft)] text-[var(--arc-danger)]'
                                  : group.tone === 'accent'
                                    ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                                    : 'bg-[var(--arc-bg)]/75 text-[var(--arc-text-secondary)]'
                              )}
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <Calendar className="h-3.5 w-3.5" />
                                {group.label}
                                <span className="arc-mono text-[10px] opacity-75">({group.tasks.length})</span>
                              </span>
                              <ChevronDown
                                className={cn('h-3.5 w-3.5 transition-transform duration-200', collapsed && '-rotate-90')}
                              />
                            </button>
                          )}

                          {!collapsed && (
                            <div className="divide-y divide-[var(--arc-border)]/50">
                              {group.tasks.map((task) => {
                                const meta = extractTaskDisplayMeta(task, subjects);
                                const isSelected = selectedTaskId === task.id;
                                const isOverdue = Boolean(
                                  task.due_date && task.due_date < safeToday && task.status !== 'done'
                                );
                                const isChecked = Boolean(selectedBulkIds[task.id]);

                                return (
                                  <div
                                    key={task.id}
                                    onClick={() => {
                                      if (selectMode) {
                                        setSelectedBulkIds((prev) => ({ ...prev, [task.id]: !isChecked }));
                                      } else {
                                        setSelectedTaskId(task.id);
                                      }
                                    }}
                                    className={cn(
                                      'grid grid-cols-1 md:grid-cols-12 items-center gap-2 rounded-xl px-3 py-2.5 text-xs cursor-pointer transition-all',
                                      isSelected
                                        ? 'bg-[var(--arc-accent-soft)]/70 ring-1 ring-[var(--arc-accent)]/55'
                                        : 'hover:bg-[var(--arc-bg)]/70'
                                    )}
                                  >
                                    {/* Checkbox + Title + Source Chip */}
                                    <div className="md:col-span-5 flex items-center gap-2.5 min-w-0">
                                      {selectMode ? (
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          onChange={(e) => {
                                            e.stopPropagation();
                                            setSelectedBulkIds((prev) => ({
                                              ...prev,
                                              [task.id]: e.target.checked,
                                            }));
                                          }}
                                          onClick={(e) => e.stopPropagation()}
                                          aria-label={`Select ${task.title}`}
                                          className="h-4 w-4 accent-[#FF6D1F] shrink-0"
                                        />
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void patchTask(
                                              task.id,
                                              { status: task.status === 'done' ? 'todo' : 'done' },
                                              true
                                            );
                                          }}
                                          aria-label={task.status === 'done' ? 'Reopen task' : 'Complete task'}
                                          className="shrink-0 cursor-pointer"
                                        >
                                          {task.status === 'done' ? (
                                            <CheckCircle2 className="h-4.5 w-4.5 text-[var(--arc-success)] arc-check-pop" />
                                          ) : (
                                            <Circle className="h-4.5 w-4.5 text-[var(--arc-text-muted)] hover:text-[var(--arc-accent)]" />
                                          )}
                                        </button>
                                      )}

                                      <div className="min-w-0 flex-1">
                                        <div
                                          className={cn(
                                            'font-medium truncate',
                                            task.status === 'done' && 'line-through text-[var(--arc-text-muted)]'
                                          )}
                                        >
                                          {task.title}
                                        </div>
                                        {(meta.subjectName || meta.sourceLabel) && (
                                          <div className="flex flex-wrap gap-1 mt-0.5 md:hidden">
                                            {meta.subjectName && (
                                              <span className="text-[10px] text-[var(--arc-text-muted)]">
                                                {meta.subjectName}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    {/* Priority Pill */}
                                    <div className="md:col-span-2 flex items-center gap-1.5">
                                      <span
                                        className={cn(
                                          'inline-flex rounded-full px-2.5 py-0.5 text-[10.5px] font-bold lowercase',
                                          priorityChipClass(task.priority)
                                        )}
                                      >
                                        {task.priority}
                                      </span>
                                      {meta.subjectName && (
                                        <span
                                          className="hidden xl:inline-flex rounded-full px-1.5 py-0.5 text-[9.5px] font-medium truncate max-w-[68px]"
                                          style={{
                                            backgroundColor: meta.subjectColor
                                              ? `${meta.subjectColor}22`
                                              : 'var(--arc-surface-muted)',
                                          }}
                                          title={meta.subjectName}
                                        >
                                          {meta.subjectName}
                                        </span>
                                      )}
                                    </div>

                                    {/* Due Date */}
                                    <div
                                      className={cn(
                                        'md:col-span-1 arc-mono text-[11px] truncate',
                                        isOverdue
                                          ? 'text-[var(--arc-danger)] font-bold'
                                          : 'text-[var(--arc-text-secondary)]'
                                      )}
                                    >
                                      {formatTaskShortDate(task.due_date, safeToday)}
                                    </div>

                                    {/* Estimate */}
                                    <div className="md:col-span-1 arc-mono text-[11px] text-[var(--arc-text-muted)]">
                                      {task.estimated_minutes ? `${task.estimated_minutes}m` : '—'}
                                    </div>

                                    {/* Status Selector */}
                                    <div className="md:col-span-2" onClick={(e) => e.stopPropagation()}>
                                      <Select
                                        aria-label={`State for ${task.title}`}
                                        value={task.status}
                                        onChange={(e) =>
                                          void patchTask(task.id, { status: e.target.value as TaskStatus }, true)
                                        }
                                        className="h-7 min-h-[28px] rounded-full py-0 pl-2.5 pr-6 text-[11px]"
                                      >
                                        <option value="todo">To Do</option>
                                        <option value="in_progress">In Progress</option>
                                        <option value="done">Done</option>
                                      </Select>
                                    </div>

                                    {/* Star */}
                                    <div className="md:col-span-1 flex md:justify-end">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void patchTask(task.id, { is_top_three: !task.is_top_three });
                                        }}
                                        aria-label={task.is_top_three ? 'Unstar task' : 'Star task'}
                                        className="p-1 cursor-pointer"
                                      >
                                        <Star
                                          className={cn(
                                            'h-4 w-4 transition-colors',
                                            task.is_top_three
                                              ? 'fill-[var(--arc-accent)] text-[var(--arc-accent)]'
                                              : 'text-[var(--arc-border-strong)] hover:text-[var(--arc-accent)]'
                                          )}
                                        />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Backlog Pagination Bar */}
                    {filteredSortedTasks.length > visibleLimit && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--arc-border)] pt-3 px-2 text-xs text-[var(--arc-text-muted)]">
                        <span>
                          Showing {paginatedTasks.length} of {filteredSortedTasks.length} tasks
                        </span>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}
                          >
                            Show {Math.min(PAGE_SIZE, filteredSortedTasks.length - visibleLimit)} more
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setVisibleLimit(filteredSortedTasks.length)}
                          >
                            Show all
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </main>

          {/* RIGHT COLLAPSIBLE TASK DETAIL PANEL (Desktop Rail) */}
          {selectedTask && taskView !== 'calendar' && (
            <aside className="hidden xl:block xl:col-span-3 sticky top-24">
              <TaskDetailPanel
                key={selectedTask.id}
                task={selectedTask}
                projects={projects}
                subjects={subjects}
                todayStr={safeToday}
                onClose={() => setSelectedTaskId(null)}
                onPatchTask={(id, body) => patchTask(id, body, true)}
                onDeleteTask={deleteTask}
              />
            </aside>
          )}
        </div>
      )}

      {/* Mobile / Tablet Task Detail Drawer Modal */}
      {selectedTask && taskView !== 'calendar' && tab === 'tasks' && (
        <div
          className="xl:hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-2 sm:p-4"
          onClick={() => setSelectedTaskId(null)}
        >
          <div
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <TaskDetailPanel
              key={selectedTask.id}
              task={selectedTask}
              projects={projects}
              subjects={subjects}
              todayStr={safeToday}
              onClose={() => setSelectedTaskId(null)}
              onPatchTask={(id, body) => patchTask(id, body, true)}
              onDeleteTask={deleteTask}
            />
          </div>
        </div>
      )}

      {/* ==================== PROJECTS TAB ==================== */}
      {tab === 'projects' && (
        <ProjectsView
          projects={projects}
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          onCreateProject={() => setProjectModalOpen(true)}
          onLoadStarters={async () => {
            await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'load_starters' }),
            });
            window.dispatchEvent(new CustomEvent('arc:data-updated'));
            await loadAll();
          }}
          onAddMilestone={(opts) => addMilestone(opts)}
          onToggleMilestone={toggleMilestone}
          onAddDocument={async (projectId, name, url) => {
            await fetch(`/api/projects/${projectId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ add_document: { name, url } }),
            });
            await loadAll();
          }}
          onDeleteProject={async (projectId) => {
            await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
            setSelectedProjectId(null);
            window.dispatchEvent(new CustomEvent('arc:data-updated'));
            await loadAll();
          }}
        />
      )}

      {/* ==================== GOALS TAB ==================== */}
      {tab === 'goals' && (
        <GoalsView
          goals={goals}
          tasks={tasks}
          todayStr={safeToday}
          onCreateGoal={() => setGoalModalOpen(true)}
          onAddMilestone={(opts) => addMilestone(opts)}
          onToggleMilestone={toggleMilestone}
          onDeleteGoal={async (goalId) => {
            await fetch(`/api/goals/${goalId}`, { method: 'DELETE' });
            window.dispatchEvent(new CustomEvent('arc:data-updated'));
            await loadAll();
          }}
        />
      )}

      {/* ==================== MODALS ==================== */}
      <Modal open={taskModalOpen} onClose={() => setTaskModalOpen(false)} title="New Task">
        <form onSubmit={(e) => void handleCreateTask(e)} className="space-y-3">
          <Input
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="Task title"
            required
          />
          <Textarea
            value={newTaskDesc}
            onChange={(e) => setNewTaskDesc(e.target.value)}
            placeholder="Notes / description..."
            rows={2}
          />
          <div className="grid grid-cols-2 gap-2.5">
            <Select
              value={newTaskPriority}
              onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
            <Input
              type="number"
              min={1}
              value={newTaskEstMins}
              onChange={(e) => setNewTaskEstMins(e.target.value)}
              placeholder="Est. minutes"
            />
            <Input
              type="date"
              value={newTaskDue}
              onChange={(e) => setNewTaskDue(e.target.value)}
              aria-label="Due date"
            />
            <Input
              type="date"
              value={newTaskStart}
              onChange={(e) => setNewTaskStart(e.target.value)}
              aria-label="Start date"
            />
            <Select value={newTaskProject} onChange={(e) => setNewTaskProject(e.target.value)}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            <Select value={newTaskGoal} onChange={(e) => setNewTaskGoal(e.target.value)}>
              <option value="">No goal</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>{g.title}</option>
              ))}
            </Select>
            <Select value={newTaskSubject} onChange={(e) => setNewTaskSubject(e.target.value)}>
              <option value="">No subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
            <Select
              value={newTaskRecurrence}
              onChange={(e) => setNewTaskRecurrence(e.target.value as TaskRecurrence)}
            >
              <option value="none">No repeat</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </Select>
          </div>
          <Textarea
            value={newTaskSubtasks}
            onChange={(e) => setNewTaskSubtasks(e.target.value)}
            placeholder="Subtasks (one per line)"
            rows={2}
          />
          <label className="inline-flex items-center gap-2 text-xs text-[var(--arc-text-secondary)]">
            <input
              type="checkbox"
              checked={newTaskTopThree}
              onChange={(e) => setNewTaskTopThree(e.target.checked)}
              className="accent-[#FF6D1F]"
            />
            Pin to Daily Top 3 / Starred
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTaskModalOpen(false)}>Cancel</Button>
            <Button type="submit" loading={savingTask}>Create Task</Button>
          </div>
        </form>
      </Modal>

      <Modal open={projectModalOpen} onClose={() => setProjectModalOpen(false)} title="New Project">
        <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-3">
          <Input value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} placeholder="Project name" required />
          <div className="grid grid-cols-2 gap-2.5">
            <Input value={newProjectCat} onChange={(e) => setNewProjectCat(e.target.value)} placeholder="Category" />
            <Input type="date" value={newProjectDeadline} onChange={(e) => setNewProjectDeadline(e.target.value)} />
          </div>
          <Textarea value={newProjectDesc} onChange={(e) => setNewProjectDesc(e.target.value)} placeholder="Scope / notes" rows={3} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setProjectModalOpen(false)}>Cancel</Button>
            <Button type="submit">Create Project</Button>
          </div>
        </form>
      </Modal>

      <Modal open={goalModalOpen} onClose={() => setGoalModalOpen(false)} title="New Goal">
        <form onSubmit={(e) => void handleCreateGoal(e)} className="space-y-3">
          <Input value={newGoalTitle} onChange={(e) => setNewGoalTitle(e.target.value)} placeholder="Goal title" required />
          <div className="grid grid-cols-2 gap-2.5">
            <Input value={newGoalCat} onChange={(e) => setNewGoalCat(e.target.value)} placeholder="Category" />
            <Input type="date" value={newGoalTargetDate} onChange={(e) => setNewGoalTargetDate(e.target.value)} />
          </div>
          <Textarea value={newGoalDesc} onChange={(e) => setNewGoalDesc(e.target.value)} placeholder="Outcome notes" rows={3} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGoalModalOpen(false)}>Cancel</Button>
            <Button type="submit">Create Goal</Button>
          </div>
        </form>
      </Modal>

      <Modal open={confirmBulkDelete} onClose={() => setConfirmBulkDelete(false)} title="Delete selected tasks?">
        <div className="space-y-4">
          <p className="text-xs text-[var(--arc-text-secondary)]">
            Permanently delete <strong>{bulkIds.length}</strong> selected task(s)? This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmBulkDelete(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => void runBulkDelete()}>Confirm Delete</Button>
          </div>
        </div>
      </Modal>

      <GoogleCalendarModals
        selectedEvent={gcal.selectedGoogleEvent}
        onCloseDetail={() => gcal.setSelectedGoogleEvent(null)}
        draft={gcal.googleDraft}
        onUpdateDraft={gcal.setGoogleDraft}
        deleteTarget={gcal.deleteGoogleTarget}
        onRequestDelete={(ev) => gcal.setDeleteGoogleTarget(ev)}
        onCloseDelete={() => gcal.setDeleteGoogleTarget(null)}
        calendars={gcal.calendars}
        writeGranted={gcal.writeGranted}
        timeZone={gcal.timeZone}
        onSuccess={gcal.loadGoogleCalendar}
        onError={(msg) => setError(msg)}
      />
    </div>
  );
}

export default function PlanPage() {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <PlanPageInner />
    </Suspense>
  );
}
