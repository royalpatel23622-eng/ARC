'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  Circle,
  Columns3,
  FileText,
  Flag,
  FolderKanban,
  List,
  Plus,
  Sparkles,
  Star,
  Target,
  Trash2,
} from 'lucide-react';
import {
  FloatingScheduleCalendar,
  type FloatingCalendarItem,
} from '@/components/calendar/FloatingScheduleCalendar';
import { GoogleCalendarModals } from '@/components/calendar/GoogleCalendarModals';
import { useGoogleCalendarData } from '@/components/calendar/useGoogleCalendarData';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LoadingCards,
  Modal,
  Select,
  Textarea,
} from '@/components/ui/Primitives';
import { formatCurrency, getTodayDateStr, getWeekBounds } from '@/lib/domain/calculations';
import {
  applyOptimisticTaskPatch,
  restoreTaskSnapshot,
  TaskMutationTracker,
} from '@/lib/domain/task-optimistic';
import type {
  Goal,
  Milestone,
  Project,
  ProjectDocument,
  Subject,
  Task,
  TaskPriority,
  TaskRecurrence,
  TaskStatus,
} from '@/lib/types';

type PlanTab = 'tasks' | 'projects' | 'goals';
type TaskViewFilter = 'today' | 'week' | 'overdue' | 'all' | 'done' | 'calendar';

interface EnrichedProject extends Project {
  progress: {
    percent: number;
    completedMilestones: number;
    totalMilestones: number;
    completedTasks: number;
    totalTasks: number;
  };
  milestones: Milestone[];
  documents: ProjectDocument[];
  finance: { totalIncome: number; totalExpense: number };
}

interface EnrichedGoal extends Goal {
  progress: number;
  milestones: Milestone[];
  linkedTasksCount: number;
}

function PlanPageInner() {
  const searchParams = useSearchParams();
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

  // Task filters & modal
  const [taskFilter, setTaskFilter] = useState<TaskViewFilter>('all');
  const [taskSearch, setTaskSearch] = useState('');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('all');
  const [taskProjectFilter, setTaskProjectFilter] = useState('all');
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
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>({});

  // Projects state
  const [projectView, setProjectView] = useState<'list' | 'kanban'>('list');
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectCat, setNewProjectCat] = useState('Venture');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [newProjectDeadline, setNewProjectDeadline] = useState('');
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [docName, setDocName] = useState('');
  const [docUrl, setDocUrl] = useState('');

  // Goals state
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalCat, setNewGoalCat] = useState('Personal');
  const [newGoalTargetDate, setNewGoalTargetDate] = useState('');
  const [newGoalDesc, setNewGoalDesc] = useState('');
  const [goalMilestoneDrafts, setGoalMilestoneDrafts] = useState<Record<string, string>>({});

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
        sRes.ok ? (sRes.json() as Promise<{ subjects: Subject[] }>) : Promise.resolve({ subjects: [] }),
      ]);
      setTasks(tJson.tasks || []);
      setProjects(pJson.projects || []);
      setGoals(gJson.goals || []);
      setSubjects(sJson.subjects || []);
      setError('');
    } catch {
      setError('Network error loading Plan workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTodayStr(getTodayDateStr());
      void loadAll();
    }, 0);
    const onUpdated = () => void loadAll();
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, [loadAll]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskFilter === 'done') {
        if (t.status !== 'done') return false;
      } else {
        if (taskFilter !== 'all' && t.status === 'done') return false;
        if (taskFilter === 'today' && t.due_date !== todayStr) return false;
        if (
          taskFilter === 'week' &&
          (!t.due_date || t.due_date < weekBounds.start || t.due_date > weekBounds.end)
        )
          return false;
        if (taskFilter === 'overdue' && (!t.due_date || t.due_date >= todayStr)) return false;
      }
      if (taskPriorityFilter !== 'all' && t.priority !== taskPriorityFilter) return false;
      if (taskProjectFilter !== 'all' && t.project_id !== taskProjectFilter) return false;
      if (taskSearch.trim()) {
        const q = taskSearch.toLowerCase();
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.description.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    tasks,
    taskFilter,
    taskPriorityFilter,
    taskProjectFilter,
    taskSearch,
    todayStr,
    weekBounds,
  ]);

  const calendarItems = useMemo<FloatingCalendarItem[]>(() => {
    const slotHours = [9, 11, 14, 16, 18];
    const taskItems: FloatingCalendarItem[] = filteredTasks
      .filter((t) => Boolean(t.due_date || todayStr))
      .map((t, idx) => {
        const h = slotHours[idx % slotHours.length];
        return {
          id: t.id,
          kind: 'task',
          title: t.title,
          date: t.due_date || todayStr,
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
  }, [filteredTasks, gcal.googleFloatingItems, todayStr]);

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
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      await loadAll();
    } finally {
      setSavingTask(false);
    }
  };

  const patchTask = async (id: string, body: Record<string, unknown>) => {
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

    // Immediate optimistic update for status toggles & direct field patches
    if (!('add_subtask' in body) && !('toggle_subtask_id' in body) && !('delete_subtask_id' in body)) {
      setTasks((prev) => applyOptimisticTaskPatch(prev, id, optimisticPatch));
    }

    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { task?: Task; spawnedTask?: Task | null; error?: string };
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(id, op, beg.seq);
        if (shouldRollback) {
          setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
        }
        setError(json.error || 'Could not update task.');
        return;
      }
      if (tracker.finishSuccess(id, op, beg.seq) && json.task) {
        setTasks((prev) => {
          const next = prev.map((t) => (t.id === id ? json.task! : t));
          return json.spawnedTask ? [json.spawnedTask, ...next] : next;
        });
      }
    } catch {
      const { shouldRollback } = tracker.finishError(id, op, beg.seq);
      if (shouldRollback) {
        setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
      }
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

    try {
      const res = await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(id, 'delete', beg.seq);
        if (shouldRollback) {
          setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIdx));
        }
        setError('Could not delete task.');
        return;
      }
      tracker.finishSuccess(id, 'delete', beg.seq);
    } catch {
      const { shouldRollback } = tracker.finishError(id, 'delete', beg.seq);
      if (shouldRollback) {
        setTasks((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIdx));
      }
      setError('Network error while deleting task. Restored.');
    }
  };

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

  const loadStarterProjects = async () => {
    await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'load_starters' }),
    });
    window.dispatchEvent(new CustomEvent('arc:data-updated'));
    await loadAll();
  };

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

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
    if (!opts.title.trim()) return;
    await fetch('/api/milestones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: opts.title.trim(),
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

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Plan & Execution</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Central task manager, project workspaces, and milestone-linked goals.
          </p>
        </div>
        <div className="flex gap-2">
          {tab === 'tasks' && (
            <Button onClick={() => setTaskModalOpen(true)}>
              <Plus className="h-4 w-4" /> New Task
            </Button>
          )}
          {tab === 'projects' && (
            <Button onClick={() => setProjectModalOpen(true)}>
              <Plus className="h-4 w-4" /> New Project
            </Button>
          )}
          {tab === 'goals' && (
            <Button onClick={() => setGoalModalOpen(true)}>
              <Plus className="h-4 w-4" /> New Goal
            </Button>
          )}
        </div>
      </div>

      {/* Segment Switcher */}
      <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-surface)] backdrop-blur-lg p-1.5 shadow-xs">
        {(
          [
            { id: 'tasks', label: `Tasks (${tasks.filter((t) => t.status !== 'done').length})` },
            { id: 'projects', label: `Projects (${projects.length})` },
            { id: 'goals', label: `Goals (${goals.length})` },
          ] as Array<{ id: PlanTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-medium transition-all duration-200 cursor-pointer ${
              tab === item.id
                ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-4 py-2.5 text-xs text-[var(--arc-danger)]">
          {error}
        </div>
      )}

      {/* ==================== TASKS TAB ==================== */}
      {tab === 'tasks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'all', label: 'Open' },
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'This Week' },
                { id: 'overdue', label: 'Overdue' },
                { id: 'calendar', label: 'Calendar View' },
                { id: 'done', label: 'History (Done)' },
              ] as Array<{ id: TaskViewFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTaskFilter(f.id)}
                className={`min-h-[38px] rounded-xl px-3.5 text-xs font-medium border cursor-pointer ${
                  taskFilter === f.id
                    ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                    : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-secondary)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <Input
              value={taskSearch}
              onChange={(e) => setTaskSearch(e.target.value)}
              placeholder="Search tasks..."
            />
            <Select
              value={taskPriorityFilter}
              onChange={(e) => setTaskPriorityFilter(e.target.value)}
            >
              <option value="all">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
            <Select
              value={taskProjectFilter}
              onChange={(e) => setTaskProjectFilter(e.target.value)}
            >
              <option value="all">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>

          {taskFilter === 'calendar' ? (
            <FloatingScheduleCalendar
              items={calendarItems}
              title="Task & Google Calendar Schedule"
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
                const match = tasks.find((t) => t.id === item.id);
                if (match) {
                  void patchTask(match.id, {
                    status: match.status === 'done' ? 'todo' : 'done',
                  });
                }
              }}
              onQuickAdd={(date) => {
                setNewTaskDue(date);
                setTaskModalOpen(true);
              }}
            />
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title="No matching tasks"
              description="Create a task with due dates, subtasks, and project or study links."
              action={
                <Button size="sm" onClick={() => setTaskModalOpen(true)}>
                  Add Task
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((task) => {
                const proj = projects.find((p) => p.id === task.project_id);
                return (
                  <Card key={task.id} className="space-y-3">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void patchTask(task.id, {
                            status: task.status === 'done' ? 'todo' : 'done',
                          })
                        }
                        aria-label={`Toggle ${task.title}`}
                        className="mt-0.5 text-[var(--arc-accent-text)] cursor-pointer shrink-0"
                      >
                        {task.status === 'done' ? (
                          <CheckCircle2 className="h-5 w-5" />
                        ) : (
                          <Circle className="h-5 w-5" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-semibold ${
                              task.status === 'done' ? 'line-through opacity-60' : ''
                            }`}
                          >
                            {task.title}
                          </span>
                          <Badge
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
                          {task.recurrence !== 'none' && (
                            <Badge tone="blue">{task.recurrence}</Badge>
                          )}
                          {proj && <Badge tone="neutral">{proj.name}</Badge>}
                          {task.description?.includes('[ARC Source') && (
                            <Badge tone="accent">Auto-attributed</Badge>
                          )}
                        </div>

                        {task.description && (
                          <p className="mt-1 text-xs text-[var(--arc-text-muted)]">
                            {task.description}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[var(--arc-text-muted)]">
                          {task.due_date && (
                            <span
                              className={
                                task.due_date < todayStr && task.status !== 'done'
                                  ? 'text-[var(--arc-danger)] font-medium'
                                  : ''
                              }
                            >
                              Due {task.due_date}
                            </span>
                          )}
                          {task.estimated_minutes && <span>Est {task.estimated_minutes}m</span>}
                          <Select
                            aria-label="Task status"
                            value={task.status}
                            onChange={(e) =>
                              void patchTask(task.id, {
                                status: e.target.value as TaskStatus,
                              })
                            }
                            className="min-h-[34px] w-auto py-1 px-2 text-xs"
                          >
                            <option value="todo">To Do</option>
                            <option value="in_progress">In Progress</option>
                            <option value="done">Done</option>
                          </Select>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void patchTask(task.id, { is_top_three: !task.is_top_three })
                          }
                          aria-label="Pin to Top 3"
                          className={`flex h-9 w-9 items-center justify-center rounded-md cursor-pointer ${
                            task.is_top_three
                              ? 'text-[var(--arc-warning)] bg-[var(--arc-warning-soft)]'
                              : 'text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)]'
                          }`}
                        >
                          <Star className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteTask(task.id)}
                          aria-label="Delete task"
                          className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] hover:bg-[var(--arc-danger-soft)] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Subtasks */}
                    {(task.subtasks?.length || 0) > 0 && (
                      <div className="pl-8 space-y-1.5 border-t border-[var(--arc-border)] pt-2">
                        {task.subtasks?.map((sub) => (
                          <div key={sub.id} className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                void patchTask(task.id, { toggle_subtask_id: sub.id })
                              }
                              className="text-[var(--arc-accent-text)] cursor-pointer"
                            >
                              {sub.completed ? (
                                <CheckCircle2 className="h-4 w-4" />
                              ) : (
                                <Circle className="h-4 w-4" />
                              )}
                            </button>
                            <span className={sub.completed ? 'line-through opacity-60' : ''}>
                              {sub.title}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="pl-8 flex gap-2">
                      <Input
                        value={subtaskDrafts[task.id] || ''}
                        onChange={(e) =>
                          setSubtaskDrafts((prev) => ({
                            ...prev,
                            [task.id]: e.target.value,
                          }))
                        }
                        placeholder="Add subtask..."
                        className="min-h-[36px] text-xs"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const title = subtaskDrafts[task.id]?.trim();
                          if (!title) return;
                          setSubtaskDrafts((prev) => ({ ...prev, [task.id]: '' }));
                          await patchTask(task.id, { add_subtask: title });
                        }}
                      >
                        Add
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== PROJECTS TAB ==================== */}
      {tab === 'projects' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={projectView === 'list' ? 'primary' : 'secondary'}
                onClick={() => setProjectView('list')}
              >
                <List className="h-4 w-4" /> List
              </Button>
              <Button
                size="sm"
                variant={projectView === 'kanban' ? 'primary' : 'secondary'}
                onClick={() => setProjectView('kanban')}
              >
                <Columns3 className="h-4 w-4" /> Kanban
              </Button>
            </div>
            {projects.length === 0 && (
              <Button size="sm" variant="secondary" onClick={() => void loadStarterProjects()}>
                <Sparkles className="h-4 w-4" /> Load Starter Workspaces
              </Button>
            )}
          </div>

          {projects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="h-5 w-5" />}
              title="No project workspaces yet"
              description="Start with LeadSense, Startup Diaries, Personal Development, Future Ventures — or create your own."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" onClick={() => void loadStarterProjects()}>
                    Load Suggested Workspaces
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setProjectModalOpen(true)}
                  >
                    Create Custom Project
                  </Button>
                </div>
              }
            />
          ) : projectView === 'list' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {projects.map((p) => (
                <Card key={p.id} className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: p.color }}
                        />
                        <h3 className="text-base font-semibold">{p.name}</h3>
                      </div>
                      <p className="mt-1 text-xs text-[var(--arc-text-muted)]">
                        {p.category} · {p.status.replace('_', ' ')}
                        {p.deadline ? ` · Due ${p.deadline}` : ''}
                      </p>
                    </div>
                    <Badge tone="blue">{p.progress.percent}%</Badge>
                  </div>

                  {p.description && (
                    <p className="text-xs text-[var(--arc-text-muted)]">{p.description}</p>
                  )}

                  <div className="arc-hatched-track h-2.5 w-full overflow-hidden rounded">
                    <div
                      className="h-full rounded-[2px] bg-[var(--arc-accent)]"
                      style={{ width: `${p.progress.percent}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
                    <span>
                      {p.progress.completedMilestones}/{p.progress.totalMilestones} milestones ·{' '}
                      {p.progress.completedTasks}/{p.progress.totalTasks} tasks
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelectedProjectId(p.id)}
                    >
                      Open Workspace
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {(['planning', 'active', 'on_hold', 'completed'] as const).map((col) => {
                const colItems = projects.filter((p) => p.status === col);
                return (
                  <Card key={col} className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide">
                        {col.replace('_', ' ')}
                      </span>
                      <Badge tone="neutral">{colItems.length}</Badge>
                    </div>
                    <div className="space-y-2">
                      {colItems.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-xl border border-[var(--arc-border)] p-3 space-y-2"
                        >
                          <div className="text-sm font-semibold">{p.name}</div>
                          <div className="text-[11px] text-[var(--arc-text-muted)]">
                            Progress {p.progress.percent}%
                          </div>
                          <Select
                            value={p.status}
                            onChange={async (e) => {
                              await fetch(`/api/projects/${p.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ status: e.target.value }),
                              });
                              await loadAll();
                            }}
                            className="min-h-[34px] text-xs py-1"
                          >
                            <option value="planning">Planning</option>
                            <option value="active">Active</option>
                            <option value="on_hold">On Hold</option>
                            <option value="completed">Completed</option>
                          </Select>
                        </div>
                      ))}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== GOALS TAB ==================== */}
      {tab === 'goals' && (
        <div className="space-y-4">
          {goals.length === 0 ? (
            <EmptyState
              icon={<Target className="h-5 w-5" />}
              title="No goals configured"
              description="Define long-term goals and attach milestones and tasks to track real progress."
              action={
                <Button size="sm" onClick={() => setGoalModalOpen(true)}>
                  Create First Goal
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {goals.map((g) => (
                <Card key={g.id} className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">{g.title}</h3>
                      <p className="text-xs text-[var(--arc-text-muted)]">
                        {g.category} · {g.status}
                        {g.target_date ? ` · Target ${g.target_date}` : ''}
                      </p>
                    </div>
                    <Badge tone="blue">{g.progress}%</Badge>
                  </div>
                  {g.description && (
                    <p className="text-xs text-[var(--arc-text-muted)]">{g.description}</p>
                  )}
                  <div className="arc-hatched-track h-2.5 w-full overflow-hidden rounded">
                    <div
                      className="h-full rounded-[2px] bg-[var(--arc-success)]"
                      style={{ width: `${g.progress}%` }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    {g.milestones.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void toggleMilestone(m)}
                        className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-[var(--arc-surface-muted)] cursor-pointer"
                      >
                        {m.completed ? (
                          <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" />
                        ) : (
                          <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                        )}
                        <span className={m.completed ? 'line-through opacity-60' : ''}>
                          {m.title}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={goalMilestoneDrafts[g.id] || ''}
                      onChange={(e) =>
                        setGoalMilestoneDrafts((prev) => ({
                          ...prev,
                          [g.id]: e.target.value,
                        }))
                      }
                      placeholder="Add milestone..."
                      className="min-h-[38px] text-xs"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const title = goalMilestoneDrafts[g.id] || '';
                        if (!title.trim()) return;
                        setGoalMilestoneDrafts((prev) => ({ ...prev, [g.id]: '' }));
                        await addMilestone({ goal_id: g.id, title });
                      }}
                    >
                      Add
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await fetch(`/api/goals/${g.id}`, { method: 'DELETE' });
                        await loadAll();
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--arc-danger)]" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* New Task Modal */}
      <Modal
        open={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        title="Create Task"
      >
        <form onSubmit={handleCreateTask} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium">Title</label>
            <Input
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="What needs to be done?"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Description</label>
            <Textarea
              rows={2}
              value={newTaskDesc}
              onChange={(e) => setNewTaskDesc(e.target.value)}
              placeholder="Optional context..."
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Priority</label>
              <Select
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Recurrence</label>
              <Select
                value={newTaskRecurrence}
                onChange={(e) => setNewTaskRecurrence(e.target.value as TaskRecurrence)}
              >
                <option value="none">None</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Start Date</label>
              <Input
                type="date"
                value={newTaskStart}
                onChange={(e) => setNewTaskStart(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Due Date</label>
              <Input
                type="date"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Project</label>
              <Select
                value={newTaskProject}
                onChange={(e) => setNewTaskProject(e.target.value)}
              >
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Goal</label>
              <Select
                value={newTaskGoal}
                onChange={(e) => setNewTaskGoal(e.target.value)}
              >
                <option value="">None</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Subject</label>
              <Select
                value={newTaskSubject}
                onChange={(e) => setNewTaskSubject(e.target.value)}
              >
                <option value="">None</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <label className="mb-1 block text-xs font-medium">Estimated Minutes</label>
              <Input
                type="number"
                inputMode="numeric"
                min="1"
                value={newTaskEstMins}
                onChange={(e) => setNewTaskEstMins(e.target.value)}
                placeholder="45"
              />
            </div>
            <label className="flex items-center gap-2 pt-4 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={newTaskTopThree}
                onChange={(e) => setNewTaskTopThree(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Pin to Today&apos;s Top 3
            </label>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              Subtasks (one per line)
            </label>
            <Textarea
              rows={2}
              value={newTaskSubtasks}
              onChange={(e) => setNewTaskSubtasks(e.target.value)}
              placeholder="Outline draft&#10;Review edge cases"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingTask}>
              Create Task
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Project Modal */}
      <Modal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        title="New Project Workspace"
      >
        <form onSubmit={handleCreateProject} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium">Project Name</label>
            <Input
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="e.g., LeadSense"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Category</label>
              <Input
                value={newProjectCat}
                onChange={(e) => setNewProjectCat(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Deadline</label>
              <Input
                type="date"
                value={newProjectDeadline}
                onChange={(e) => setNewProjectDeadline(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Description</label>
            <Textarea
              rows={3}
              value={newProjectDesc}
              onChange={(e) => setNewProjectDesc(e.target.value)}
              placeholder="Scope, goals, and key deliverables..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setProjectModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Project</Button>
          </div>
        </form>
      </Modal>

      {/* Project Workspace Detail Modal */}
      <Modal
        open={Boolean(selectedProject)}
        onClose={() => setSelectedProjectId(null)}
        title={selectedProject?.name || 'Project Workspace'}
      >
        {selectedProject && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">{selectedProject.progress.percent}% complete</Badge>
              <Badge tone="neutral">{selectedProject.category}</Badge>
              <Badge tone="green">
                Income: {formatCurrency(selectedProject.finance.totalIncome)}
              </Badge>
              <Badge tone="amber">
                Spend: {formatCurrency(selectedProject.finance.totalExpense)}
              </Badge>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Milestones</label>
              <div className="space-y-1.5">
                {selectedProject.milestones.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void toggleMilestone(m)}
                    className="flex w-full items-center gap-2 rounded-xl border border-[var(--arc-border)] p-2.5 text-left text-xs cursor-pointer"
                  >
                    {m.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)] shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                    )}
                    <span className={m.completed ? 'line-through opacity-60' : ''}>
                      {m.title}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <Input
                  value={milestoneTitle}
                  onChange={(e) => setMilestoneTitle(e.target.value)}
                  placeholder="New milestone..."
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    await addMilestone({
                      project_id: selectedProject.id,
                      title: milestoneTitle,
                    });
                    setMilestoneTitle('');
                  }}
                >
                  Add
                </Button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Decisions Log</label>
              <Textarea
                rows={3}
                defaultValue={selectedProject.decisions_log}
                onBlur={async (e) => {
                  await fetch(`/api/projects/${selectedProject.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ decisions_log: e.target.value }),
                  });
                  await loadAll();
                }}
                placeholder="Key architectural, pricing, or strategic decisions..."
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Risks & Blockers</label>
              <Textarea
                rows={2}
                defaultValue={selectedProject.risks_blockers}
                onBlur={async (e) => {
                  await fetch(`/api/projects/${selectedProject.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ risks_blockers: e.target.value }),
                  });
                  await loadAll();
                }}
                placeholder="Current blockers or dependencies..."
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Documents & Links</label>
              <div className="space-y-1.5 mb-2">
                {selectedProject.documents.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-xl bg-[var(--arc-surface-muted)] px-3 py-2 text-xs"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <FileText className="h-3.5 w-3.5" />
                      {d.name}
                    </span>
                    {d.url && (
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[var(--arc-accent-text)] hover:underline shrink-0"
                      >
                        Open
                      </a>
                    )}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input
                  value={docName}
                  onChange={(e) => setDocName(e.target.value)}
                  placeholder="Doc title"
                />
                <Input
                  value={docUrl}
                  onChange={(e) => setDocUrl(e.target.value)}
                  placeholder="https://..."
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="mt-2"
                onClick={async () => {
                  if (!docName.trim()) return;
                  await fetch(`/api/projects/${selectedProject.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      add_document: { name: docName.trim(), url: docUrl.trim() },
                    }),
                  });
                  setDocName('');
                  setDocUrl('');
                  await loadAll();
                }}
              >
                Attach Document Link
              </Button>
            </div>

            <div className="flex justify-between pt-2 border-t border-[var(--arc-border)]">
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  await fetch(`/api/projects/${selectedProject.id}`, { method: 'DELETE' });
                  setSelectedProjectId(null);
                  await loadAll();
                }}
              >
                Delete Project
              </Button>
              <Button size="sm" onClick={() => setSelectedProjectId(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* New Goal Modal */}
      <Modal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title="New Goal"
      >
        <form onSubmit={handleCreateGoal} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium">Goal Title</label>
            <Input
              value={newGoalTitle}
              onChange={(e) => setNewGoalTitle(e.target.value)}
              placeholder="e.g., Crack JEE Advanced Top 500"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Category</label>
              <Input
                value={newGoalCat}
                onChange={(e) => setNewGoalCat(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Target Date</label>
              <Input
                type="date"
                value={newGoalTargetDate}
                onChange={(e) => setNewGoalTargetDate(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Description</label>
            <Textarea
              rows={2}
              value={newGoalDesc}
              onChange={(e) => setNewGoalDesc(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGoalModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              <Flag className="h-4 w-4" /> Save Goal
            </Button>
          </div>
        </form>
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
    <Suspense fallback={<LoadingCards count={3} />}>
      <PlanPageInner />
    </Suspense>
  );
}
