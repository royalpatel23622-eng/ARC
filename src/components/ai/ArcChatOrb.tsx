'use client';

import React from 'react';
import { cn } from '@/components/ui/Primitives';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';


export type ArcOrbVisualState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'success'
  | 'awaiting_approval'
  | 'paused'
  | 'paused_inactivity'
  | 'error';

interface ArcChatOrbProps {
  state: ArcOrbVisualState;
  variant: 'hero' | 'compact';
  continuousMode?: boolean;
  liveCaption?: string;
  onClick?: () => void;
  className?: string;
}

export function getOrbStatusLabel(state: ArcOrbVisualState, continuousMode?: boolean, liveCaption?: string): string {
  switch (state) {
    case 'listening':
      return liveCaption?.trim() || (continuousMode ? 'Listening continuously…' : 'Listening…');
    case 'thinking':
      return 'Thinking…';
    case 'speaking':
      return 'Speaking…';
    case 'success':
      return 'Done';
    case 'awaiting_approval':
      return 'Awaiting confirmation';
    case 'paused_inactivity':
      return 'Voice paused (idle)';
    case 'paused':
      return 'Voice paused';
    case 'error':
      return 'Voice interrupted · Retry or type below';
    default:
      return continuousMode ? 'Voice ready (continuous)' : 'Ready when you are';
  }
}

function toCompanionState(state: ArcOrbVisualState): ArcCompanionState {
  switch (state) {
    case 'thinking':
    case 'awaiting_approval':
      return 'thinking';
    case 'speaking':
    case 'listening':
      return 'speaking';
    case 'success':
      return 'success';
    case 'error':
      return 'error';
    default:
      return 'idle';
  }
}

export function ArcChatOrb({
  state,
  variant,
  onClick,
  className,
}: ArcChatOrbProps) {
  const isHero = variant === 'hero';
  const sizeClass = isHero
    ? 'h-28 w-28 sm:h-36 sm:w-36 xl:h-40 xl:w-40'
    : 'h-10 w-10 sm:h-11 sm:w-11';
  const companionState = toCompanionState(state);

  const primary =
    state === 'error'
      ? '#E46C64'
      : state === 'success' || state === 'speaking'
        ? '#52AD76'
        : state === 'paused' || state === 'paused_inactivity'
          ? '#B89B72'
          : state === 'awaiting_approval'
            ? '#E0A73B'
            : '#FF6D1F';

  const secondary =
    state === 'error'
      ? '#FF8A65'
      : state === 'success'
        ? '#94E2B8'
        : state === 'speaking'
          ? '#FF9E57'
          : state === 'listening'
            ? '#FFC371'
            : state === 'thinking'
              ? '#FFD29D'
              : '#F5E7C6';

  return (
    <button
      type="button"
      onClick={onClick}
      data-flip-id="arc-orb"
      data-orb-state={state}
      data-orb-variant={variant}
      aria-label={`ARC companion status: ${state}`}
      className={cn(
        'arc-orb-root relative inline-flex shrink-0 items-center justify-center rounded-full cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--arc-accent)]',
        sizeClass,
        className
      )}
    >
      {/* Ambient soft radial aura */}
      <span
        aria-hidden="true"
        className="arc-orb-aura pointer-events-none absolute -inset-3 rounded-full"
        style={{
          background: `radial-gradient(circle, ${primary}44 0%, ${secondary}20 46%, transparent 72%)`,
          opacity: state === 'paused' || state === 'paused_inactivity' ? 0.35 : 0.9,
        }}
      />

      {/* Soft glass halo ring */}
      <span
        aria-hidden="true"
        className="arc-orb-shell pointer-events-none absolute inset-0 rounded-full border"
        style={{
          borderColor: `${primary}44`,
          background: `radial-gradient(120% 120% at 30% 25%, ${secondary}22 0%, ${primary}12 48%, rgba(34,34,34,0.06) 100%)`,
          boxShadow: isHero
            ? `inset 0 1px 18px ${secondary}32, 0 20px 50px -22px ${primary}70`
            : `inset 0 1px 8px ${secondary}28, 0 6px 18px -8px ${primary}75`,
        }}
      />

      {/* Orbiting subtle status ring */}
      <svg
        viewBox="0 0 200 200"
        className="arc-orb-ring pointer-events-none absolute inset-0 h-full w-full"
        fill="none"
      >
        <defs>
          <linearGradient id={`arc-orb-ring-${variant}`} x1="20" y1="20" x2="180" y2="180" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={primary} stopOpacity="0.95" />
            <stop offset="55%" stopColor={secondary} stopOpacity="0.7" />
            <stop offset="100%" stopColor={primary} stopOpacity="0.2" />
          </linearGradient>
        </defs>
        <circle
          cx="100"
          cy="100"
          r={isHero ? 90 : 86}
          stroke={`url(#arc-orb-ring-${variant})`}
          strokeWidth={isHero ? (state === 'thinking' ? 3.5 : 2) : 6}
          strokeDasharray={state === 'thinking' ? '85 55 40 35' : state === 'listening' ? '140 28' : undefined}
          strokeLinecap="round"
        />
      </svg>

      {/* Inline Animated ARC Mascot Companion */}
      <ArcCompanion
        state={companionState}
        animate={state !== 'paused' && state !== 'paused_inactivity'}
        preserveGrain={isHero}
        className={cn(
          'relative z-10',
          isHero ? 'h-[82%] w-[82%]' : 'h-[86%] w-[86%]'
        )}
      />
    </button>
  );
}
