'use client';

import React, { useState } from 'react';
import { Calendar, CheckCircle2, Circle, Star } from 'lucide-react';
import { Select, cn } from '@/components/ui/Primitives';
import { formatTaskShortDate } from '@/lib/domain/plan-workspace';
import type { Task, TaskStatus } from '@/lib/types';

const COLUMNS: Array<{ id: TaskStatus; label: string }> = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'done', label: 'Done' },
];

export function TaskBoardView({
  tasks,
  selectedTaskId,
  todayStr,
  onSelectTask,
  onPatchTask,
}: {
  tasks: Task[];
  selectedTaskId: string | null;
  todayStr: string;
  onSelectTask: (id: string) => void;
  onPatchTask: (id: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<TaskStatus | null>(null);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      {COLUMNS.map((col) => {
        const colTasks = tasks.filter((t) => t.status === col.id).slice(0, 60);
        return (
          <div
            key={col.id}
            onDragOver={(e) => {
              e.preventDefault();
              setOverCol(col.id);
            }}
            onDragLeave={() => setOverCol((prev) => (prev === col.id ? null : prev))}
            onDrop={(e) => {
              e.preventDefault();
              const droppedId = e.dataTransfer.getData('text/plain') || draggingId;
              setOverCol(null);
              setDraggingId(null);
              if (droppedId) {
                const task = tasks.find((t) => t.id === droppedId);
                if (task && task.status !== col.id) {
                  void onPatchTask(droppedId, { status: col.id });
                }
              }
            }}
            className={cn(
              'rounded-2xl border bg-[var(--arc-bg)]/55 p-3 space-y-2.5 min-h-[260px] transition-colors',
              overCol === col.id
                ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)]/50'
                : 'border-[var(--arc-border)]'
            )}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
                {col.label}
              </span>
              <span className="arc-mono rounded-full bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] px-2 py-0.5 text-[10px] font-bold">
                {tasks.filter((t) => t.status === col.id).length}
              </span>
            </div>

            {colTasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--arc-border)] py-8 text-center text-[11px] text-[var(--arc-text-muted)]">
                Drop task here
              </div>
            ) : (
              <div className="space-y-2">
                {colTasks.map((t) => {
                  const isOverdue = Boolean(t.due_date && t.due_date < todayStr && t.status !== 'done');
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggingId(t.id);
                        e.dataTransfer.setData('text/plain', t.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setOverCol(null);
                      }}
                      onClick={() => onSelectTask(t.id)}
                      className={cn(
                        'rounded-xl border bg-[var(--arc-surface-elevated)] p-3 space-y-2 cursor-pointer transition-all hover:border-[var(--arc-accent)]/60',
                        selectedTaskId === t.id
                          ? 'border-[var(--arc-accent)] ring-1 ring-[var(--arc-accent)]/35'
                          : 'border-[var(--arc-border)]',
                        draggingId === t.id && 'opacity-50'
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onPatchTask(t.id, { status: t.status === 'done' ? 'todo' : 'done' });
                          }}
                          aria-label={t.status === 'done' ? 'Reopen task' : 'Complete task'}
                          className="mt-0.5 shrink-0 cursor-pointer"
                        >
                          {t.status === 'done' ? (
                            <CheckCircle2 className="h-4 w-4 text-[var(--arc-success)]" />
                          ) : (
                            <Circle className="h-4 w-4 text-[var(--arc-text-muted)] hover:text-[var(--arc-accent)]" />
                          )}
                        </button>
                        <span
                          className={cn(
                            'text-xs font-semibold leading-snug flex-1 min-w-0 break-words',
                            t.status === 'done' && 'line-through text-[var(--arc-text-muted)]'
                          )}
                        >
                          {t.title}
                        </span>
                        <Star
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            t.is_top_three ? 'fill-[var(--arc-accent)] text-[var(--arc-accent)]' : 'text-[var(--arc-border-strong)]'
                          )}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 arc-mono',
                            isOverdue ? 'text-[var(--arc-danger)] font-semibold' : 'text-[var(--arc-text-muted)]'
                          )}
                        >
                          <Calendar className="h-3 w-3" />
                          {formatTaskShortDate(t.due_date, todayStr)}
                          {t.estimated_minutes ? ` · ${t.estimated_minutes}m` : ''}
                        </span>
                        {/* Keyboard-accessible alternative to drag-and-drop */}
                        <Select
                          aria-label={`Change status for ${t.title}`}
                          value={t.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            e.stopPropagation();
                            void onPatchTask(t.id, { status: e.target.value as TaskStatus });
                          }}
                          className="h-6 min-h-[24px] w-auto rounded-full py-0 pl-2 pr-5 text-[10px]"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="done">Done</option>
                        </Select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
