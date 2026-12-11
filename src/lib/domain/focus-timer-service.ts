import type { ArcRepository } from '@/lib/db/repository';
import {
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  serializeTimerNotes,
} from '@/lib/domain/focus-timer';
import type { StudySession, StudySessionMode, StudySessionStatus } from '@/lib/types';

export interface StartSessionResult {
  status: number;
  session?: StudySession;
  existingSession?: StudySession;
  error?: string;
}

export async function startStudySessionOnRepo(
  repo: ArcRepository,
  userId: string,
  input: {
    subject_id: string | null;
    chapter_id: string | null;
    topic_id: string | null;
    task_id: string | null;
    mode: StudySessionMode;
    planned_minutes: number;
    notes?: string;
  },
  nowMs = Date.now()
): Promise<StartSessionResult> {
  if (
    !Number.isInteger(input.planned_minutes) ||
    input.planned_minutes < FOCUS_MIN_MINUTES ||
    input.planned_minutes > FOCUS_MAX_MINUTES
  ) {
    return {
      status: 400,
      error: `Duration must be a whole number between ${FOCUS_MIN_MINUTES} and ${FOCUS_MAX_MINUTES} minutes.`,
    };
  }

  const existingList = await repo.list('study_sessions', userId, {
    orderBy: 'started_at',
    ascending: false,
  });
  const activeOrPaused = existingList.find(
    (s) => s.status === 'active' || s.status === 'paused'
  );
  if (activeOrPaused) {
    return {
      status: 409,
      error: 'An active or paused focus session already exists. Reconcile before starting a new one.',
      existingSession: activeOrPaused,
    };
  }

  const endAtMs = nowMs + input.planned_minutes * 60_000;
  const serializedNotes = serializeTimerNotes(input.notes || '', {
    endAtMs,
    pausedRemainingSeconds: input.planned_minutes * 60,
    pausedElapsedSeconds: 0,
    updatedAtMs: nowMs,
  });

  const created = await repo.insert('study_sessions', userId, {
    subject_id: input.subject_id,
    chapter_id: input.chapter_id,
    topic_id: input.topic_id,
    task_id: input.task_id,
    mode: input.mode,
    planned_minutes: input.planned_minutes,
    actual_minutes: 0,
    status: 'active',
    started_at: new Date(nowMs).toISOString(),
    ended_at: null,
    notes: serializedNotes,
  });

  return { status: 201, session: created };
}

export interface UpdateSessionResult {
  status: number;
  session?: StudySession;
  alreadyCompleted?: boolean;
  alreadyAbandoned?: boolean;
  error?: string;
}

export async function updateStudySessionOnRepo(
  repo: ArcRepository,
  userId: string,
  input: {
    id: string;
    status: StudySessionStatus;
    actual_minutes: number;
    notes?: string;
    end_at_ms?: number | null;
    paused_remaining_seconds?: number;
    paused_elapsed_seconds?: number;
  },
  nowMs = Date.now()
): Promise<UpdateSessionResult> {
  const existing = await repo.getById('study_sessions', userId, input.id);
  if (!existing) {
    return { status: 404, error: 'Session not found.' };
  }

  // Idempotent server completion & conflict detection across tabs/devices
  if (existing.status === 'completed') {
    if (input.status === 'completed') {
      return { status: 200, session: existing, alreadyCompleted: true };
    }
    return {
      status: 409,
      error: 'This study session is already completed.',
      session: existing,
    };
  }

  if (existing.status === 'abandoned') {
    if (input.status === 'abandoned') {
      return { status: 200, session: existing, alreadyAbandoned: true };
    }
    return {
      status: 409,
      error: 'This study session was abandoned on another session.',
      session: existing,
    };
  }

  const baseNotes = input.notes !== undefined ? input.notes : existing.notes || '';
  const totalSeconds = Math.max(1, existing.planned_minutes) * 60;

  let nextNotes = baseNotes;
  if (input.status === 'active' || input.status === 'paused') {
    const remainingSecs =
      typeof input.paused_remaining_seconds === 'number'
        ? Math.max(0, Math.min(totalSeconds, Math.round(input.paused_remaining_seconds)))
        : Math.max(0, totalSeconds - Math.max(0, input.actual_minutes) * 60);
    const elapsedSecs =
      typeof input.paused_elapsed_seconds === 'number'
        ? Math.max(0, Math.min(totalSeconds, Math.round(input.paused_elapsed_seconds)))
        : Math.max(0, totalSeconds - remainingSecs);
    const endAtMs =
      input.status === 'active'
        ? typeof input.end_at_ms === 'number'
          ? input.end_at_ms
          : nowMs + remainingSecs * 1000
        : null;

    nextNotes = serializeTimerNotes(baseNotes, {
      endAtMs,
      pausedRemainingSeconds: remainingSecs,
      pausedElapsedSeconds: elapsedSecs,
      updatedAtMs: nowMs,
    });
  }

  const safeActualMinutes =
    input.status === 'completed'
      ? Math.max(1, Math.min(existing.planned_minutes, Math.round(input.actual_minutes)))
      : Math.max(0, Math.min(existing.planned_minutes, Math.round(input.actual_minutes)));

  const updated = await repo.update('study_sessions', userId, input.id, {
    status: input.status,
    actual_minutes: safeActualMinutes,
    ended_at:
      input.status === 'completed' || input.status === 'abandoned'
        ? new Date(nowMs).toISOString()
        : null,
    notes: nextNotes,
  });

  if (!updated) {
    return { status: 404, error: 'Session not found.' };
  }

  return { status: 200, session: updated };
}
