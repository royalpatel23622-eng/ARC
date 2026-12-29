'use client';

import React, { useId } from 'react';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { cn } from '@/components/ui/Primitives';

export type FocusOrbVisualState =
  | 'ready'
  | 'focus'
  | 'paused'
  | 'break'
  | 'completed'
  | 'error';

/**
 * Tactile precision-clock ARC Focus Orb dial matching the reference design.
 * - Progress represents REMAINING time derived strictly from real timer timestamps:
 *   - Ready: full 360° ring
 *   - Running: shrinks smoothly toward 0 as remainingSeconds -> 0
 *   - Paused: freezes cleanly in place
 *   - Completed: celebrates only after server save succeeds
 * - Original animated ArcCompanion sits above the digits with synchronized shadow.
 * - Full light (Warm Ivory) & dark (Charcoal) theme support + reduced-motion safe.
 */
export function StudyFocusRing({
  remainingFraction,
  visualState,
  mascotState,
  clockText,
  statusText,
  size = 228,
  showMascot = true,
  followCursor = false,
}: {
  /** Exact fraction of time remaining (0..1), derived from authoritative timer timestamps. */
  remainingFraction: number;
  visualState: FocusOrbVisualState;
  mascotState: ArcCompanionState;
  clockText: string;
  statusText: string;
  size?: number;
  showMascot?: boolean;
  followCursor?: boolean;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const dialGradId = `${uid}-dial`;
  const bezelGradId = `${uid}-bezel`;
  const haloGradId = `${uid}-halo`;

  const clamped =
    visualState === 'ready' || visualState === 'completed'
      ? 1
      : Math.max(0, Math.min(1, remainingFraction));

  // Geometry in a crisp 280x260 viewBox (extra width holds the left/right watch lugs!)
  const cx = 140;
  const cy = 130;
  const ringR = 99;
  const circumference = 2 * Math.PI * ringR;
  const dashOffset = circumference * (1 - clamped);

  // Moving marker bead sits strictly on the leading tip of the remaining-time arc.
  // Keeping the bead fixed at 12 o'clock and rotating its <g> clockwise keeps CSS transitions
  // in exact lockstep with stroke-dashoffset.
  const elapsedFraction = 1 - clamped;
  const markerAngleDeg = elapsedFraction * 360;

  const totalTicks = 60;
  const statusDotClass =
    visualState === 'error'
      ? 'bg-[var(--arc-danger)]'
      : visualState === 'completed' || visualState === 'break'
        ? 'bg-[var(--arc-success)]'
        : visualState === 'paused'
          ? 'bg-[var(--arc-warning)]'
          : 'bg-[var(--arc-accent)]';

  const shouldFloatMascot =
    visualState === 'ready' || visualState === 'break' || visualState === 'completed';

  return (
    <div
      className="relative mx-auto flex items-center justify-center select-none"
      style={{
        width: size,
        maxWidth: '100%',
        aspectRatio: '280 / 260',
      }}
    >
      {/* Subtle warm ambient backlight aura behind the dial */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-[8%] rounded-full blur-2xl transition-opacity duration-300',
          visualState === 'focus'
            ? 'opacity-45 bg-[var(--arc-accent)]'
            : visualState === 'completed'
              ? 'opacity-50 bg-[var(--arc-success)]'
              : visualState === 'error'
                ? 'opacity-35 bg-[var(--arc-danger)]'
                : 'opacity-28 bg-[var(--arc-accent)]'
        )}
      />

      <svg
        viewBox="0 0 280 260"
        className="relative h-full w-full block overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={bezelGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--arc-surface-elevated)" />
            <stop offset="100%" stopColor="var(--arc-surface-muted)" />
          </linearGradient>
          <radialGradient id={dialGradId} cx="50%" cy="38%" r="65%">
            <stop offset="0%" stopColor="var(--arc-surface-elevated)" />
            <stop offset="100%" stopColor="var(--arc-bg)" />
          </radialGradient>
          <radialGradient id={haloGradId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--arc-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--arc-accent)" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Tactile Left & Right Side Lugs with tiny brass pin rivets */}
        <g>
          {/* Left lug */}
          <path
            d="M27 109 Q12 109 12 121 L12 139 Q12 151 27 151 L38 151 L38 109 Z"
            fill={`url(#${bezelGradId})`}
            stroke="var(--arc-border-strong)"
            strokeWidth="1.2"
          />
          <line x1="17" y1="126" x2="24" y2="126" stroke="var(--arc-border-strong)" strokeWidth="1.2" strokeLinecap="round" />
          <line x1="17" y1="134" x2="24" y2="134" stroke="var(--arc-border-strong)" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="29" cy="130" r="2.6" fill="var(--arc-warning)" opacity="0.85" />

          {/* Right lug */}
          <path
            d="M253 109 Q268 109 268 121 L268 139 Q268 151 253 151 L242 151 L242 109 Z"
            fill={`url(#${bezelGradId})`}
            stroke="var(--arc-border-strong)"
            strokeWidth="1.2"
          />
          <line x1="256" y1="126" x2="263" y2="126" stroke="var(--arc-border-strong)" strokeWidth="1.2" strokeLinecap="round" />
          <line x1="256" y1="134" x2="263" y2="134" stroke="var(--arc-border-strong)" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="251" cy="130" r="2.6" fill="var(--arc-warning)" opacity="0.85" />
        </g>

        {/* Outer Dimensional Bezel */}
        <circle
          cx={cx}
          cy={cy}
          r="116"
          fill={`url(#${bezelGradId})`}
          stroke="var(--arc-border-strong)"
          strokeWidth="1.5"
        />
        <circle
          cx={cx}
          cy={cy}
          r="107"
          fill="none"
          stroke="var(--arc-border)"
          strokeWidth="1"
        />

        {/* Inner Cream / Charcoal Dial Face */}
        <circle
          cx={cx}
          cy={cy}
          r="102"
          fill={`url(#${dialGradId})`}
          stroke="var(--arc-border)"
          strokeWidth="0.9"
        />

        {/* Warm Sunburst Halo behind the mascot */}
        {showMascot && (
          <g opacity={visualState === 'focus' ? 0.55 : visualState === 'paused' ? 0.4 : 0.9}>
            <circle cx={cx} cy={cy - 34} r="36" fill={`url(#${haloGradId})`} />
            {Array.from({ length: 12 }, (_, idx) => {
              const deg = -165 + idx * 14;
              const rad = (deg * Math.PI) / 180;
              const x1 = cx + Math.cos(rad) * 20;
              const y1 = cy - 34 + Math.sin(rad) * 20;
              const x2 = cx + Math.cos(rad) * 40;
              const y2 = cy - 34 + Math.sin(rad) * 40;
              return (
                <line
                  key={idx}
                  x1={x1.toFixed(1)}
                  y1={y1.toFixed(1)}
                  x2={x2.toFixed(1)}
                  y2={y2.toFixed(1)}
                  stroke="var(--arc-accent)"
                  strokeOpacity="0.16"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              );
            })}
          </g>
        )}

        {/* 60 Fine Precision Clock Ticks (major marks at 12, 3, 6, 9) */}
        {Array.from({ length: totalTicks }, (_, i) => {
          const isQuarter = i % 15 === 0;
          const isHour = i % 5 === 0;
          const deg = -90 + (i / totalTicks) * 360;
          const rad = (deg * Math.PI) / 180;
          const outer = 93.5;
          const inner = isQuarter ? 81 : isHour ? 86 : 88.5;
          const x1 = cx + Math.cos(rad) * inner;
          const y1 = cy + Math.sin(rad) * inner;
          const x2 = cx + Math.cos(rad) * outer;
          const y2 = cy + Math.sin(rad) * outer;
          return (
            <line
              key={i}
              x1={x1.toFixed(1)}
              y1={y1.toFixed(1)}
              x2={x2.toFixed(1)}
              y2={y2.toFixed(1)}
              stroke={isQuarter ? 'var(--arc-warning)' : 'var(--arc-border-strong)'}
              strokeOpacity={isQuarter ? 0.85 : isHour ? 0.6 : 0.45}
              strokeWidth={isQuarter ? '2.2' : isHour ? '1.3' : '0.9'}
              strokeLinecap="round"
            />
          );
        })}

        {/* Track Ring behind active orange progress */}
        <circle
          cx={cx}
          cy={cy}
          r={ringR}
          fill="none"
          stroke="var(--arc-accent)"
          strokeOpacity="0.15"
          strokeWidth="4.6"
        />

        {/* Vivid Orange Remaining-Time Progress Ring (clockwise shrinking from 12 o'clock) */}
        <circle
          cx={cx}
          cy={cy}
          r={ringR}
          fill="none"
          stroke={
            visualState === 'error'
              ? 'var(--arc-danger)'
              : visualState === 'completed'
                ? 'var(--arc-success)'
                : visualState === 'paused'
                  ? 'var(--arc-warning)'
                  : 'var(--arc-accent)'
          }
          strokeWidth="4.6"
          strokeLinecap="round"
          strokeOpacity={clamped <= 0.001 ? 0 : 1}
          strokeDasharray={circumference}
          strokeDashoffset={-dashOffset}
          transform={`rotate(-90 ${cx} ${cy})`}
          className={cn(
            visualState === 'focus' && 'transition-[stroke-dashoffset] duration-300 ease-linear',
            visualState === 'ready' && 'transition-[stroke-dashoffset] duration-300 ease-out'
          )}
        />

        {/* Moving Marker Bead synced exactly to remaining-time tip */}
        <g
          style={{
            transform: `rotate(${markerAngleDeg}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
          }}
          className={cn(
            visualState === 'focus' && 'transition-transform duration-300 ease-linear',
            visualState === 'ready' && 'transition-transform duration-300 ease-out'
          )}
        >
          <circle
            cx={cx}
            cy={cy - ringR}
            r="5.6"
            fill={
              visualState === 'error'
                ? 'var(--arc-danger)'
                : visualState === 'completed'
                  ? 'var(--arc-success)'
                  : visualState === 'paused'
                    ? 'var(--arc-warning)'
                    : 'var(--arc-accent)'
            }
          />
          <circle
            cx={cx}
            cy={cy - ringR}
            r="2.4"
            fill="var(--arc-surface-elevated)"
          />
        </g>
      </svg>

      {/* Center Content Overlay: Original Animated Mascot + Countdown Digits + Status */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1 px-6 text-center">
        {showMascot && (
          <div className="flex flex-col items-center -mt-1 mb-0.5">
            <div
              className={cn(
                shouldFloatMascot && 'arc-roam-float',
                visualState === 'completed' && 'arc-check-pop'
              )}
            >
              <ArcCompanion
                state={mascotState}
                followCursor={followCursor}
                animate={visualState !== 'paused'}
                className={cn(
                  'drop-shadow-[0_6px_12px_rgba(238,89,81,0.3)]',
                  size >= 260 ? 'h-16 w-16' : 'h-12 w-12'
                )}
              />
            </div>
            <div
              aria-hidden="true"
              className={cn(
                'arc-roam-shadow h-1.5 rounded-full -mt-0.5',
                size >= 260 ? 'w-10' : 'w-8',
                shouldFloatMascot && 'arc-roam-shadow-float'
              )}
            />
          </div>
        )}

        <div
          className={cn(
            'font-mono font-bold tracking-tight tabular-nums leading-none text-[var(--arc-text)]',
            size >= 260 ? 'text-5xl' : 'text-[34px] sm:text-[38px]'
          )}
          data-testid="focus-timer-clock"
        >
          {clockText}
        </div>

        <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--arc-text-secondary)]">
          <span
            className={cn(
              'h-2 w-2 rounded-full shrink-0',
              statusDotClass,
              visualState === 'focus' && 'arc-next-pulse'
            )}
          />
          <span>{statusText}</span>
        </div>
      </div>
    </div>
  );
}
