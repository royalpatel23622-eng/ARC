'use client';

import React, { useEffect, useState } from 'react';

export function formatMinutesCompact(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  if (safe < 60) return `${safe}m`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m === 0 ? `${h}h 00m` : `${h}h ${m}m`;
}

/**
 * Animated SVG progress ring for "Study Today" card matching the editorial cream/orange design.
 */
export function StudyProgressRing({
  minutesToday,
  targetMinutes,
}: {
  minutesToday: number;
  targetMinutes: number;
}) {
  const ratio = targetMinutes > 0 ? Math.min(1, minutesToday / targetMinutes) : 0;
  const radius = 56;
  const stroke = 11;
  const circumference = 2 * Math.PI * radius;
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const dashOffset = mounted ? circumference * (1 - ratio) : circumference;

  return (
    <div className="relative flex h-[138px] w-[138px] shrink-0 items-center justify-center">
      <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="var(--arc-accent)"
          strokeOpacity="0.16"
          strokeWidth={stroke}
        />
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="var(--arc-accent)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{
            transition: 'stroke-dashoffset 750ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="font-mono text-xl font-bold tracking-tight text-[var(--arc-text)] leading-none">
          {formatMinutesCompact(minutesToday)}
        </span>
        <span className="mt-1 font-mono text-[10px] text-[var(--arc-text-muted)]">
          / {targetMinutes > 0 ? formatMinutesCompact(targetMinutes) : 'no goal'}
        </span>
      </div>
    </div>
  );
}

/**
 * Compact animated semicircular segmented tick gauge matching the Command Score reference.
 */
export function CommandTickGauge({
  score,
}: {
  score: number;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const totalTicks = 32;
  const activeTicks = Math.round((clamped / 100) * totalTicks);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const cx = 110;
  const cy = 104;
  const innerR = 72;
  const outerR = 88;

  return (
    <div className="relative mx-auto w-full max-w-[216px]">
      <svg
        viewBox="0 0 220 120"
        className="w-full h-auto block"
        role="img"
        aria-label={`Command score ${clamped} out of 100`}
      >
        {Array.from({ length: totalTicks }, (_, i) => {
          const angleDeg = 180 + (i / (totalTicks - 1)) * 180;
          const rad = (angleDeg * Math.PI) / 180;
          const x1 = cx + Math.cos(rad) * innerR;
          const y1 = cy + Math.sin(rad) * innerR;
          const x2 = cx + Math.cos(rad) * outerR;
          const y2 = cy + Math.sin(rad) * outerR;
          const isActive = mounted && i < activeTicks;
          return (
            <line
              key={i}
              x1={x1.toFixed(1)}
              y1={y1.toFixed(1)}
              x2={x2.toFixed(1)}
              y2={y2.toFixed(1)}
              stroke={isActive ? 'var(--arc-accent)' : 'var(--arc-border-strong)'}
              strokeOpacity={isActive ? 1 : 0.45}
              strokeWidth="3.6"
              strokeLinecap="round"
              style={{
                transition: `stroke 260ms ease ${i * 14}ms, stroke-opacity 260ms ease ${i * 14}ms`,
              }}
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-x-0 bottom-2 flex items-baseline justify-center gap-1">
        <span className="font-mono text-3xl sm:text-[34px] font-bold tracking-tight text-[var(--arc-text)] leading-none">
          {clamped}
        </span>
        <span className="font-mono text-xs font-medium text-[var(--arc-text-muted)]">
          / 100
        </span>
      </div>
    </div>
  );
}
