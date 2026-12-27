'use client';

import React, { useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  FolderKanban,
  MoreHorizontal,
  PenLine,
  Plus,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { Button, Input, Select, Textarea, cn } from '@/components/ui/Primitives';
import { addDaysToDateOnly } from '@/lib/domain/calculations';
import { extractTaskDisplayMeta, formatTaskShortDate } from '@/lib/domain/plan-workspace';
import { encodeStudyTaskDescription, isStudyTask } from '@/lib/domain/study-tasks';
import type { Project, Subject, Task, TaskPriority, TaskStatus } from '@/lib/types';

function priorityBadgeStyle(priority: TaskPriority): string {
  switch (priority) {
    case 'urgent':
      return 'bg-[#fde2de] text-[#a62a24] dark:bg-[#e46c64]/20 dark:text-[#f29b95]';
    case 'high':
      return 'bg-[#f8e7c4] text-[#8b5608] dark:bg-[#e0a73b]/20 dark:text-[#f0c775]';
    case 'medium':
      return 'bg-[#f2ebd9] text-[#5e5543] dark:bg-[#3c3932] dark:text-[#ddd3be]';
    default:
      return 'bg-[var(--arc-surface-muted)] text-[var(--arc-text-muted)]';
  }
}

export function TaskDetailPanel({
  task,
  projects,
  subjects,
  todayStr,
  onClose,
  onPatchTask,
  onDeleteTask,
}: {
  task: Task;
  projects: Project[];
  subjects: Subject[];
  todayStr: string;
  onClose: () => void;
  onPatchTask: (id: string, body: Record<string, unknown>) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
}) {
  const meta = extractTaskDisplayMeta(task, subjects);
  const project = task.project_id ? projects.find((p) => p.id === task.project_id) : null;

  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [descDraft, setDescDraft] = useState(meta.visibleDescription);
  const [estDraft, setEstDraft] = useState(task.estimated_minutes ? String(task.estimated_minutes) : '');
  const [dueDraft, setDueDraft] = useState(task.due_date || '');
  const [projDraft, setProjDraft] = useState(task.project_id || '');
  const [prioDraft, setPrioDraft] = useState<TaskPriority>(task.priority);

  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isOverdue = Boolean(task.due_date && task.due_date < todayStr && task.status !== 'done');
  const hint: { text: string; mood: ArcCompanionState } =
    task.status === 'done'
      ? { text: 'Checked off — nice work!', mood: 'success' }
      : isOverdue
        ? { text: 'Overdue — knock this out first.', mood: 'focused' }
        : meta.isMockTask
          ? { text: 'Log your score after attempting.', mood: 'curious' }
          : { text: 'One task at a time.', mood: 'wink' };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleDraft.trim()) return;
    const studyFlag = isStudyTask(task);
    const hasSyllabus = Boolean(task.subject_id || task.chapter_id || task.topic_id);
    const finalDescription = studyFlag
      ? encodeStudyTaskDescription(descDraft, {
          hasSyllabusLink: hasSyllabus,
          existingDescription: task.description,
        })
      : descDraft.trim();

    await onPatchTask(task.id, {
      title: titleDraft.trim(),
      description: finalDescription,
      priority: prioDraft,
      due_date: dueDraft || null,
      project_id: projDraft || null,
      estimated_minutes: estDraft ? Math.max(1, Number(estDraft)) : null,
    });
    setEditing(false);
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subtaskDraft.trim()) return;
    const val = subtaskDraft.trim();
    setSubtaskDraft('');
    await onPatchTask(task.id, { add_subtask: val });
  };

  return (
    <div className="arc-bento-card flex flex-col h-full p-4 sm:p-5 gap-4">
      {/* Top Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="text-base font-bold leading-snug text-[var(--arc-text)] break-words">
            {task.title}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold lowercase',
                priorityBadgeStyle(task.priority)
              )}
            >
              {task.priority}
            </span>
            <Select
              aria-label="Task status"
              value={task.status}
              onChange={(e) => void onPatchTask(task.id, { status: e.target.value as TaskStatus })}
              className="h-7 min-h-[28px] w-auto rounded-full py-0 pl-2.5 pr-6 text-[11px] font-semibold"
            >
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
            </Select>
            <button
              type="button"
              onClick={() => void onPatchTask(task.id, { is_top_three: !task.is_top_three })}
              aria-label={task.is_top_three ? 'Unpin from Top 3' : 'Pin to Top 3'}
              title={task.is_top_three ? 'Pinned / Starred' : 'Pin / Star task'}
              className={cn(
                'inline-flex h-7 w-7 items-center justify-center rounded-full border cursor-pointer transition-colors',
                task.is_top_three
                  ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent)]'
                  : 'border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-muted)] hover:text-[var(--arc-accent)]'
              )}
            >
              <Star className={cn('h-3.5 w-3.5', task.is_top_three && 'fill-current')} />
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close task details"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Inline Edit Mode OR Clean Read View */}
      {editing ? (
        <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-2.5 border-t border-[var(--arc-border)] pt-3">
          <Input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder="Task title"
            required
            className="text-xs min-h-[36px]"
          />
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={prioDraft}
              onChange={(e) => setPrioDraft(e.target.value as TaskPriority)}
              className="text-xs min-h-[34px]"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
            <Input
              type="date"
              value={dueDraft}
              onChange={(e) => setDueDraft(e.target.value)}
              className="text-xs min-h-[34px]"
            />
            <Input
              type="number"
              min={1}
              value={estDraft}
              onChange={(e) => setEstDraft(e.target.value)}
              placeholder="Est. min"
              className="text-xs min-h-[34px]"
            />
            <Select
              value={projDraft}
              onChange={(e) => setProjDraft(e.target.value)}
              className="text-xs min-h-[34px]"
            >
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </div>
          <Textarea
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            rows={3}
            placeholder="Notes / description (internal study tags preserved automatically)"
            className="text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm">Save</Button>
          </div>
        </form>
      ) : (
        <>
          {/* Metadata List */}
          <dl className="space-y-2 border-t border-[var(--arc-border)]/70 pt-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="inline-flex items-center gap-1.5 text-[var(--arc-text-muted)]">
                <Calendar className="h-3.5 w-3.5" /> Due date
              </dt>
              <dd className={cn('font-semibold arc-mono', isOverdue && 'text-[var(--arc-danger)]')}>
                {formatTaskShortDate(task.due_date, todayStr)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="inline-flex items-center gap-1.5 text-[var(--arc-text-muted)]">
                <Clock className="h-3.5 w-3.5" /> Estimate
              </dt>
              <dd className="font-semibold arc-mono">
                {task.estimated_minutes ? `${task.estimated_minutes}m` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="inline-flex items-center gap-1.5 text-[var(--arc-text-muted)]">
                <FolderKanban className="h-3.5 w-3.5" /> Project
              </dt>
              <dd className={cn('truncate', project ? 'font-semibold' : 'italic text-[var(--arc-text-muted)]')}>
                {project ? project.name : 'None'}
              </dd>
            </div>
            {(meta.sourceLabel || meta.subjectName) && (
              <div className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-1.5 text-[var(--arc-text-muted)]">
                  <Tag className="h-3.5 w-3.5" /> Source
                </dt>
                <dd className="flex flex-wrap justify-end gap-1">
                  {meta.sourceLabel && (
                    <span className="rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-bg)] px-2 py-0.5 text-[10px] font-semibold">
                      {meta.sourceLabel}
                    </span>
                  )}
                  {meta.subjectName && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-[var(--arc-text)] border border-[var(--arc-border)]"
                      style={meta.subjectColor ? { backgroundColor: `${meta.subjectColor}22` } : undefined}
                    >
                      {meta.subjectName}
                    </span>
                  )}
                </dd>
              </div>
            )}
          </dl>

          {/* Description */}
          <div className="space-y-1 border-t border-[var(--arc-border)]/70 pt-3">
            <div className="text-xs font-bold text-[var(--arc-text)]">Description</div>
            <p className="text-xs leading-relaxed text-[var(--arc-text-secondary)] whitespace-pre-wrap">
              {meta.visibleDescription || (
                <span className="italic text-[var(--arc-text-muted)]">
                  No description added yet.
                </span>
              )}
            </p>
          </div>
        </>
      )}

      {/* Subtasks */}
      <div className="space-y-2 border-t border-[var(--arc-border)]/70 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--arc-text)]">
            Subtasks {task.subtasks && task.subtasks.length > 0 ? `(${task.subtasks.filter((s) => s.completed).length}/${task.subtasks.length})` : ''}
          </span>
        </div>

        {task.subtasks && task.subtasks.length > 0 && (
          <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
            {task.subtasks.map((sub) => (
              <li
                key={sub.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/65 px-2.5 py-1.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => void onPatchTask(task.id, { toggle_subtask_id: sub.id })}
                  className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                >
                  {sub.completed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--arc-success)]" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--arc-text-muted)]" />
                  )}
                  <span className={cn('truncate', sub.completed && 'line-through text-[var(--arc-text-muted)]')}>
                    {sub.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void onPatchTask(task.id, { delete_subtask_id: sub.id })}
                  aria-label={`Delete subtask ${sub.title}`}
                  className="text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={(e) => void handleAddSubtask(e)} className="flex gap-1.5">
          <Input
            value={subtaskDraft}
            onChange={(e) => setSubtaskDraft(e.target.value)}
            placeholder="Add a subtask..."
            className="min-h-[34px] text-xs py-1"
          />
          <button
            type="submit"
            disabled={!subtaskDraft.trim()}
            className="arc-spring-btn inline-flex h-[34px] items-center gap-1 rounded-full border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-2.5 text-[11px] font-semibold text-[var(--arc-accent-text)] disabled:opacity-45 cursor-pointer shrink-0"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
        </form>
      </div>

      {/* Contextual ARC Mascot Hint */}
      <div className="mt-auto flex items-center justify-center gap-2.5 pt-2">
        <div className="arc-roam-float shrink-0">
          <ArcCompanion
            state={hint.mood}
            className="h-14 w-14 drop-shadow-[0_8px_14px_rgba(238,89,81,0.28)]"
          />
        </div>
        <div className="rounded-2xl border border-[var(--arc-border-strong)]/60 bg-[var(--arc-bg)]/85 px-3 py-2 shadow-xs">
          <p className="font-editorial italic text-xs text-[var(--arc-text)]">{hint.text}</p>
        </div>
      </div>

      {/* Reschedule Popover */}
      {rescheduleOpen && (
        <div className="rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-bg)] p-2.5 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'Today', date: todayStr },
              { label: 'Tomorrow', date: addDaysToDateOnly(todayStr, 1) },
              { label: '+1 week', date: addDaysToDateOnly(todayStr, 7) },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={async () => {
                  await onPatchTask(task.id, { due_date: opt.date });
                  setRescheduleOpen(false);
                }}
                className="rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--arc-accent)] cursor-pointer"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Input
            type="date"
            value={task.due_date || todayStr}
            onChange={async (e) => {
              await onPatchTask(task.id, { due_date: e.target.value || null });
              setRescheduleOpen(false);
            }}
            className="min-h-[32px] text-xs"
          />
        </div>
      )}

      {/* Bottom Action Bar */}
      <div className="relative flex items-center gap-2 border-t border-[var(--arc-border)]/70 pt-3">
        <button
          type="button"
          onClick={() => {
            setTitleDraft(task.title);
            setDescDraft(meta.visibleDescription);
            setEstDraft(task.estimated_minutes ? String(task.estimated_minutes) : '');
            setDueDraft(task.due_date || '');
            setProjDraft(task.project_id || '');
            setPrioDraft(task.priority);
            setEditing((v) => !v);
          }}
          className="arc-spring-btn flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--arc-accent)] text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] cursor-pointer"
        >
          <PenLine className="h-3.5 w-3.5" /> Edit
        </button>
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            setRescheduleOpen((v) => !v);
          }}
          className="arc-spring-btn flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
        >
          <Calendar className="h-3.5 w-3.5" /> Reschedule
        </button>
        <button
          type="button"
          onClick={() => {
            setRescheduleOpen(false);
            setMoreOpen((v) => !v);
          }}
          aria-label="More task actions"
          className="arc-spring-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] cursor-pointer"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {moreOpen && (
          <div className="absolute right-0 bottom-12 z-40 w-44 rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] p-1.5 shadow-xl space-y-0.5 text-xs">
            <button
              type="button"
              onClick={async () => {
                setMoreOpen(false);
                await onPatchTask(task.id, { due_date: null });
              }}
              className="w-full text-left rounded-lg px-2.5 py-1.5 hover:bg-[var(--arc-bg)] cursor-pointer"
            >
              Clear due date
            </button>
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="w-full text-left rounded-lg px-2.5 py-1.5 text-[var(--arc-danger)] hover:bg-[var(--arc-danger-soft)] cursor-pointer"
              >
                Delete task
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  setConfirmDelete(false);
                  setMoreOpen(false);
                  await onDeleteTask(task.id);
                }}
                className="w-full text-left rounded-lg px-2.5 py-1.5 bg-[var(--arc-danger)] text-[#FAF3E1] font-semibold cursor-pointer"
              >
                Confirm delete
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
