'use client';

import React from 'react';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { FlipPanel } from '@/components/study/FlipDigit';
import { cn } from '@/components/ui/Primitives';

export type FocusDockVisualState =
  | 'ready'
  | 'focus'
  | 'paused'
  | 'break'
  | 'saving'
  | 'completed'
  | 'error';

function formatReadableDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

/**
 * ARC Focus Dock — Sculpted retro two-panel split-flap desk clock matching the reference.
 * - Two wide continuous charcoal flap cards ("25" : "00") filling the recessed display bay.
 * - Thick warm ivory-to-beige casing (Charcoal-refined in dark mode), subtle grain, sculpted bevels.
 * - Two rounded orange feet + soft floor contact shadow underneath.
 * - Raised cream status pill embedded cleanly along the lower bezel edge.
 * - Original animated ArcCompanion physically perched on the top-right casing corner.
 * - Segmented START -> FINISH horizontal progress track derived from real timer elapsed/total.
 */
export function StudyFocusDock({
  remainingSeconds,
  elapsedSeconds,
  totalSeconds,
  visualState,
  mascotState,
  statusLabel,
  size = 'compact',
  showHeading = true,
  followCursor = false,
}: {
  remainingSeconds: number;
  elapsedSeconds: number;
  totalSeconds: number;
  visualState: FocusDockVisualState;
  mascotState: ArcCompanionState;
  statusLabel?: string;
  size?: 'compact' | 'expanded';
  showHeading?: boolean;
  followCursor?: boolean;
}) {
  const safeTotal = Math.max(1, totalSeconds);
  const clampedRemaining = Math.max(0, Math.floor(remainingSeconds));
  const clampedElapsed = Math.max(0, Math.min(safeTotal, Math.floor(elapsedSeconds)));

  // Progress strictly follows elapsed study time (0% ready, freezes paused, 100% completed)
  const rawProgressPct =
    visualState === 'ready'
      ? 0
      : visualState === 'completed'
        ? 100
        : Math.max(0, Math.min(100, (clampedElapsed / safeTotal) * 100));

  const minutes = Math.floor(clampedRemaining / 60);
  const seconds = clampedRemaining % 60;
  const minutesText = String(minutes).padStart(2, '0');
  const secondsText = String(seconds).padStart(2, '0');
  const isThreeDigitMins = minutesText.length >= 3;

  const resolvedStatusLabel =
    statusLabel ||
    (visualState === 'error'
      ? 'Save failed'
      : visualState === 'saving'
        ? 'Saving…'
        : visualState === 'completed'
          ? 'Completed'
          : visualState === 'break'
            ? 'Break'
            : visualState === 'paused'
              ? 'Paused'
              : visualState === 'focus'
                ? 'Focusing'
                : 'Ready to focus');

  const statusDotClass =
    visualState === 'error'
      ? 'bg-[var(--arc-danger)]'
      : visualState === 'completed' || visualState === 'break'
        ? 'bg-[var(--arc-success)]'
        : visualState === 'paused' || visualState === 'saving'
          ? 'bg-[var(--arc-warning)]'
          : 'bg-[var(--arc-accent)]';

  const trackTooltip =
    visualState === 'ready'
      ? `0s elapsed · ${formatReadableDuration(clampedRemaining)} planned`
      : visualState === 'completed'
        ? `${formatReadableDuration(safeTotal)} completed · 0s remaining`
        : `${formatReadableDuration(clampedElapsed)} elapsed · ${formatReadableDuration(clampedRemaining)} remaining`;

  const isExpanded = size === 'expanded';
  const showRays = visualState === 'ready' || visualState === 'completed';

  return (
    <div
      className={cn(
        'w-full select-none',
        isExpanded ? 'max-w-[660px]' : 'max-w-[368px] mx-auto'
      )}
    >
      {/* Heading Row: heavy italic modern sans-serif "Focus Dock" + orange underline */}
      {showHeading && (
        <div
          className={cn(
            'relative flex items-end justify-between gap-2 px-1',
            isExpanded ? 'mb-3.5' : 'mb-1.5'
          )}
        >
          <div className="min-w-0">
            <div className="inline-block relative">
              <h3
                className={cn(
                  'arc-dock-title leading-[0.98] text-[var(--arc-text)]',
                  isExpanded ? 'text-4xl sm:text-5xl' : 'text-[27px] sm:text-[29px]'
                )}
              >
                Focus Dock
              </h3>
              {/* Short hand-drawn curved orange underline */}
              <svg
                aria-hidden="true"
                viewBox="0 0 112 10"
                className={cn(
                  'text-[var(--arc-accent)] -mt-0.5',
                  isExpanded ? 'w-32 h-2.5' : 'w-20 h-2'
                )}
                fill="none"
              >
                <path
                  d="M2 7.2C28 2.8 68 1.6 109 4.8"
                  stroke="currentColor"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <p
              className={cn(
                'text-[var(--arc-text-muted)] font-medium leading-tight mt-0.5',
                isExpanded ? 'text-sm' : 'text-[11px]'
              )}
            >
              Your cozy study companion
            </p>
          </div>
          {/* Reserve comfortable space for the perched mascot on the top-right casing corner */}
          <div
            aria-hidden="true"
            className={isExpanded ? 'h-20 w-36 shrink-0' : 'h-14 w-24 shrink-0'}
          />
        </div>
      )}

      {/* Clock Assembly (Perched Mascot + Sculpted Casing + Orange Feet + Floor Contact Shadow) */}
      <div className={cn('relative pb-3', !showHeading && (isExpanded ? 'pt-14' : 'pt-10'))}>
        {/* Original ARC Mascot physically seated on the top-right casing edge (~24% of clock width) */}
        <div
          className={cn(
            'pointer-events-none absolute z-30 flex items-start',
            isExpanded
              ? '-top-[90px] sm:-top-[104px] right-4 sm:right-8'
              : showHeading ? '-top-[58px] right-2 sm:right-3' : '-top-[23px] right-2 sm:right-3'
          )}
        >
          {showRays && (
            <svg
              aria-hidden="true"
              viewBox="0 0 28 28"
              className={cn(
                'text-[var(--arc-accent)] shrink-0',
                isExpanded ? 'h-8 w-8 -mr-1.5 mt-1' : 'h-5.5 w-5.5 -mr-1 mt-1'
              )}
              fill="none"
            >
              <path
                d="M17 4L20 12M6 10L13 15M4 21L12 20"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          )}
          <div className="relative">
            {/* Soft contact shadow grounded right onto the top cream edge */}
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full bg-[rgba(88,52,22,0.34)] blur-[3px]',
                isExpanded ? 'bottom-1.5 h-3 w-20' : 'bottom-1 h-2 w-14'
              )}
            />
            <div
              className={cn(
                'relative',
                visualState === 'completed'
                  ? 'arc-dock-hop'
                  : visualState === 'ready' || visualState === 'break'
                    ? 'arc-dock-breathe'
                    : undefined
              )}
            >
              <ArcCompanion
                state={mascotState}
                followCursor={followCursor && visualState !== 'paused'}
                animate={visualState !== 'paused'}
                className={cn(
                  'drop-shadow-[0_6px_8px_rgba(110,36,20,0.32)]',
                  isExpanded
                    ? 'h-[120px] w-[120px] sm:h-[138px] sm:w-[138px]'
                    : 'h-[78px] w-[78px] sm:h-[82px] sm:w-[82px]'
                )}
              />
            </div>
          </div>
        </div>

        {/* Soft Floor Contact Shadow beneath entire dock */}
        <div
          aria-hidden="true"
          className={cn(
            'arc-dock-floor-shadow pointer-events-none absolute left-2 right-2 bottom-0',
            isExpanded ? 'h-6' : 'h-4.5'
          )}
        />

        {/* Two Visible Rounded Orange Feet beneath left and right edges */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-0 right-0 flex justify-between z-0',
            isExpanded ? 'bottom-[3px] px-14 sm:px-20' : 'bottom-[4px] px-9'
          )}
        >
          <span
            className={cn(
              'arc-dock-foot rounded-b-full rounded-t-sm',
              isExpanded ? 'h-4.5 w-14' : 'h-3.5 w-9'
            )}
          />
          <span
            className={cn(
              'arc-dock-foot rounded-b-full rounded-t-sm',
              isExpanded ? 'h-4.5 w-14' : 'h-3.5 w-9'
            )}
          />
        </div>

        {/* Thick Sculpted Warm-Ivory Outer Casing */}
        <div
          className={cn(
            'arc-dock-casing z-10',
            isExpanded
              ? 'px-6 pt-6 pb-4 sm:px-8 sm:pt-8 sm:pb-5 rounded-[42px]'
              : 'px-4 pt-4 pb-2.5'
          )}
        >
          {/* Deep Warm-Charcoal Recessed Flip Display Bay */}
          <div
            className={cn(
              'arc-dock-screen relative flex items-center justify-center',
              isExpanded
                ? 'rounded-[28px] px-5 py-5 sm:px-7 sm:py-6 gap-3 sm:gap-4'
                : 'rounded-[22px] px-3.5 pt-2.5 pb-3.5 gap-2'
            )}
            role="timer"
            aria-live="off"
            aria-label={`${minutes} minutes and ${seconds} seconds remaining, ${resolvedStatusLabel}`}
          >
            {/* Left Machined Metal Hinge Cylinder */}
            <span
              aria-hidden="true"
              className={cn(
                'arc-dock-hinge absolute top-1/2 -translate-y-1/2 rounded-full z-20',
                isExpanded
                  ? 'left-1.5 sm:left-2 h-11 w-3 sm:h-14 sm:w-3.5'
                  : 'left-1 h-8 w-2.5'
              )}
            />
            {/* Right Machined Metal Hinge Cylinder */}
            <span
              aria-hidden="true"
              className={cn(
                'arc-dock-hinge absolute top-1/2 -translate-y-1/2 rounded-full z-20',
                isExpanded
                  ? 'right-1.5 sm:right-2 h-11 w-3 sm:h-14 sm:w-3.5'
                  : 'right-1 h-8 w-2.5'
              )}
            />

            {/* Screen-reader / E2E-accessible exact clock string */}
            <span className="sr-only" data-testid="focus-timer-clock">
              {minutesText}:{secondsText}
            </span>

            {/* Left Wide Split-Flap Panel (Minutes) */}
            <FlipPanel
              digit={minutesText}
              size={size}
              compactScale={isThreeDigitMins}
            />

            {/* Stable Bold Warm-Ivory Colon */}
            <div
              aria-hidden="true"
              className={cn(
                'flex flex-col items-center justify-center shrink-0',
                isExpanded ? 'gap-5 sm:gap-7 px-0.5' : 'gap-3 px-0.5'
              )}
            >
              <span
                className={cn(
                  'rounded-full bg-[#F8EED8] shadow-[0_2px_4px_rgba(0,0,0,0.48)]',
                  isExpanded ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-2.5 w-2.5'
                )}
              />
              <span
                className={cn(
                  'rounded-full bg-[#F8EED8] shadow-[0_2px_4px_rgba(0,0,0,0.48)]',
                  isExpanded ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-2.5 w-2.5'
                )}
              />
            </div>

            {/* Right Wide Split-Flap Panel (Seconds) */}
            <FlipPanel digit={secondsText} size={size} />
          </div>

          {/* Raised Cream Status Pill embedded cleanly along lower casing lip */}
          <div className={cn('relative z-20 flex justify-center', isExpanded ? 'mt-3.5' : 'mt-2')}>
            <div
              role="status"
              aria-live="polite"
              className={cn(
                'arc-dock-status-pill inline-flex items-center gap-1.5 rounded-full font-semibold text-[var(--arc-text-secondary)]',
                isExpanded ? 'px-5 py-1.5 text-xs' : 'px-3.5 py-0.5 text-[11px]'
              )}
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full shrink-0',
                  statusDotClass,
                  (visualState === 'focus' || visualState === 'saving') && 'arc-next-pulse'
                )}
              />
              <span>{resolvedStatusLabel}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Horizontal Segmented START -> FINISH Progress Track */}
      <div className={cn('px-1', isExpanded ? 'mt-5' : 'mt-2.5')} title={trackTooltip}>
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              'arc-mono font-bold uppercase tracking-[0.09em] text-[var(--arc-text-secondary)] shrink-0',
              isExpanded ? 'text-[11px]' : 'text-[9.5px]'
            )}
          >
            Start
          </span>

          <div
            role="progressbar"
            aria-label={`Session progress: ${trackTooltip}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(rawProgressPct)}
            aria-valuetext={trackTooltip}
            className="relative flex-1 h-4 flex items-center"
          >
            {/* Thicker warm segmented base track */}
            <div className="relative h-[7px] w-full overflow-hidden rounded-full bg-[#e6d5b8] dark:bg-[var(--arc-border)] shadow-[inset_0_1px_2px_rgba(74,48,18,0.2)]">
              {/* Elapsed Orange Fill */}
              <div
                className={cn(
                  'h-full rounded-full bg-gradient-to-r from-[#FF8C42] to-[var(--arc-accent)]',
                  visualState === 'focus' && 'transition-[width] duration-300 ease-linear',
                  visualState === 'completed' && 'transition-[width] duration-300 ease-out'
                )}
                style={{ width: `${rawProgressPct}%` }}
              />
              {/* Subtle vertical segment divisions */}
              {[20, 40, 60, 80].map((mark) => (
                <span
                  key={mark}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--arc-surface-elevated)]/75"
                  style={{ left: `${mark}%` }}
                />
              ))}
            </div>

            {/* Circular Orange Marker Thumb */}
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[#fffaf0] shadow-[0_2px_6px_rgba(255,104,26,0.55)]',
                visualState === 'error'
                  ? 'bg-[var(--arc-danger)]'
                  : visualState === 'completed'
                    ? 'bg-[var(--arc-success)]'
                    : visualState === 'paused'
                      ? 'bg-[var(--arc-warning)]'
                      : 'bg-[var(--arc-accent)]',
                visualState === 'focus' && 'transition-[left] duration-300 ease-linear',
                visualState === 'completed' && 'transition-[left] duration-300 ease-out'
              )}
              style={{ left: `${rawProgressPct}%` }}
            />
          </div>

          <span
            className={cn(
              'arc-mono font-bold uppercase tracking-[0.09em] text-[var(--arc-text-secondary)] shrink-0',
              isExpanded ? 'text-[11px]' : 'text-[9.5px]'
            )}
          >
            Finish
          </span>
        </div>
      </div>
    </div>
  );
}
