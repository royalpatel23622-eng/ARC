import type { ArcAgentEvent, ArcTaskStatus } from '@/core/contracts';
import type { ArcRepository } from '@/lib/db/repository';

export type ArcEventListener = (event: ArcAgentEvent) => void;

class ArcEventBusImpl {
  private listeners = new Map<string, Set<ArcEventListener>>();
  private globalListeners = new Set<ArcEventListener>();

  subscribeUser(userId: string, listener: ArcEventListener): () => void {
    let set = this.listeners.get(userId);
    if (!set) {
      set = new Set();
      this.listeners.set(userId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(userId);
      }
    };
  }

  subscribeAll(listener: ArcEventListener): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  async emitAndPersist(
    repo: ArcRepository | null,
    params: {
      userId: string;
      taskId: string;
      eventType: string;
      fromStatus?: ArcTaskStatus | null;
      toStatus?: ArcTaskStatus | null;
      message: string;
      metadata?: Record<string, unknown>;
    }
  ): Promise<ArcAgentEvent> {
    let event: ArcAgentEvent;
    if (repo) {
      const saved = await repo.insert('agent_events', params.userId, {
        task_id: params.taskId,
        event_type: params.eventType,
        from_status: params.fromStatus ?? null,
        to_status: params.toStatus ?? null,
        message: params.message,
        metadata: params.metadata || {},
      });
      event = {
        id: saved.id,
        userId: saved.user_id,
        taskId: saved.task_id,
        eventType: saved.event_type,
        fromStatus: (saved.from_status as ArcTaskStatus | null) ?? null,
        toStatus: (saved.to_status as ArcTaskStatus | null) ?? null,
        message: saved.message,
        metadata: saved.metadata || {},
        createdAt: saved.created_at,
      };
    } else {
      event = {
        id: crypto.randomUUID(),
        userId: params.userId,
        taskId: params.taskId,
        eventType: params.eventType,
        fromStatus: params.fromStatus ?? null,
        toStatus: params.toStatus ?? null,
        message: params.message,
        metadata: params.metadata || {},
        createdAt: new Date().toISOString(),
      };
    }

    const userSet = this.listeners.get(params.userId);
    if (userSet) {
      for (const listener of userSet) {
        try {
          listener(event);
        } catch {
          // Listener isolation
        }
      }
    }
    for (const listener of this.globalListeners) {
      try {
        listener(event);
      } catch {
        // Listener isolation
      }
    }

    return event;
  }
}

export const arcEventBus = new ArcEventBusImpl();
