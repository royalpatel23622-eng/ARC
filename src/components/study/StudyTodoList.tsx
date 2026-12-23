'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  ListTodo,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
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
import type { Chapter, Subject, Task } from '@/lib/types';

type StudyTodoFilter = 'all' | 'pending' | 'completed';

interface StudyTodoListProps {
  tasks: Task[];
  onTasksChange: React.Dispatch<React.SetStateAction<Task[]>>;
  subjects: Subject[];
  chapters: Chapter[];
  todayStr: string;
}

export function StudyTodoList({
  tasks,
  onTasksChange,
  subjects,
  chapters,
  todayStr,
}: StudyTodoListProps) {
  const { showToast } = useToast();
  const trackerRef = useRef(new TaskMutationTracker());
  const contentId = useId();

  // Collapsed by default so the Focus & Pomodoro Timer stays visible without heavy scrolling
  const [expanded, setExpanded] = useState(false);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('arc-study-todo-expanded');
      if (saved === 'true') queueMicrotask(() => setExpanded(true));
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('arc-study-todo-expanded', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const [filter, setFilter] = useState<StudyTodoFilter>('all');
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSubjectId, setEditSubjectId] = useState('');
  const [editChapterId, setEditChapterId] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const { pending, completed } = useMemo(() => partitionStudyTasks(tasks), [tasks]);

  const chaptersForNewSubject = useMemo(
    () => chapters.filter((c) => !subjectId || c.subject_id === subjectId),
    [chapters, subjectId]
  );

  const chaptersForEditSubject = useMemo(
    () => chapters.filter((c) => !editSubjectId || c.subject_id === editSubjectId),
    [chapters, editSubjectId]
  );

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
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmed,
          description,
          subject_id: subjectId || null,
          chapter_id: chapterId || null,
          due_date: dueDate || null,
          priority: 'medium',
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
      setDueDate('');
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

    // Immediate optimistic update (decoupled strictly from Focus Timer)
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

  const handleDelete = async (task: Task) => {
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
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditSubjectId(task.subject_id || '');
    setEditChapterId(task.chapter_id || '');
    setEditDueDate(task.due_date || '');
    setEditNotes(getVisibleStudyTaskNotes(task.description));
  };

  const handleSaveEdit = async (task: Task) => {
    const trimmed = editTitle.trim();
    if (!trimmed) return;

    const tracker = trackerRef.current;
    const beg = tracker.begin(task.id, 'edit', task);
    if (!beg.accepted || !beg.snapshot) return;

    setActionError('');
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
    const chap = chapters.find((c) => c.id === task.chapter_id);
    const visibleNotes = getVisibleStudyTaskNotes(task.description);
    const isDone = task.status === 'done';
    const isOverdue = !isDone && Boolean(task.due_date && task.due_date < todayStr);
    const isEditing = editingId === task.id;

    if (isEditing) {
      return (
        <li
          key={task.id}
          className="rounded-lg border border-[var(--arc-accent)]/50 bg-[var(--arc-surface-elevated)] p-3 space-y-2.5"
        >
          <Input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Study task title..."
            aria-label="Edit study task title"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              value={editSubjectId}
              onChange={(e) => {
                setEditSubjectId(e.target.value);
                setEditChapterId('');
              }}
              aria-label="Edit subject"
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
            />
          </div>
          <Input
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            placeholder="Optional notes..."
            aria-label="Edit task notes"
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setEditingId(null)}
            >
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
        className="flex items-start gap-2.5 rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5 transition-colors hover:border-[var(--arc-border-strong)]"
      >
        <button
          type="button"
          onClick={() => void handleToggle(task)}
          aria-label={isDone ? `Reopen ${task.title}` : `Complete ${task.title}`}
          aria-pressed={isDone}
          className="flex h-11 w-11 -my-1.5 -ml-1.5 shrink-0 items-center justify-center rounded-lg text-[var(--arc-accent-text)] hover:bg-[var(--arc-surface)] cursor-pointer transition-transform active:scale-95"
        >
          {isDone ? (
            <CheckCircle2 className="h-5 w-5 text-[var(--arc-success)]" />
          ) : (
            <Circle className="h-5 w-5" />
          )}
        </button>

        <div className="min-w-0 flex-1 pt-0.5">
          <div
            className={`text-sm font-medium break-words ${
              isDone ? 'line-through text-[var(--arc-text-muted)]' : 'text-[var(--arc-text)]'
            }`}
          >
            {task.title}
          </div>
          {(subj || chap || task.due_date || visibleNotes) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
              {subj && <Badge tone="neutral">{subj.name}</Badge>}
              {chap && (
                <span className="text-[var(--arc-text-secondary)] truncate max-w-[180px]">
                  · {chap.name}
                </span>
              )}
              {task.due_date && (
                <Badge tone={isOverdue ? 'red' : 'neutral'} withStatusIcon={isOverdue}>
                  Due {task.due_date}
                </Badge>
              )}
              {visibleNotes && (
                <span className="text-[var(--arc-text-muted)] truncate max-w-full">
                  {visibleNotes}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 -mr-1">
          <button
            type="button"
            onClick={() => startEdit(task)}
            aria-label={`Edit ${task.title}`}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface)] hover:text-[var(--arc-text)] cursor-pointer"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete(task)}
            aria-label={`Delete ${task.title}`}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--arc-text-muted)] hover:bg-[var(--arc-danger-soft)] hover:text-[var(--arc-danger)] cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </li>
    );
  };

  return (
    <Card className="p-4 sm:p-5" data-testid="study-todo-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          aria-controls={contentId}
          className="group flex flex-1 min-w-0 items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ListTodo className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
              <h2 className="font-editorial text-lg sm:text-xl font-medium tracking-tight">
                Study To-Do List
              </h2>
              <Badge tone={pending.length > 0 ? 'accent' : 'green'}>
                {pending.length} pending
              </Badge>
              {completed.length > 0 && (
                <Badge tone="neutral">{completed.length} done</Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--arc-text-muted)] truncate">
              {expanded
                ? 'Plan chapters, problem sets, and revision deliverables · Independent from Focus Timer'
                : 'Collapsed for quick access to the Focus Timer · Click to expand'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)] transition-colors group-hover:border-[var(--arc-accent)]/50 group-hover:text-[var(--arc-text)]">
            <span>{expanded ? 'Collapse' : 'Expand'}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${
                expanded ? 'rotate-180' : 'rotate-0'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Smooth animated collapsible body */}
      <div
        id={contentId}
        aria-hidden={!expanded}
        inert={!expanded}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          expanded ? 'grid-rows-[1fr] opacity-100 mt-4' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
        }`}
      >
        <div className="overflow-hidden space-y-4 min-h-0">
          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--arc-border)]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
              Filter tasks
            </span>
            <div
              role="tablist"
              aria-label="Filter study tasks"
              className="inline-flex rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-0.5"
            >
              {(
                [
                  { id: 'all', label: `All (${pending.length + completed.length})` },
                  { id: 'pending', label: `Pending (${pending.length})` },
                  { id: 'completed', label: `Completed (${completed.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors cursor-pointer ${
                    filter === f.id
                      ? 'bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                      : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Quick Add Study To-Do Form */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5"
          >
            <div className="lg:col-span-5">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Add study task (e.g., Rotational Dynamics PYQs)..."
                aria-label="New study task title"
              />
            </div>
            <div className="lg:col-span-2">
              <Select
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setChapterId('');
                }}
                aria-label="Study task subject"
              >
                <option value="">General Study</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Select
                value={chapterId}
                onChange={(e) => setChapterId(e.target.value)}
                aria-label="Study task chapter"
              >
                <option value="">Any chapter</option>
                {chaptersForNewSubject.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                aria-label="Study task due date"
              />
            </div>
            <div className="lg:col-span-1">
              <Button
                type="submit"
                loading={creating}
                disabled={!title.trim()}
                aria-label="Add study task"
                className="w-full"
              >
                <Plus className="h-4 w-4" />
                <span className="lg:hidden">Add Task</span>
              </Button>
            </div>
          </form>

          {actionError && (
            <div
              role="alert"
              className="rounded border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]"
            >
              {actionError}
            </div>
          )}

          {/* Pending & Completed Task Sections */}
          {pending.length === 0 && completed.length === 0 ? (
            <EmptyState
              icon={<ListTodo className="h-5 w-5" />}
              title="No study tasks yet"
              description="Add your next chapter assignment, practice set, or revision deliverable above."
            />
          ) : (
            <div className="space-y-4 max-h-[420px] overflow-y-auto pr-1">
              {filter !== 'completed' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--arc-text-secondary)]">
                    <span>Pending Study Tasks</span>
                    <span className="arc-mono text-[11px]">{pending.length}</span>
                  </div>
                  {pending.length === 0 ? (
                    <p className="rounded border border-dashed border-[var(--arc-border)] px-3 py-3 text-center text-xs text-[var(--arc-text-muted)]">
                      All caught up — no pending study tasks right now.
                    </p>
                  ) : (
                    <ul className="space-y-2">{pending.map(renderTaskRow)}</ul>
                  )}
                </div>
              )}

              {filter !== 'pending' && completed.length > 0 && (
                <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => setCompletedExpanded((v) => !v)}
                    aria-expanded={filter === 'completed' || completedExpanded}
                    className="flex w-full items-center justify-between text-xs font-semibold text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          filter === 'completed' || completedExpanded ? 'rotate-180' : ''
                        }`}
                      />
                      Completed Study Tasks
                    </span>
                    <span className="arc-mono text-[11px]">{completed.length}</span>
                  </button>
                  {(filter === 'completed' || completedExpanded) && (
                    <ul className="space-y-2">{completed.map(renderTaskRow)}</ul>
                  )}
                </div>
              )}

              {filter === 'completed' && completed.length === 0 && (
                <p className="rounded border border-dashed border-[var(--arc-border)] px-3 py-3 text-center text-xs text-[var(--arc-text-muted)]">
                  No completed study tasks yet.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
