import React from 'react';
import { cn } from '@/components/ui/Primitives';

export type ArcLogoTone = 'auto' | 'dark' | 'light' | 'mono';

/**
 * Geometric ARC Symbol:
 * - Calibrated split command arch
 * - Architectural hollow apex legs
 * - ARC Orange horizon chord (#FF6D1F) intersecting the interior
 */
export function ArcMark({
  className,
  tone = 'auto',
  framed = true,
  title = 'ARC emblem',
}: {
  className?: string;
  tone?: ArcLogoTone;
  framed?: boolean;
  title?: string;
}) {
  const isMono = tone === 'mono';
  const strokePrimary = isMono
    ? 'currentColor'
    : tone === 'light'
    ? '#222222'
    : '#FAF3E1';
  const accentColor = isMono ? 'currentColor' : '#FF6D1F';
  const bgFill = framed
    ? isMono
      ? 'transparent'
      : tone === 'light'
      ? '#F5E7C6'
      : '#222222'
    : 'transparent';
  const frameStroke = framed
    ? isMono
      ? 'currentColor'
      : tone === 'light'
      ? '#D8C8A3'
      : '#363532'
    : 'none';

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={cn('shrink-0', className)}
    >
      {framed && (
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="6"
          fill={bgFill}
          stroke={frameStroke}
          strokeWidth="1.5"
        />
      )}
      {/* Split 260° precision command arch framing top keystone */}
      <path
        d="M15.2 46.2 A22 22 0 0 1 26.5 10.7"
        stroke={strokePrimary}
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      <path
        d="M37.5 10.7 A22 22 0 0 1 48.8 46.2"
        stroke={strokePrimary}
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      {/* Hollow architectural apex */}
      <path
        d="M22.2 46.5 L32 20.5 L41.8 46.5"
        stroke={strokePrimary}
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="miter"
      />
      {/* Burnt-orange horizon arc chord */}
      <path
        d="M26.2 38.6 Q32 34.4 37.8 38.6"
        stroke={accentColor}
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      {/* Precision orbital keystone node centered in upper breach */}
      <circle cx="32" cy="10" r="2.7" fill={accentColor} />
    </svg>
  );
}

/**
 * Custom Geometric ARC Wordmark (vector paths tuned to the symbol's arc tension).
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
}: {
  variant?: 'mark' | 'wordmark' | 'lockup';
  tone?: ArcLogoTone;
  subtitle?: string;
  clearSpace?: boolean;
  className?: string;
  markClassName?: string;
}) {
  if (variant === 'mark') {
    return (
      <ArcMark
        tone={tone}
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
        'inline-flex items-center gap-3',
        clearSpace && 'px-4 py-2',
        className
      )}
    >
      <ArcMark tone={tone} className={cn('h-9 w-9', markClassName)} />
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
