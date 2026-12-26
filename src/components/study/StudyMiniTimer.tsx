'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import {
  computeTimerTick,
  type FocusTimerState,
  formatCountdownClock,
} from '@/lib/domain/focus-timer';

const TIMER_KEY_PREFIX = 'arc.focusTimer.';

function findCachedActiveTimer(): FocusTimerState | null {
  if (typeof window === 'undefined') return null;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(TIMER_KEY_PREFIX)) continue;
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as FocusTimerState;
      if (parsed && (parsed.status === 'running' || parsed.status === 'paused') && parsed.sessionId) {
        return parsed;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Optional floating mini timer shown when navigating to other ARC pages during an active Study session.
 * Zero network calls — reads strictly from the existing local timer cache.
 */
export function StudyMiniTimer() {
  const pathname = usePathname() ?? '';
  const [timer, setTimer] = useState<FocusTimerState | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [dismissedSessionId, setDismissedSessionId] = useState<string | null>(null);

  useEffect(() => {
    if (pathname.startsWith('/study')) {
      return;
    }
    const sync = () => {
      const found = findCachedActiveTimer();
      setTimer(found);
      setNowMs(Date.now());
    };
    const initId = requestAnimationFrame(sync);
    const id = window.setInterval(sync, 1000);
    return () => {
      cancelAnimationFrame(initId);
      window.clearInterval(id);
    };
  }, [pathname]);

  if (
    pathname.startsWith('/study') ||
    !timer ||
    timer.sessionId === dismissedSessionId
  ) {
    return null;
  }

  const tick = computeTimerTick(timer, nowMs);

  return (
    <div className="arc-modal-enter fixed right-3 bottom-[calc(4.9rem+env(safe-area-inset-bottom))] md:bottom-5 md:right-5 z-40">
      <div className="arc-liquid-glass-panel flex items-center gap-2 rounded-full border border-[var(--arc-accent)]/40 px-3 py-1.5 shadow-xl">
        <Link
          href="/study?tab=focus"
          className="flex items-center gap-2 min-w-0"
          aria-label="Return to active Study focus timer"
        >
          <ArcCompanion
            state={timer.status === 'running' ? 'focused' : 'idle'}
            className="h-6 w-6 shrink-0"
            preserveGrain={false}
          />
          <span className="arc-mono text-xs font-bold tabular-nums text-[var(--arc-text)]">
            {formatCountdownClock(tick.remainingSeconds)}
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-accent-text)]">
            {timer.status === 'running' ? 'Live' : 'Paused'}
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setDismissedSessionId(timer.sessionId)}
          aria-label="Hide mini timer"
          className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
