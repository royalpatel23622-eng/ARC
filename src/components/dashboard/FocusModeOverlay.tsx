'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import { cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

export interface FocusSessionSummary {
  id: string;
  mode: string;
  status: string;
  startedAt: string;
  plannedMinutes: number;
  actualMinutes: number;
  subjectName: string | null;
  taskTitle: string | null;
}

const PRESET_MINUTES = [25, 45, 60, 90] as const;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function FocusModeOverlay(props: {
  open: boolean;
  activeSession: FocusSessionSummary | null;
  suggestedTitle?: string | null;
  onClose: () => void;
  onSessionChanged: () => void;
}) {
  if (!props.open) return null;
  return (
    <FocusModeContent
      key={`${props.activeSession?.id || 'new'}:${props.activeSession?.status || 'idle'}`}
      activeSession={props.activeSession}
      suggestedTitle={props.suggestedTitle}
      onClose={props.onClose}
      onSessionChanged={props.onSessionChanged}
    />
  );
}

function FocusModeContent({
  activeSession,
  suggestedTitle,
  onClose,
  onSessionChanged,
}: {
  activeSession: FocusSessionSummary | null;
  suggestedTitle?: string | null;
  onClose: () => void;
  onSessionChanged: () => void;
}) {
  const { showToast } = useToast();
  const [plannedMinutes, setPlannedMinutes] = useState<number>(
    activeSession?.plannedMinutes || 45
  );
  const [sessionId, setSessionId] = useState<string | null>(
    activeSession?.id || null
  );
  const [running, setRunning] = useState<boolean>(
    activeSession?.status === 'active'
  );
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => {
    if (!activeSession) return 0;
    if (activeSession.status === 'active' && activeSession.startedAt) {
      return Math.max(
        0,
        Math.floor((Date.now() - Date.parse(activeSession.startedAt)) / 1000)
      );
    }
    return Math.max(0, (activeSession.actualMinutes || 0) * 60);
  });
  const [busy, setBusy] = useState(false);

  // Close on Escape (keeps running session active in background!)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Live 1-second tick
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const totalSeconds = Math.max(60, plannedMinutes * 60);
  const remainingSeconds = Math.max(0, totalSeconds - elapsedSeconds);
  const progress = Math.min(1, elapsedSeconds / totalSeconds);
  const radius = 114;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const label =
    activeSession?.taskTitle ||
    activeSession?.subjectName ||
    suggestedTitle ||
    'Deep Focus Block';

  const handleStart = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start_session',
          mode: 'focus',
          planned_minutes: plannedMinutes,
          notes: label,
        }),
      });
      const json = (await res.json()) as {
        session?: { id: string; planned_minutes: number };
        existingSession?: { id: string; planned_minutes: number; status: string };
        error?: string;
      };
      if (res.status === 409 && json.existingSession) {
        setSessionId(json.existingSession.id);
        setPlannedMinutes(json.existingSession.planned_minutes || plannedMinutes);
        setRunning(json.existingSession.status === 'active');
        onSessionChanged();
        return;
      }
      if (!res.ok || !json.session) {
        showToast({
          title: 'Could not start session',
          description: json.error || 'Please try again.',
          tone: 'red',
        });
        return;
      }
      setSessionId(json.session.id);
      setElapsedSeconds(0);
      setRunning(true);
      onSessionChanged();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      showToast({
        title: 'Focus Mode live',
        description: `${plannedMinutes}m locked in — distractions off.`,
        tone: 'green',
        durationMs: 1800,
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePauseOrResume = async () => {
    if (!sessionId) {
      await handleStart();
      return;
    }
    const nextRunning = !running;
    setBusy(true);
    try {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_session',
          id: sessionId,
          status: nextRunning ? 'active' : 'paused',
          actual_minutes: Math.max(0, Math.round(elapsedSeconds / 60)),
          paused_elapsed_seconds: nextRunning ? undefined : elapsedSeconds,
          paused_remaining_seconds: nextRunning ? undefined : remainingSeconds,
        }),
      });
      if (!res.ok) {
        showToast({ title: 'Could not update session', tone: 'red' });
        return;
      }
      setRunning(nextRunning);
      onSessionChanged();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async () => {
    if (!sessionId) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const actualMinutes = Math.max(1, Math.round(elapsedSeconds / 60));
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_session',
          id: sessionId,
          status: 'completed',
          actual_minutes: actualMinutes,
        }),
      });
      if (!res.ok) {
        showToast({ title: 'Could not complete session', tone: 'red' });
        return;
      }
      setRunning(false);
      setSessionId(null);
      setElapsedSeconds(0);
      onSessionChanged();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      showToast({
        title: `Logged ${actualMinutes}m of deep focus!`,
        description: 'Command Score & Study Today updated.',
        tone: 'green',
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ARC Distraction-Free Focus Mode"
      className="arc-focus-overlay-enter fixed inset-0 z-50 flex flex-col items-center justify-between bg-[var(--arc-bg)]/98 backdrop-blur-md p-5 sm:p-8"
    >
      {/* Minimal Top Bar */}
      <div className="flex w-full max-w-3xl items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3.5 py-1.5">
          <span
            className={cn(
              'h-2 w-2 rounded-full',
              running ? 'bg-[var(--arc-accent)] arc-next-pulse' : 'bg-[var(--arc-text-muted)]'
            )}
          />
          <span className="arc-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--arc-text-secondary)]">
            {running ? 'Focus Mode · Live' : sessionId ? 'Focus Mode · Paused' : 'Focus Mode · Ready'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/study?tab=focus"
            onClick={onClose}
            className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] hover:text-[var(--arc-text)]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Full Study Timer</span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Focus Mode"
            className="arc-spring-btn flex h-9 w-9 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Center Stage: Living Focused ARC + Circular Timer */}
      <div className="flex flex-col items-center gap-5 my-auto text-center max-w-lg w-full">
        <div className="flex flex-col items-center">
          <ArcCompanion
            state={running ? 'focused' : remainingSeconds === 0 && sessionId ? 'success' : 'idle'}
            followCursor
            className="h-24 w-24 sm:h-28 sm:w-28 drop-shadow-[0_14px_24px_rgba(238,89,81,0.26)] arc-roam-float"
          />
          <div className="arc-roam-shadow arc-roam-shadow-float h-2 w-14 -mt-1 rounded-full" />
        </div>

        <div className="space-y-1">
          <h2 className="font-editorial text-2xl sm:text-3xl font-medium tracking-tight text-[var(--arc-text)]">
            {label}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--arc-text-muted)]">
            {running
              ? 'Locked in, Boss. Stay with the work.'
              : sessionId
                ? 'Take a quick breath, then jump right back in.'
                : 'Pick a duration and press start — ARC tracks it to Study Today.'}
          </p>
        </div>

        {/* Circular Countdown Ring */}
        <div className="relative flex h-[252px] w-[252px] items-center justify-center">
          <svg viewBox="0 0 260 260" className="h-full w-full -rotate-90" aria-hidden="true">
            <circle
              cx="130"
              cy="130"
              r={radius}
              fill="none"
              stroke="var(--arc-accent)"
              strokeOpacity="0.14"
              strokeWidth="12"
            />
            <circle
              cx="130"
              cy="130"
              r={radius}
              fill="none"
              stroke="var(--arc-accent)"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 450ms linear' }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-5xl sm:text-[54px] font-bold tracking-tight tabular-nums text-[var(--arc-text)] leading-none">
              {formatClock(remainingSeconds)}
            </span>
            <span className="mt-2 arc-mono text-[11px] uppercase tracking-widest text-[var(--arc-text-muted)]">
              {Math.floor(elapsedSeconds / 60)}m / {plannedMinutes}m
            </span>
          </div>
        </div>

        {/* Duration Presets (when not started yet) */}
        {!sessionId && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {PRESET_MINUTES.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setPlannedMinutes(mins)}
                className={cn(
                  'arc-spring-btn rounded-full border px-3.5 py-1.5 arc-mono text-xs font-semibold cursor-pointer',
                  plannedMinutes === mins
                    ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] shadow-sm'
                    : 'border-[var(--arc-border)] bg-[var(--arc-surface)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)]'
                )}
              >
                {mins}m
              </button>
            ))}
          </div>
        )}

        {/* Primary Controls */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePauseOrResume()}
            className="arc-spring-btn inline-flex h-12 items-center gap-2 rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] px-7 font-editorial text-base font-semibold text-[var(--arc-accent-ink)] shadow-[0_12px_26px_-10px_rgba(255,109,31,0.75)] disabled:opacity-60 cursor-pointer"
          >
            {running ? (
              <>
                <Pause className="h-4 w-4 fill-current" /> Pause
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" /> {sessionId ? 'Resume' : 'Start Focus'}
              </>
            )}
          </button>

          {sessionId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleComplete()}
              className="arc-spring-btn inline-flex h-12 items-center gap-2 rounded-full border border-[var(--arc-success)]/45 bg-[var(--arc-success-soft)] px-5 text-sm font-semibold text-[var(--arc-success)] hover:bg-[var(--arc-success)]/20 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" /> Finish &amp; Log
            </button>
          )}

          {!sessionId && elapsedSeconds > 0 && (
            <button
              type="button"
              onClick={() => setElapsedSeconds(0)}
              className="arc-spring-btn inline-flex h-12 items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-4 text-xs font-medium text-[var(--arc-text-secondary)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          )}
        </div>
      </div>

      {/* Subtle Footer Hint */}
      <p className="arc-mono text-[10px] uppercase tracking-widest text-[var(--arc-text-muted)]">
        Press <kbd className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface)] px-1.5 py-0.5 text-[10px]">Esc</kbd> to return to Today (timer keeps running)
      </p>
    </div>
  );
}
