import React from 'react';
import { cn } from '@/components/ui/Primitives';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';

export type ArcLogoTone = 'auto' | 'dark' | 'light' | 'mono';

/**
 * ARC Mascot Brand Mark (uses the detailed coral-red arch companion SVG).
 */
export function ArcMark({
  className,
  state = 'idle',
  animate = true,
  title = 'ARC emblem',
}: {
  className?: string;
  tone?: ArcLogoTone;
  framed?: boolean;
  state?: ArcCompanionState;
  animate?: boolean;
  title?: string;
}) {
  return (
    <ArcCompanion
      state={state}
      animate={animate}
      title={title}
      className={cn('h-9 w-9', className)}
    />
  );
}

/**
 * Custom Geometric ARC Wordmark (vector paths tuned to the brand typography).
 */
export function ArcWordmark({
  className,
  tone = 'auto',
}: {
  className?: string;
  tone?: ArcLogoTone;
}) {
  const isMono = tone === 'mono';
  const ink = isMono
    ? 'currentColor'
    : tone === 'light'
    ? '#222222'
    : tone === 'dark'
    ? '#FAF3E1'
    : 'var(--arc-text, #FAF3E1)';
  const accent = isMono ? 'currentColor' : '#FF6D1F';

  return (
    <svg
      viewBox="0 0 80 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="ARC"
      className={cn('shrink-0', className)}
    >
      {/* Custom A with arched horizon chord */}
      <path
        d="M2.5 21 L11 3.2 L19.5 21"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="miter"
      />
      <path
        d="M6.8 16.4 Q11 13.4 15.2 16.4"
        stroke={accent}
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Custom architectural R */}
      <path
        d="M28.5 21 V3.2 H38.2 C42.4 3.2 44.8 5.4 44.8 8.7 C44.8 12 42.4 14.1 38.2 14.1 H28.5"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M37.4 14.1 L44.8 21"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinecap="round"
      />

      {/* Custom wide open-arc C echoing the primary command ring */}
      <path
        d="M70.6 6.2 A10 8.9 0 1 0 70.6 17.8"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <circle cx="74.5" cy="12" r="2.1" fill={accent} />
    </svg>
  );
}

/**
 * Combined ARC Brand Lockup observing the 1x height spacing proportion.
 */
export function ArcLogo({
  variant = 'lockup',
  tone = 'auto',
  subtitle,
  clearSpace = false,
  className,
  markClassName,
  state = 'idle',
  animate = true,
}: {
  variant?: 'mark' | 'wordmark' | 'lockup';
  tone?: ArcLogoTone;
  subtitle?: string;
  clearSpace?: boolean;
  className?: string;
  markClassName?: string;
  state?: ArcCompanionState;
  animate?: boolean;
}) {
  if (variant === 'mark') {
    return (
      <ArcMark
        tone={tone}
        state={state}
        animate={animate}
        className={cn('h-9 w-9', clearSpace && 'p-1', className, markClassName)}
      />
    );
  }

  if (variant === 'wordmark') {
    return <ArcWordmark tone={tone} className={cn('h-5 w-auto', className)} />;
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2.5',
        clearSpace && 'px-4 py-2',
        className
      )}
    >
      <ArcMark
        tone={tone}
        state={state}
        animate={animate}
        className={cn('h-9 w-9', markClassName)}
      />
      <div className="flex flex-col">
        <ArcWordmark tone={tone} className="h-[18px] w-auto" />
        {subtitle && (
          <span className="mt-0.5 text-[10px] font-medium tracking-[0.14em] uppercase text-[var(--arc-text-secondary)]">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
