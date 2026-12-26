'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Atom,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Filter,
  FlaskConical,
  ListTodo,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Sigma,
  Trash2,
  X,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  Input,
  Select,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { addDaysToDateOnly } from '@/lib/domain/calculations';
import {
  encodeStudyTaskDescription,
  getVisibleStudyTaskNotes,
  partitionStudyTasks,
} from '@/lib/domain/study-tasks';
import {
  applyOptimisticTaskPatch,
  restoreTaskSnapshot,
  TaskMutationTracker,
} from '@/lib/domain/task-optimistic';
import type { Chapter, Subject, Task, TaskPriority } from '@/lib/types';

type StudyTodoFilter = 'today' | 'pending' | 'completed' | 'all';

interface StudyTodoListProps {
  tasks: Task[];
  onTasksChange: React.Dispatch<React.SetStateAction<Task[]>>;
  subjects: Subject[];
  chapters: Chapter[];
  todayStr: string;
  /** Optional callback to prefill Subject/Chapter/Duration in Focus Station without coupling completion. */
  onPrefillFocus?: (task: Task) => void;
}

function getSubjectBadgeMeta(subjectName: string | undefined) {
  const n = (subjectName || '').toLowerCase();
  if (n.includes('phys')) {
    return {
      icon: Send,
      cls: 'bg-[#e7f0ff] text-[#2f6fdf] dark:bg-[#1e2f4a] dark:text-[#7fb1ff]',
    };
  }
  if (n.includes('math')) {
    return {
      icon: Sigma,
      cls: 'bg-[#f1eaff] text-[#7c3aed] dark:bg-[#2d2144] dark:text-[#c4b5fd]',
    };
  }
  if (n.includes('chem')) {
    return {
      icon: FlaskConical,
      cls: 'bg-[#e4f7ee] text-[#15803d] dark:bg-[#193529] dark:text-[#6ee7b7]',
    };
  }
  if (n.includes('bio')) {
    return {
      icon: Atom,
      cls: 'bg-[#fef2e4] text-[#c2410c] dark:bg-[#3a2617] dark:text-[#fdba74]',
    };
  }
  return {
    icon: BookOpen,
    cls: 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]',
  };
}

export function StudyTodoList({
  tasks,
  onTasksChange,
  subjects,
  chapters,
  todayStr,
  onPrefillFocus,
}: StudyTodoListProps) {
  const { showToast } = useToast();
  const trackerRef = useRef(new TaskMutationTracker());
  const contentId = useId();

  // Expanded by default inside the 3-column Study Lab grid
  const [expanded, setExpanded] = useState(true);
  const [showFullList, setShowFullList] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showSubjectFilter, setShowSubjectFilter] = useState(false);

  const [filter, setFilter] = useState<StudyTodoFilter>('today');
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilterId, setSubjectFilterId] = useState('');
  const [recentlyDoneIds, setRecentlyDoneIds] = useState<Set<string>>(new Set());
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  // Add form state
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [dueDate, setDueDate] = useState(todayStr);
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [estMinutes, setEstMinutes] = useState('');
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSubjectId, setEditSubjectId] = useState('');
  const [editChapterId, setEditChapterId] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editEstMinutes, setEditEstMinutes] = useState('');
  const [editNotes, setEditNotes] = useState('');

  useEffect(() => {
    if (!openMenuId) return;
    const onPointer = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [openMenuId]);

  const { pending, completed } = useMemo(() => partitionStudyTasks(tasks), [tasks]);

  const chaptersForNewSubject = useMemo(
    () => chapters.filter((c) => !subjectId || c.subject_id === subjectId),
    [chapters, subjectId]
  );

  const chaptersForEditSubject = useMemo(
    () => chapters.filter((c) => !editSubjectId || c.subject_id === editSubjectId),
    [chapters, editSubjectId]
  );

  const filteredTasks = useMemo(() => {
    let base: Task[];
    if (filter === 'today') {
      const dueOrOverdue = pending.filter(
        (t) => Boolean(t.due_date && t.due_date <= todayStr)
      );
      base = dueOrOverdue.length > 0 ? dueOrOverdue : pending;
    } else if (filter === 'pending') {
      base = pending;
    } else if (filter === 'completed') {
      base = completed;
    } else {
      base = [...pending, ...completed];
    }

    if (subjectFilterId) {
      base = base.filter((t) => t.subject_id === subjectFilterId);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter((t) => {
        const subj = subjects.find((s) => s.id === t.subject_id)?.name || '';
        return (
          t.title.toLowerCase().includes(q) ||
          subj.toLowerCase().includes(q) ||
          getVisibleStudyTaskNotes(t.description).toLowerCase().includes(q)
        );
      });
    }

    // Deduplicate identical titles only in the compact preview so users never see duplicate
    // suggested rows; "View full list" always shows every underlying database record.
    if (!showFullList && filter === 'today' && !q) {
      const seen = new Set<string>();
      const deduped: Task[] = [];
      for (const task of base) {
        const key = `${task.subject_id || ''}:${task.title.trim().toLowerCase().replace(/\s+/g, ' ')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(task);
      }
      return deduped;
    }

    return base;
  }, [completed, filter, pending, searchQuery, showFullList, subjectFilterId, subjects, todayStr]);

  const visibleTasks = showFullList ? filteredTasks : filteredTasks.slice(0, 5);
  const hiddenCount = Math.max(0, filteredTasks.length - visibleTasks.length);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || creating) return;

    setCreating(true);
    setActionError('');
    try {
      const description = encodeStudyTaskDescription('', {
        hasSyllabusLink: Boolean(subjectId || chapterId),
      });
      const mins = Number.parseInt(estMinutes, 10);
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmed,
          description,
          subject_id: subjectId || null,
          chapter_id: chapterId || null,
          due_date: dueDate || null,
          priority,
          estimated_minutes: Number.isFinite(mins) && mins > 0 ? Math.min(600, mins) : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
      if (!res.ok || !json.task) {
        const msg = json.error || 'Could not add study task.';
        setActionError(msg);
        showToast({ title: 'Could not add study task', description: msg, tone: 'red' });
        return;
      }

      onTasksChange((prev) => [json.task!, ...prev]);
      setTitle('');
      setChapterId('');
      setEstMinutes('');
      setShowAddForm(false);
      showToast({ title: 'Study task added', description: json.task.title, tone: 'green' });
    } catch {
      const msg = 'Network error while adding study task.';
      setActionError(msg);
      showToast({ title: 'Network error', description: msg, tone: 'red' });
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (task: Task) => {
    const tracker = trackerRef.current;
    const beg = tracker.begin(task.id, 'toggle', task);
    if (!beg.accepted || !beg.snapshot) return;

    setActionError('');
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    const nextCompletedAt = nextStatus === 'done' ? new Date().toISOString() : null;

    if (nextStatus === 'done') {
      setRecentlyDoneIds((prev) => new Set(prev).add(task.id));
      window.setTimeout(() => {
        setRecentlyDoneIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }, 450);
    }

    // Immediate optimistic update (strictly decoupled from Focus Timer!)
    onTasksChange((prev) =>
      applyOptimisticTaskPatch(prev, task.id, {
        status: nextStatus,
        completed_at: nextCompletedAt,
      })
    );

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
      if (!res.ok || !json.task) {
        const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
        if (shouldRollback) {
          onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
        }
        const msg = json.error || 'Could not update study task.';
        setActionError(msg);
        showToast({ title: 'Update failed — reverted', description: msg, tone: 'red' });
        return;
      }

      if (tracker.finishSuccess(task.id, 'toggle', beg.seq)) {
        onTasksChange((prev) =>
          prev.map((t) => (t.id === task.id ? json.task! : t))
        );
        showToast({
          title: nextStatus === 'done' ? 'Task completed' : 'Task reopened',
          description: task.title,
          tone: nextStatus === 'done' ? 'green' : 'neutral',
          durationMs: 2200,
        });
      }
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'toggle', beg.seq);
      if (shouldRollback) {
        onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
      }
      const msg = 'Network error while updating study task. Reverted.';
      setActionError(msg);
      showToast({ title: 'Connection failed — reverted', description: msg, tone: 'red' });
    }
  };

  const handleReschedule = async (task: Task, newDate: string, label: string) => {
    setOpenMenuId(null);
    const tracker = trackerRef.current;
    const beg = tracker.begin(task.id, 'edit', task);
    if (!beg.accepted || !beg.snapshot) return;

    onTasksChange((prev) =>
      applyOptimisticTaskPatch(prev, task.id, { due_date: newDate })
    );
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ due_date: newDate }),
      });
      const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
      if (!res.ok || !json.task) {
        const { shouldRollback } = tracker.finishError(task.id, 'edit', beg.seq);
        if (shouldRollback) onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
        showToast({ title: 'Could not reschedule', tone: 'red' });
        return;
      }
      if (tracker.finishSuccess(task.id, 'edit', beg.seq)) {
        onTasksChange((prev) => prev.map((t) => (t.id === task.id ? json.task! : t)));
        showToast({ title: `Moved to ${label}`, description: task.title, tone: 'green', durationMs: 1800 });
      }
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'edit', beg.seq);
      if (shouldRollback) onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
      showToast({ title: 'Network error — reverted', tone: 'red' });
    }
  };

  const handleDelete = async (task: Task) => {
    setOpenMenuId(null);
    const tracker = trackerRef.current;
    const beg = tracker.begin(task.id, 'delete', task);
    if (!beg.accepted || !beg.snapshot) return;

    setActionError('');
    let originalIndex = 0;
    onTasksChange((prev) => {
      originalIndex = Math.max(
        0,
        prev.findIndex((t) => t.id === task.id)
      );
      return prev.filter((t) => t.id !== task.id);
    });
    if (editingId === task.id) {
      setEditingId(null);
    }

    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const { shouldRollback } = tracker.finishError(task.id, 'delete', beg.seq);
        if (shouldRollback) {
          onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIndex));
        }
        const msg = json.error || 'Could not delete study task.';
        setActionError(msg);
        showToast({ title: 'Delete failed — restored', description: msg, tone: 'red' });
        return;
      }
      tracker.finishSuccess(task.id, 'delete', beg.seq);
      showToast({ title: 'Task deleted', description: task.title, tone: 'neutral', durationMs: 1800 });
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'delete', beg.seq);
      if (shouldRollback) {
        onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!, originalIndex));
      }
      const msg = 'Network error while deleting study task. Restored.';
      setActionError(msg);
      showToast({ title: 'Delete failed — restored', description: msg, tone: 'red' });
    }
  };

  const startEdit = (task: Task) => {
    setOpenMenuId(null);
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditSubjectId(task.subject_id || '');
    setEditChapterId(task.chapter_id || '');
    setEditDueDate(task.due_date || '');
    setEditEstMinutes(task.estimated_minutes ? String(task.estimated_minutes) : '');
    setEditNotes(getVisibleStudyTaskNotes(task.description));
  };

  const handleSaveEdit = async (task: Task) => {
    const trimmed = editTitle.trim();
    if (!trimmed) return;

    const tracker = trackerRef.current;
    const beg = tracker.begin(task.id, 'edit', task);
    if (!beg.accepted || !beg.snapshot) return;

    setActionError('');
    const mins = Number.parseInt(editEstMinutes, 10);
    const nextEst = Number.isFinite(mins) && mins > 0 ? Math.min(600, mins) : null;
    const nextDescription = encodeStudyTaskDescription(editNotes, {
      hasSyllabusLink: Boolean(editSubjectId || editChapterId),
      existingDescription: task.description,
    });

    onTasksChange((prev) =>
      applyOptimisticTaskPatch(prev, task.id, {
        title: trimmed,
        description: nextDescription,
        subject_id: editSubjectId || null,
        chapter_id: editChapterId || null,
        due_date: editDueDate || null,
        estimated_minutes: nextEst,
      })
    );
    setEditingId(null);

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmed,
          description: nextDescription,
          subject_id: editSubjectId || null,
          chapter_id: editChapterId || null,
          due_date: editDueDate || null,
          estimated_minutes: nextEst,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
      if (!res.ok || !json.task) {
        const { shouldRollback } = tracker.finishError(task.id, 'edit', beg.seq);
        if (shouldRollback) {
          onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
        }
        const msg = json.error || 'Could not save study task edits.';
        setActionError(msg);
        showToast({ title: 'Edit failed — reverted', description: msg, tone: 'red' });
        return;
      }

      if (tracker.finishSuccess(task.id, 'edit', beg.seq)) {
        onTasksChange((prev) =>
          prev.map((t) => (t.id === task.id ? json.task! : t))
        );
        showToast({ title: 'Study task updated', tone: 'green', durationMs: 1800 });
      }
    } catch {
      const { shouldRollback } = tracker.finishError(task.id, 'edit', beg.seq);
      if (shouldRollback) {
        onTasksChange((prev) => restoreTaskSnapshot(prev, beg.snapshot!));
      }
      const msg = 'Network error while saving edits. Reverted.';
      setActionError(msg);
      showToast({ title: 'Edit failed — reverted', description: msg, tone: 'red' });
    }
  };

  const renderTaskRow = (task: Task) => {
    const subj = subjects.find((s) => s.id === task.subject_id);
    const subjMeta = getSubjectBadgeMeta(subj?.name);
    const SubjIcon = subjMeta.icon;
    const isDone = task.status === 'done';
    const isOverdue = !isDone && Boolean(task.due_date && task.due_date < todayStr);
    const isEditing = editingId === task.id;
    const isPopping = recentlyDoneIds.has(task.id);
    const menuOpen = openMenuId === task.id;

    if (isEditing) {
      return (
        <li
          key={task.id}
          className="rounded-xl border border-[var(--arc-accent)]/50 bg-[var(--arc-surface-elevated)] p-3 space-y-2"
        >
          <Input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Study task title..."
            aria-label="Edit study task title"
            className="min-h-[38px] text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={editSubjectId}
              onChange={(e) => {
                setEditSubjectId(e.target.value);
                setEditChapterId('');
              }}
              aria-label="Edit subject"
              className="min-h-[36px] text-xs py-1"
            >
              <option value="">General Study</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select
              value={editChapterId}
              onChange={(e) => setEditChapterId(e.target.value)}
              aria-label="Edit chapter"
              className="min-h-[36px] text-xs py-1"
            >
              <option value="">Any chapter</option>
              {chaptersForEditSubject.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              value={editDueDate}
              onChange={(e) => setEditDueDate(e.target.value)}
              aria-label="Edit due date"
              className="min-h-[36px] text-xs py-1"
            />
            <Input
              type="number"
              min={5}
              max={600}
              value={editEstMinutes}
              onChange={(e) => setEditEstMinutes(e.target.value)}
              placeholder="Est. min"
              aria-label="Edit estimated minutes"
              className="min-h-[36px] text-xs py-1"
            />
          </div>
          <Input
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            placeholder="Optional notes..."
            aria-label="Edit task notes"
            className="min-h-[36px] text-xs py-1"
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditingId(null)}>
              <X className="h-3.5 w-3.5" /> Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSaveEdit(task)}
              disabled={!editTitle.trim()}
            >
              <Check className="h-3.5 w-3.5" /> Save
            </Button>
          </div>
        </li>
      );
    }

    return (
      <li
        key={task.id}
        data-testid={`study-todo-item-${task.id}`}
        className={cn(
          'group relative flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-all duration-150',
          isOverdue
            ? 'border-[var(--arc-warning)]/45 bg-[var(--arc-warning-soft)]/50'
            : isDone
              ? 'border-[var(--arc-border)]/70 bg-[var(--arc-bg)]/45 opacity-70'
              : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] hover:border-[var(--arc-border-strong)]'
        )}
      >
        <button
          type="button"
          onClick={() => void handleToggle(task)}
          aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
          aria-pressed={isDone}
          className={cn(
            'arc-spring-btn flex h-5 w-5 shrink-0 items-center justify-center rounded-md border cursor-pointer transition-colors',
            isDone
              ? 'border-[var(--arc-success)] bg-[var(--arc-success)] text-[#FAF3E1]'
              : isOverdue
                ? 'border-[var(--arc-warning)] bg-[var(--arc-surface)] hover:border-[var(--arc-accent)]'
                : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface)] hover:border-[var(--arc-accent)]',
            isPopping && 'arc-check-pop'
          )}
        >
          {isDone && <Check className="h-3.5 w-3.5 stroke-[2.8]" />}
        </button>

        <span
          aria-hidden="true"
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
            subjMeta.cls
          )}
        >
          <SubjIcon className="h-3.5 w-3.5" />
        </span>

        <button
          type="button"
          onClick={() => startEdit(task)}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <div
            className={cn(
              'text-[13px] font-medium truncate',
              isDone ? 'line-through text-[var(--arc-text-muted)]' : 'text-[var(--arc-text)]'
            )}
          >
            {task.title}
          </div>
          {(isOverdue || task.priority === 'urgent') && (
            <div className="flex items-center gap-1.5 text-[10px] leading-tight mt-0.5">
              {isOverdue && (
                <span className="font-semibold text-[var(--arc-warning)]">
                  Overdue · {task.due_date}
                </span>
              )}
              {!isOverdue && task.priority === 'urgent' && (
                <span className="font-semibold text-[var(--arc-danger)]">Urgent</span>
              )}
            </div>
          )}
        </button>

        <span className="shrink-0 rounded-full bg-[var(--arc-surface-muted)] px-2 py-0.5 arc-mono text-[10px] font-medium text-[var(--arc-text-secondary)]">
          {task.estimated_minutes
            ? `${task.estimated_minutes}m`
            : task.due_date === todayStr
              ? 'Today'
              : task.priority}
        </span>

        <div className="relative shrink-0" ref={menuOpen ? menuWrapRef : undefined}>
          <button
            type="button"
            onClick={() => setOpenMenuId(menuOpen ? null : task.id)}
            aria-label={`Actions for ${task.title}`}
            aria-expanded={menuOpen}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] hover:text-[var(--arc-text)] cursor-pointer"
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="arc-modal-enter absolute right-0 top-8 z-30 w-44 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] p-1 shadow-xl"
            >
              {onPrefillFocus && !isDone && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    onPrefillFocus(task);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--arc-accent-text)] hover:bg-[var(--arc-accent-soft)] cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" /> Load in Focus Station
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => startEdit(task)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--arc-text)] hover:bg-[var(--arc-surface-muted)] cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleReschedule(task, todayStr, 'Today')}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--arc-text)] hover:bg-[var(--arc-surface-muted)] cursor-pointer"
              >
                <CalendarPlus className="h-3.5 w-3.5" /> Move to Today
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  void handleReschedule(task, addDaysToDateOnly(todayStr, 1), 'Tomorrow')
                }
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--arc-text)] hover:bg-[var(--arc-surface-muted)] cursor-pointer"
              >
                <CalendarPlus className="h-3.5 w-3.5" /> Move to Tomorrow
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleDelete(task)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--arc-danger)] hover:bg-[var(--arc-danger-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <section
      data-testid="study-todo-section"
      className="arc-bento-card p-4 sm:p-5 flex flex-col justify-between gap-3 h-full min-w-0"
    >
      <div className="space-y-3 min-w-0">
        {/* Card Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <ListTodo className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
            <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--arc-text-secondary)]">
              Study To-Do List
            </h2>
            <span className="rounded-full bg-[var(--arc-accent-soft)] px-2 py-0.5 arc-mono text-[10px] font-semibold text-[var(--arc-accent-text)]">
              {pending.length} pending
            </span>
            <span className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2 py-0.5 arc-mono text-[10px] font-medium text-[var(--arc-text-secondary)]">
              {completed.length} done
            </span>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls={contentId}
            aria-label={expanded ? 'Collapse Study To-Do List' : 'Expand Study To-Do List'}
            className="arc-spring-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] cursor-pointer"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Collapsible Content */}
        <div
          id={contentId}
          aria-hidden={!expanded}
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          )}
        >
          <div className="overflow-hidden space-y-2.5 min-h-0">
            {/* Filter Pills + Search + Subject Filter + Add */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Filter study tasks"
                className="inline-flex items-center gap-0.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 p-0.5"
              >
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'pending', label: 'Pending' },
                    { id: 'completed', label: 'Done' },
                    { id: 'all', label: 'All' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      'arc-spring-btn min-h-[28px] rounded-full px-2.5 text-[11px] font-medium cursor-pointer transition-colors',
                      filter === f.id
                        ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold shadow-xs'
                        : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowSearch((v) => !v)}
                  aria-label="Search study tasks"
                  className={cn(
                    'arc-spring-btn flex h-7 w-7 items-center justify-center rounded-full border cursor-pointer',
                    showSearch || searchQuery
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)]'
                  )}
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowSubjectFilter((v) => !v)}
                  aria-label="Filter by subject"
                  className={cn(
                    'arc-spring-btn flex h-7 w-7 items-center justify-center rounded-full border cursor-pointer',
                    showSubjectFilter || subjectFilterId
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)]'
                  )}
                >
                  <Filter className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddForm((v) => !v)}
                  className="arc-spring-btn inline-flex h-7 items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 text-[11px] font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Add
                </button>
              </div>
            </div>

            {showSearch && (
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search study tasks..."
                aria-label="Search study tasks"
                className="min-h-[36px] text-xs py-1"
                autoFocus
              />
            )}

            {showSubjectFilter && (
              <Select
                value={subjectFilterId}
                onChange={(e) => setSubjectFilterId(e.target.value)}
                aria-label="Filter tasks by subject"
                className="min-h-[36px] text-xs py-1"
              >
                <option value="">All subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}

            {showAddForm && (
              <form
                onSubmit={(e) => void handleCreate(e)}
                className="rounded-xl border border-[var(--arc-accent)]/35 bg-[var(--arc-bg)]/60 p-2.5 space-y-2"
              >
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Task title (e.g., Rotational Dynamics PYQs)"
                  aria-label="New study task title"
                  className="min-h-[36px] text-xs py-1"
                  autoFocus
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <Select
                    value={subjectId}
                    onChange={(e) => {
                      setSubjectId(e.target.value);
                      setChapterId('');
                    }}
                    aria-label="Study task subject"
                    className="min-h-[34px] text-xs py-1"
                  >
                    <option value="">General</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={chapterId}
                    onChange={(e) => setChapterId(e.target.value)}
                    aria-label="Study task chapter"
                    className="min-h-[34px] text-xs py-1"
                  >
                    <option value="">Any chapter</option>
                    {chaptersForNewSubject.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    aria-label="Study task due date"
                    className="min-h-[34px] text-xs py-1"
                  />
                  <div className="flex gap-1.5">
                    <Select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as TaskPriority)}
                      aria-label="Task priority"
                      className="min-h-[34px] text-xs py-1"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Med</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </Select>
                    <Input
                      type="number"
                      min={5}
                      max={600}
                      value={estMinutes}
                      onChange={(e) => setEstMinutes(e.target.value)}
                      placeholder="min"
                      aria-label="Estimated minutes"
                      className="min-h-[34px] w-16 text-xs py-1 px-2"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowAddForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    loading={creating}
                    disabled={!title.trim()}
                  >
                    Save Task
                  </Button>
                </div>
              </form>
            )}

            {actionError && (
              <div
                role="alert"
                className="rounded-lg border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--arc-danger)]"
              >
                {actionError}
              </div>
            )}

            {visibleTasks.length === 0 ? (
              <EmptyState
                icon={<ListTodo className="h-5 w-5" />}
                title={filter === 'completed' ? 'No completed tasks yet' : 'No matching study tasks'}
                description={
                  searchQuery || subjectFilterId
                    ? 'Try clearing your search or subject filter.'
                    : 'Click + Add to capture your next chapter problem set or revision.'
                }
              />
            ) : (
              <ul
                className={cn(
                  'space-y-1.5 pr-0.5',
                  showFullList && 'max-h-[420px] overflow-y-auto'
                )}
              >
                {visibleTasks.map(renderTaskRow)}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Footer Toggle */}
      {expanded && filteredTasks.length > 0 && (
        <div className="flex items-center justify-between pt-2 border-t border-[var(--arc-border)]/70">
          <button
            type="button"
            onClick={() => setShowFullList((v) => !v)}
            className="text-xs font-semibold text-[var(--arc-text)] hover:text-[var(--arc-accent-text)] transition-colors cursor-pointer"
          >
            {showFullList
              ? 'Show compact view ↑'
              : `View full list${hiddenCount > 0 ? ` (+${hiddenCount})` : ''} →`}
          </button>
          {(subjectFilterId || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSubjectFilterId('');
                setSearchQuery('');
              }}
              className="text-[11px] text-[var(--arc-accent-text)] hover:underline cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>
      )}
    </section>
  );
}
