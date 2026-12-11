import type { StudySession, StudySessionMode } from '@/lib/types';

export const FOCUS_MIN_MINUTES = 1;
export const FOCUS_MAX_MINUTES = 180;
export const FOCUS_PRESET_MINUTES = [15, 25, 30, 45, 50, 60, 90] as const;

const TIMER_META_PREFIX = '[arc-timer:';
const TIMER_META_REGEX = /\[arc-timer:(\{[^\]]+\})\]/g;

export interface ServerTimerMeta {
  endAtMs: number | null;
  pausedRemainingSeconds: number;
  pausedElapsedSeconds: number;
  updatedAtMs: number;
}

export interface FocusTimerState {
  status: 'idle' | 'running' | 'paused';
  sessionId: string | null;
  mode: StudySessionMode;
  plannedMinutes: number;
  subjectId: string | null;
  chapterId: string | null;
  endAtMs: number | null;
  pausedRemainingSeconds: number;
  pausedElapsedSeconds: number;
  updatedAtMs: number;
}

export type DurationValidationResult =
  | { ok: true; minutes: number }
  | { ok: false; error: string };

export function validateFocusDurationInput(raw: string | number): DurationValidationResult {
  const str = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!str) {
    return {
      ok: false,
      error: `Enter a duration between ${FOCUS_MIN_MINUTES} and ${FOCUS_MAX_MINUTES} minutes.`,
    };
  }
  if (!/^\d+$/.test(str)) {
    return {
      ok: false,
      error: `Duration must be a whole number (${FOCUS_MIN_MINUTES}–${FOCUS_MAX_MINUTES} minutes).`,
    };
  }
  const minutes = Number(str);
  if (!Number.isInteger(minutes) || minutes < FOCUS_MIN_MINUTES || minutes > FOCUS_MAX_MINUTES) {
    return {
      ok: false,
      error: `Choose between ${FOCUS_MIN_MINUTES} and ${FOCUS_MAX_MINUTES} minutes.`,
    };
  }
  return { ok: true, minutes };
}

export function createIdleTimerState(
  plannedMinutes = 25,
  mode: StudySessionMode = 'focus',
  subjectId: string | null = null,
  chapterId: string | null = null
): FocusTimerState {
  const safeMins = Math.min(
    FOCUS_MAX_MINUTES,
    Math.max(FOCUS_MIN_MINUTES, Math.round(plannedMinutes) || 25)
  );
  return {
    status: 'idle',
    sessionId: null,
    mode,
    plannedMinutes: safeMins,
    subjectId,
    chapterId,
    endAtMs: null,
    pausedRemainingSeconds: safeMins * 60,
    pausedElapsedSeconds: 0,
    updatedAtMs: 0,
  };
}

export function stripTimerNotes(notes: string): string {
  return (notes || '').replace(TIMER_META_REGEX, '').trim();
}

export function parseTimerNotes(notes: string): ServerTimerMeta | null {
  if (!notes) return null;
  const start = notes.lastIndexOf(TIMER_META_PREFIX);
  if (start === -1) return null;
  const close = notes.indexOf(']', start);
  if (close === -1) return null;
  const jsonPart = notes.slice(start + TIMER_META_PREFIX.length, close);
  try {
    const parsed = JSON.parse(jsonPart) as Partial<ServerTimerMeta>;
    if (
      typeof parsed.pausedRemainingSeconds !== 'number' ||
      typeof parsed.pausedElapsedSeconds !== 'number' ||
      typeof parsed.updatedAtMs !== 'number'
    ) {
      return null;
    }
    return {
      endAtMs: typeof parsed.endAtMs === 'number' ? parsed.endAtMs : null,
      pausedRemainingSeconds: Math.max(0, Math.round(parsed.pausedRemainingSeconds)),
      pausedElapsedSeconds: Math.max(0, Math.round(parsed.pausedElapsedSeconds)),
      updatedAtMs: parsed.updatedAtMs,
    };
  } catch {
    return null;
  }
}

export function serializeTimerNotes(existingNotes: string, meta: ServerTimerMeta): string {
  const clean = stripTimerNotes(existingNotes);
  const tag = `${TIMER_META_PREFIX}${JSON.stringify({
    endAtMs: meta.endAtMs,
    pausedRemainingSeconds: Math.max(0, Math.round(meta.pausedRemainingSeconds)),
    pausedElapsedSeconds: Math.max(0, Math.round(meta.pausedElapsedSeconds)),
    updatedAtMs: meta.updatedAtMs,
  })}]`;
  return clean ? `${clean}\n${tag}` : tag;
}

export function computeTimerTick(
  state: FocusTimerState,
  nowMs = Date.now()
): {
  remainingSeconds: number;
  elapsedSeconds: number;
  progressPercent: number;
  expired: boolean;
} {
  const totalSeconds = Math.max(1, state.plannedMinutes) * 60;
  if (state.status === 'idle') {
    return {
      remainingSeconds: totalSeconds,
      elapsedSeconds: 0,
      progressPercent: 0,
      expired: false,
    };
  }

  if (state.status === 'paused') {
    const remainingSeconds = Math.max(0, Math.min(totalSeconds, state.pausedRemainingSeconds));
    const elapsedSeconds = Math.max(
      0,
      Math.min(totalSeconds, state.pausedElapsedSeconds || totalSeconds - remainingSeconds)
    );
    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round((elapsedSeconds / totalSeconds) * 100))
    );
    return {
      remainingSeconds,
      elapsedSeconds,
      progressPercent,
      expired: remainingSeconds <= 0,
    };
  }

  // Running: strictly timestamp-driven so background tabs or screen locks stay accurate.
  const remainingSeconds =
    state.endAtMs !== null ? Math.max(0, Math.ceil((state.endAtMs - nowMs) / 1000)) : 0;
  const elapsedSeconds = Math.max(0, Math.min(totalSeconds, totalSeconds - remainingSeconds));
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((elapsedSeconds / totalSeconds) * 100))
  );
  return {
    remainingSeconds,
    elapsedSeconds,
    progressPercent,
    expired: state.endAtMs !== null && nowMs >= state.endAtMs,
  };
}

export function startTimerStateFromServer(
  session: StudySession,
  nowMs = Date.now()
): FocusTimerState {
  const meta = parseTimerNotes(session.notes || '');
  const startedMs = Date.parse(session.started_at);
  const safeStartMs = Number.isFinite(startedMs) ? startedMs : nowMs;
  const totalSeconds = Math.max(1, session.planned_minutes) * 60;
  const endAtMs = meta?.endAtMs ?? safeStartMs + totalSeconds * 1000;
  return {
    status: session.status === 'paused' ? 'paused' : 'running',
    sessionId: session.id,
    mode: session.mode,
    plannedMinutes: session.planned_minutes,
    subjectId: session.subject_id,
    chapterId: session.chapter_id,
    endAtMs: session.status === 'paused' ? null : endAtMs,
    pausedRemainingSeconds:
      session.status === 'paused'
        ? meta?.pausedRemainingSeconds ??
          Math.max(0, totalSeconds - Math.max(0, session.actual_minutes) * 60)
        : Math.max(0, Math.ceil((endAtMs - nowMs) / 1000)),
    pausedElapsedSeconds:
      meta?.pausedElapsedSeconds ?? Math.max(0, session.actual_minutes) * 60,
    updatedAtMs: meta?.updatedAtMs ?? nowMs,
  };
}

export function pauseTimerState(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  const tick = computeTimerTick(state, nowMs);
  return {
    ...state,
    status: 'paused',
    endAtMs: null,
    pausedRemainingSeconds: tick.remainingSeconds,
    pausedElapsedSeconds: tick.elapsedSeconds,
    updatedAtMs: nowMs,
  };
}

export function resumeTimerState(state: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  const remaining = Math.max(0, state.pausedRemainingSeconds);
  return {
    ...state,
    status: 'running',
    endAtMs: nowMs + remaining * 1000,
    updatedAtMs: nowMs,
  };
}

export interface ReconcileTimerOutcome {
  state: FocusTimerState;
  autoCompleteSession: boolean;
  shouldPersistLocalCache: boolean;
  notice: string | null;
}

/**
 * Authoritative reconciliation: server active/paused study_sessions always win over
 * localStorage cache. Handles expired sessions, remote abandonment, and cross-device conflicts.
 */
export function reconcileTimerFromServer(params: {
  serverSessions: StudySession[];
  localCache: FocusTimerState | null;
  preferredMinutes: number;
  preferredMode: StudySessionMode;
  nowMs?: number;
}): ReconcileTimerOutcome {
  const nowMs = params.nowMs ?? Date.now();
  const { serverSessions, localCache, preferredMinutes, preferredMode } = params;

  const sorted = [...serverSessions].sort(
    (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)
  );
  const authSession = sorted.find((s) => s.status === 'active' || s.status === 'paused') || null;

  if (!authSession) {
    let notice: string | null = null;
    if (localCache?.sessionId) {
      const prior = sorted.find((s) => s.id === localCache.sessionId);
      if (prior?.status === 'abandoned') {
        notice = 'Previous focus session was abandoned on another session.';
      } else if (prior?.status === 'completed') {
        notice = 'Previous focus session was already completed.';
      } else {
        notice = 'Local timer state cleared because no active session exists on server.';
      }
    }
    return {
      state: createIdleTimerState(preferredMinutes, preferredMode),
      autoCompleteSession: false,
      shouldPersistLocalCache: false,
      notice,
    };
  }

  const serverMeta = parseTimerNotes(authSession.notes || '');
  const totalSeconds = Math.max(1, authSession.planned_minutes) * 60;
  const startedMs = Date.parse(authSession.started_at);
  const fallbackEndAt =
    (Number.isFinite(startedMs) ? startedMs : nowMs) + totalSeconds * 1000;

  const sameSessionInCache = localCache && localCache.sessionId === authSession.id ? localCache : null;
  const useCacheTimestamps =
    sameSessionInCache &&
    sameSessionInCache.status === authSession.status &&
    (!serverMeta || sameSessionInCache.updatedAtMs >= serverMeta.updatedAtMs);

  let reconciled: FocusTimerState;
  if (authSession.status === 'active') {
    const endAtMs = useCacheTimestamps
      ? sameSessionInCache.endAtMs ?? serverMeta?.endAtMs ?? fallbackEndAt
      : serverMeta?.endAtMs ?? fallbackEndAt;
    const remaining = Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
    reconciled = {
      status: 'running',
      sessionId: authSession.id,
      mode: authSession.mode,
      plannedMinutes: authSession.planned_minutes,
      subjectId: authSession.subject_id,
      chapterId: authSession.chapter_id,
      endAtMs,
      pausedRemainingSeconds: remaining,
      pausedElapsedSeconds: Math.max(0, totalSeconds - remaining),
      updatedAtMs: useCacheTimestamps
        ? sameSessionInCache.updatedAtMs
        : serverMeta?.updatedAtMs ?? nowMs,
    };
  } else {
    const pausedRemainingSeconds = useCacheTimestamps
      ? sameSessionInCache.pausedRemainingSeconds
      : serverMeta?.pausedRemainingSeconds ??
        Math.max(0, totalSeconds - Math.max(0, authSession.actual_minutes) * 60);
    const pausedElapsedSeconds = useCacheTimestamps
      ? sameSessionInCache.pausedElapsedSeconds
      : serverMeta?.pausedElapsedSeconds ??
        Math.max(0, totalSeconds - pausedRemainingSeconds);
    reconciled = {
      status: 'paused',
      sessionId: authSession.id,
      mode: authSession.mode,
      plannedMinutes: authSession.planned_minutes,
      subjectId: authSession.subject_id,
      chapterId: authSession.chapter_id,
      endAtMs: null,
      pausedRemainingSeconds,
      pausedElapsedSeconds,
      updatedAtMs: useCacheTimestamps
        ? sameSessionInCache.updatedAtMs
        : serverMeta?.updatedAtMs ?? nowMs,
    };
  }

  let notice: string | null = null;
  if (localCache?.sessionId && localCache.sessionId !== authSession.id) {
    notice = 'Reconciled with your active focus session on the server.';
  } else if (sameSessionInCache && sameSessionInCache.status !== authSession.status) {
    notice = `Session status synced from server (${authSession.status}).`;
  }

  const tick = computeTimerTick(reconciled, nowMs);
  return {
    state: reconciled,
    autoCompleteSession: reconciled.status === 'running' && tick.expired,
    shouldPersistLocalCache: true,
    notice,
  };
}

export function getTimerCacheKey(userId: string): string {
  return `arc_focus_timer_v2:${userId}`;
}

export function formatCountdownClock(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
