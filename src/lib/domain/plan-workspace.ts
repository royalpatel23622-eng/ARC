import { getVisibleStudyTaskNotes, isStudyTask } from '@/lib/domain/study-tasks';
import { parseDateOnly } from '@/lib/domain/calculations';
import type { Project, Subject, Task, TaskPriority, TaskStatus } from '@/lib/types';

export type TaskViewFilter = 'all' | 'today' | 'week' | 'overdue' | 'calendar' | 'done';
export type TaskSortMode = 'actionable' | 'due_asc' | 'due_desc' | 'priority' | 'estimate' | 'title';
export type TaskGroupMode = 'due_date' | 'priority' | 'project' | 'status' | 'none';

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export interface TaskDisplayMeta {
  visibleDescription: string;
  sourceLabel: string | null;
  subjectName: string | null;
  subjectColor: string | null;
  isMockTask: boolean;
}

/**
 * Strips raw internal planner markers (`[arc:study]`, `[ARC Study · ...]`) from display text
 * while returning clean UI chips for source and subject.
 */
export function extractTaskDisplayMeta(
  task: Task,
  subjects: Subject[]
): TaskDisplayMeta {
  const studyFlag = isStudyTask(task);
  const subject = task.subject_id
    ? subjects.find((s) => s.id === task.subject_id) || null
    : null;
  const visibleDescription = getVisibleStudyTaskNotes(task.description || '');
  const lowerTitle = (task.title || '').toLowerCase();
  const isMockTask =
    studyFlag &&
    (lowerTitle.includes('mock') || lowerTitle.includes('full test') || lowerTitle.includes('revision test'));

  let sourceLabel: string | null = null;
  if (/\[ARC Study\s*·[^\]]*\]/.test(task.description || '')) {
    sourceLabel = 'ARC Study';
  } else if (studyFlag) {
    sourceLabel = 'Study Lab';
  }

  return {
    visibleDescription,
    sourceLabel,
    subjectName: subject?.name || null,
    subjectColor: subject?.color || null,
    isMockTask,
  };
}

export function formatTaskShortDate(dateStr: string | null, todayStr: string): string {
  if (!dateStr) return 'Undated';
  if (dateStr === todayStr) return 'Today';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(parseDateOnly(dateStr));
  } catch {
    return dateStr.slice(5);
  }
}

export function computeTaskCounts(
  tasks: Task[],
  todayStr: string,
  weekBounds: { start: string; end: string }
) {
  let open = 0;
  let today = 0;
  let week = 0;
  let overdue = 0;
  let done = 0;

  for (const t of tasks) {
    if (t.status === 'done') {
      done += 1;
      continue;
    }
    open += 1;
    if (t.due_date && t.due_date < todayStr) overdue += 1;
    if (t.due_date === todayStr) today += 1;
    if (
      t.due_date &&
      weekBounds.start &&
      weekBounds.end &&
      t.due_date >= weekBounds.start &&
      t.due_date <= weekBounds.end
    ) {
      week += 1;
    }
  }

  return { open, today, week, overdue, done };
}

export function filterTasksForWorkspace(params: {
  tasks: Task[];
  view: TaskViewFilter;
  priorityFilter: string;
  projectFilter: string;
  search: string;
  todayStr: string;
  weekBounds: { start: string; end: string };
}): Task[] {
  const { tasks, view, priorityFilter, projectFilter, search, todayStr, weekBounds } = params;
  const q = search.trim().toLowerCase();

  return tasks.filter((t) => {
    if (view === 'done') {
      if (t.status !== 'done') return false;
    } else if (view !== 'calendar') {
      if (t.status === 'done') return false;
      if (view === 'today' && t.due_date !== todayStr) return false;
      if (
        view === 'week' &&
        (!t.due_date || t.due_date < weekBounds.start || t.due_date > weekBounds.end)
      ) {
        return false;
      }
      if (view === 'overdue' && (!t.due_date || t.due_date >= todayStr)) return false;
    }

    if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
    if (projectFilter !== 'all') {
      if (projectFilter === '__none__') {
        if (t.project_id) return false;
      } else if (t.project_id !== projectFilter) {
        return false;
      }
    }

    if (q) {
      const cleanDesc = getVisibleStudyTaskNotes(t.description || '').toLowerCase();
      if (!t.title.toLowerCase().includes(q) && !cleanDesc.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function sortTasksForWorkspace(
  tasks: Task[],
  sortMode: TaskSortMode,
  todayStr: string
): Task[] {
  const copy = [...tasks];
  copy.sort((a, b) => {
    if (sortMode === 'title') {
      return a.title.localeCompare(b.title);
    }
    if (sortMode === 'priority') {
      const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
      if (pDiff !== 0) return pDiff;
      return (a.due_date || '9999-99-99').localeCompare(b.due_date || '9999-99-99');
    }
    if (sortMode === 'estimate') {
      const eDiff = (b.estimated_minutes || 0) - (a.estimated_minutes || 0);
      if (eDiff !== 0) return eDiff;
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }
    if (sortMode === 'due_desc') {
      if (a.due_date && b.due_date && a.due_date !== b.due_date) {
        return b.due_date.localeCompare(a.due_date);
      }
      if (a.due_date && !b.due_date) return -1;
      if (!a.due_date && b.due_date) return 1;
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }
    if (sortMode === 'due_asc') {
      if (a.due_date && b.due_date && a.due_date !== b.due_date) {
        return a.due_date.localeCompare(b.due_date);
      }
      if (a.due_date && !b.due_date) return -1;
      if (!a.due_date && b.due_date) return 1;
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }

    // Default 'actionable': overdue first -> upcoming due date ascending -> undated last
    const aOver = Boolean(a.due_date && a.due_date < todayStr && a.status !== 'done');
    const bOver = Boolean(b.due_date && b.due_date < todayStr && b.status !== 'done');
    if (aOver !== bOver) return aOver ? -1 : 1;

    if (a.due_date && b.due_date && a.due_date !== b.due_date) {
      return a.due_date.localeCompare(b.due_date);
    }
    if (a.due_date && !b.due_date) return -1;
    if (!a.due_date && b.due_date) return 1;

    const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    if (pDiff !== 0) return pDiff;
    return a.id.localeCompare(b.id);
  });
  return copy;
}

export interface TaskGroupBucket {
  key: string;
  label: string;
  tone: 'danger' | 'accent' | 'neutral' | 'green';
  tasks: Task[];
}

export function groupTasksForWorkspace(params: {
  tasks: Task[];
  groupMode: TaskGroupMode;
  projects: Project[];
  todayStr: string;
}): TaskGroupBucket[] {
  const { tasks, groupMode, projects, todayStr } = params;
  if (groupMode === 'none') {
    return [{ key: 'all', label: 'All tasks', tone: 'neutral', tasks }];
  }

  const projectMap = new Map(projects.map((p) => [p.id, p.name]));
  const buckets = new Map<string, TaskGroupBucket>();

  const ensureBucket = (key: string, label: string, tone: TaskGroupBucket['tone']) => {
    let b = buckets.get(key);
    if (!b) {
      b = { key, label, tone, tasks: [] };
      buckets.set(key, b);
    }
    return b;
  };

  if (groupMode === 'priority') {
    const order: Array<{ p: TaskPriority; label: string; tone: TaskGroupBucket['tone'] }> = [
      { p: 'urgent', label: 'Urgent', tone: 'danger' },
      { p: 'high', label: 'High', tone: 'accent' },
      { p: 'medium', label: 'Medium', tone: 'neutral' },
      { p: 'low', label: 'Low', tone: 'neutral' },
    ];
    for (const o of order) {
      const items = tasks.filter((t) => t.priority === o.p);
      if (items.length > 0) buckets.set(o.p, { key: o.p, label: o.label, tone: o.tone, tasks: items });
    }
    return Array.from(buckets.values());
  }

  if (groupMode === 'status') {
    const order: Array<{ s: TaskStatus; label: string; tone: TaskGroupBucket['tone'] }> = [
      { s: 'in_progress', label: 'In Progress', tone: 'accent' },
      { s: 'todo', label: 'To Do', tone: 'neutral' },
      { s: 'done', label: 'Done', tone: 'green' },
    ];
    for (const o of order) {
      const items = tasks.filter((t) => t.status === o.s);
      if (items.length > 0) buckets.set(o.s, { key: o.s, label: o.label, tone: o.tone, tasks: items });
    }
    return Array.from(buckets.values());
  }

  if (groupMode === 'project') {
    for (const t of tasks) {
      const key = t.project_id || '__none__';
      const label = t.project_id ? projectMap.get(t.project_id) || 'Project' : 'No Project';
      ensureBucket(key, label, t.project_id ? 'accent' : 'neutral').tasks.push(t);
    }
    return Array.from(buckets.values());
  }

  // Default: 'due_date'
  for (const t of tasks) {
    if (!t.due_date) {
      ensureBucket('__undated__', 'Undated', 'neutral').tasks.push(t);
      continue;
    }
    if (t.status !== 'done' && t.due_date < todayStr) {
      ensureBucket('__overdue__', 'Overdue', 'danger').tasks.push(t);
      continue;
    }
    if (t.due_date === todayStr) {
      ensureBucket(t.due_date, `Today · ${formatTaskShortDate(t.due_date, '')}`, 'accent').tasks.push(t);
      continue;
    }
    ensureBucket(t.due_date, formatTaskShortDate(t.due_date, todayStr), 'neutral').tasks.push(t);
  }

  return Array.from(buckets.values());
}
