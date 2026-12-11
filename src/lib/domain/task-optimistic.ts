import type { Task } from '@/lib/types';

export type TaskMutationOp = 'toggle' | 'edit' | 'delete';

export interface BeginMutationResult {
  accepted: boolean;
  seq: number;
  snapshot: Task | null;
}

/**
 * Concurrency and version controller for optimistic task interactions.
 * - Blocks duplicate in-flight requests for the same `(taskId, operation)` pair.
 * - Assigns monotonic per-task sequence numbers so stale failures never roll back
 *   newer successful mutations.
 */
export class TaskMutationTracker {
  private inFlight = new Set<string>();
  private latestSeq = new Map<string, number>();

  isOperationInFlight(taskId: string, op: TaskMutationOp): boolean {
    return this.inFlight.has(`${taskId}:${op}`);
  }

  isAnyInFlight(taskId: string): boolean {
    return (
      this.inFlight.has(`${taskId}:toggle`) ||
      this.inFlight.has(`${taskId}:edit`) ||
      this.inFlight.has(`${taskId}:delete`)
    );
  }

  begin(
    taskId: string,
    op: TaskMutationOp,
    currentTask: Task | null
  ): BeginMutationResult {
    const key = `${taskId}:${op}`;
    if (this.inFlight.has(key) || (op !== 'delete' && this.inFlight.has(`${taskId}:delete`))) {
      return { accepted: false, seq: -1, snapshot: null };
    }
    this.inFlight.add(key);
    const seq = (this.latestSeq.get(taskId) ?? 0) + 1;
    this.latestSeq.set(taskId, seq);
    return {
      accepted: true,
      seq,
      snapshot: currentTask ? { ...currentTask } : null,
    };
  }

  finishSuccess(taskId: string, op: TaskMutationOp, seq: number): boolean {
    this.inFlight.delete(`${taskId}:${op}`);
    return (this.latestSeq.get(taskId) ?? 0) === seq;
  }

  finishError(taskId: string, op: TaskMutationOp, seq: number): {
    shouldRollback: boolean;
  } {
    this.inFlight.delete(`${taskId}:${op}`);
    return {
      shouldRollback: (this.latestSeq.get(taskId) ?? 0) === seq,
    };
  }

  getLatestSeq(taskId: string): number {
    return this.latestSeq.get(taskId) ?? 0;
  }
}

export function applyOptimisticTaskPatch(
  list: Task[],
  taskId: string,
  patch: Partial<Task>,
  nowIso = new Date().toISOString()
): Task[] {
  return list.map((item) =>
    item.id === taskId
      ? {
          ...item,
          ...patch,
          updated_at: nowIso,
        }
      : item
  );
}

export function restoreTaskSnapshot(
  list: Task[],
  snapshot: Task,
  originalIndex = 0
): Task[] {
  const existingIdx = list.findIndex((t) => t.id === snapshot.id);
  if (existingIdx !== -1) {
    return list.map((t) => (t.id === snapshot.id ? snapshot : t));
  }
  const next = [...list];
  const insertAt = Math.max(0, Math.min(originalIndex, next.length));
  next.splice(insertAt, 0, snapshot);
  return next;
}
