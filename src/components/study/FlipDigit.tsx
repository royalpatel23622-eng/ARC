'use client';

import React, { useState } from 'react';
import { cn } from '@/components/ui/Primitives';

/**
 * Reusable continuous split-flap panel for the ARC Focus Dock.
 * Displays a full 2-digit (or 3-digit) group on a single wide charcoal flap card
 * with heavyweight un-slashed rounded sans-serif digits, warm ivory color,
 * and layered physical flap edges peeking underneath.
 * - Uses React's render-phase previous-prop pattern so only changed groups flip.
 * - Under prefers-reduced-motion: reduce, swaps instantaneously without 3D motion.
 */
export const FlipDigit = React.memo(function FlipDigit({
  digit,
  size = 'compact',
  compactScale = false,
  className,
}: {
  digit: string;
  size?: 'compact' | 'expanded';
  /** Slightly tighten font when showing 3-digit custom minute groups (e.g. "120"). */
  compactScale?: boolean;
  className?: string;
}) {
  const [flap, setFlap] = useState({
    current: digit,
    previous: digit,
    flipId: 0,
  });

  if (flap.current !== digit) {
    setFlap({
      previous: flap.current,
      current: digit,
      flipId: flap.flipId + 1,
    });
  }

  const glyphClasses = cn(
    'arc-dock-digits select-none flex items-center justify-center w-full text-center',
    size === 'expanded'
      ? compactScale
        ? 'text-[clamp(3.9rem,11.5vw,6.8rem)]'
        : 'text-[clamp(4.9rem,14.5vw,8.7rem)]'
      : compactScale
        ? 'text-[clamp(2.55rem,7.2vw,3.45rem)]'
        : 'text-[clamp(3.3rem,9.2vw,4.35rem)]'
  );

  return (
    <span className={cn('relative inline-block flex-1 min-w-0', className)} aria-hidden="true">
      {/* Physical stacked flap-card ridges peeking cleanly beneath the main panel */}
      <span
        className={cn(
          'pointer-events-none absolute left-[6px] right-[6px] -bottom-[7px] h-[8px] bg-[#0f0d0b] shadow-[0_5px_9px_rgba(0,0,0,0.6)]',
          size === 'expanded' ? 'rounded-b-[20px]' : 'rounded-b-[13px]'
        )}
      />
      <span
        className={cn(
          'pointer-events-none absolute left-[3px] right-[3px] -bottom-[4px] h-[8px] bg-[#191613] border border-t-0 border-[rgba(255,240,212,0.08)]',
          size === 'expanded' ? 'rounded-b-[21px]' : 'rounded-b-[14px]'
        )}
      />

      <span
        className={cn(
          'arc-flip-card relative z-10 block w-full',
          size === 'expanded'
            ? 'h-[clamp(6.8rem,18.5vw,11.4rem)] rounded-[22px]'
            : 'h-[clamp(4.5rem,12vw,5.7rem)]'
        )}
      >
        {/* Standard 3D Split-Flap Layers */}
        <span className="arc-flip-3d-layers absolute inset-0">
          {/* Static top half: always shows NEW value */}
          <span
            className={cn(
              'arc-flip-half-top',
              size === 'expanded' && 'rounded-t-[21px]'
            )}
          >
            <span className={cn(glyphClasses, 'h-[200%]')}>{flap.current}</span>
          </span>

          {/* Static bottom half: shows OLD value until animated bottom flap lands */}
          <span
            className={cn(
              'arc-flip-half-bottom',
              size === 'expanded' && 'rounded-b-[21px]'
            )}
          >
            <span className={cn(glyphClasses, 'h-[200%] -translate-y-1/2')}>
              {flap.flipId > 0 ? flap.previous : flap.current}
            </span>
          </span>

          {/* Animated flap halves mount ONLY when this panel's value actually changes */}
          {flap.flipId > 0 && (
            <React.Fragment key={flap.flipId}>
              <span
                className={cn(
                  'arc-flip-half-top arc-flap-anim-top',
                  size === 'expanded' && 'rounded-t-[21px]'
                )}
              >
                <span className={cn(glyphClasses, 'h-[200%]')}>{flap.previous}</span>
              </span>
              <span
                className={cn(
                  'arc-flip-half-bottom arc-flap-anim-bottom',
                  size === 'expanded' && 'rounded-b-[21px]'
                )}
              >
                <span className={cn(glyphClasses, 'h-[200%] -translate-y-1/2')}>
                  {flap.current}
                </span>
              </span>
            </React.Fragment>
          )}
        </span>

        {/* Instant non-animated value shown strictly under prefers-reduced-motion */}
        <span
          className={cn(
            'arc-flip-reduced-only absolute inset-0 items-center justify-center',
            glyphClasses
          )}
        >
          {flap.current}
        </span>

        {/* Crisp horizontal split seam across the middle of the panel */}
        <span className="arc-flip-seam" />
      </span>
    </span>
  );
});

export const FlipPanel = FlipDigit;
