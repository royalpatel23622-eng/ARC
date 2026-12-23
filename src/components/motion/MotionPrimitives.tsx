'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { cn } from '@/components/ui/Primitives';

gsap.registerPlugin(useGSAP);

/**
 * Inert stub retained for compatibility so dark/light matte canvas has zero ambient orbs.
 */
export function LiquidBackground() {
  return null;
}

/**
 * Smooth GSAP route transition respecting prefers-reduced-motion.
 */
export function PageTransition({
  routeKey,
  className,
  children,
}: {
  routeKey: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        if (!ref.current) return;
        gsap.fromTo(
          ref.current,
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.26, ease: 'power2.out', clearProps: 'transform,opacity' }
        );
      });
      return () => mm.revert();
    },
    { scope: ref, dependencies: [routeKey] }
  );

  return (
    <div ref={ref} key={routeKey} className={cn('arc-page-enter', className)}>
      {children}
    </div>
  );
}

/**
 * Gentle opacity entrance wrapper for cards & lists.
 */
export function StaggerItem({
  index = 0,
  className,
  children,
}: {
  index?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn('arc-stagger-enter', className)}
      style={{ '--stagger': Math.min(index, 10) } as React.CSSProperties}
    >
      {children}
    </div>
  );
}

/**
 * Tabular numeral counter respecting prefers-reduced-motion.
 */
export function AnimatedNumber({
  value,
  suffix = '',
  prefix = '',
  decimals = 0,
}: {
  value: number;
  suffix?: string;
  prefix?: string;
  decimals?: number;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      queueMicrotask(() => setDisplay(value));
      return;
    }

    let rafId = 0;
    const startVal = 0;
    const duration = 360;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      const next = startVal + (value - startVal) * eased;
      setDisplay(next);
      if (elapsed < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  const formatted =
    decimals > 0 ? display.toFixed(decimals) : String(Math.round(display));

  return (
    <span className="arc-mono tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/**
 * Editorial focus ring using ARC Orange (#FF6D1F) when active.
 */
export function FocusRingProgress({
  progressPercent,
  active,
  children,
}: {
  progressPercent: number;
  active: boolean;
  children: React.ReactNode;
}) {
  const size = 212;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, progressPercent));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center py-3">
      <div
        className="relative flex items-center justify-center rounded-full"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--arc-border)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={active ? 'var(--arc-accent)' : 'var(--arc-success)'}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            style={{
              transition: 'stroke-dashoffset 480ms ease-out',
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Semicircular readiness / score gauge with ghosted 0 state when empty.
 */
export function ReadinessGauge({
  value,
  label,
  tone = 'green',
}: {
  value: number;
  label?: string;
  tone?: 'green' | 'amber' | 'accent';
}) {
  const uid = useId().replace(/:/g, '');
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const isEmpty = clamped === 0;
  const r = 74;
  const cx = 96;
  const cy = 88;
  const halfCirc = Math.PI * r;
  const strokeOffset = halfCirc - (clamped / 100) * halfCirc;
  const arcColor =
    tone === 'accent'
      ? 'var(--arc-accent)'
      : tone === 'amber'
      ? 'var(--arc-warning)'
      : 'var(--arc-success)';

  const angleRad = Math.PI * (1 - clamped / 100);
  const dotX = cx + r * Math.cos(angleRad);
  const dotY = cy - r * Math.sin(angleRad);

  return (
    <div className="flex flex-col items-center">
      <svg
        width="192"
        height="104"
        viewBox="0 0 192 104"
        className="overflow-visible max-w-full"
        aria-label={`${label || 'Score'} ${clamped}%`}
      >
        <defs>
          <pattern
            id={`hatch-${uid}`}
            width="6"
            height="6"
            patternTransform="rotate(45)"
            patternUnits="userSpaceOnUse"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              stroke="var(--arc-border-strong)"
              strokeWidth="2"
            />
          </pattern>
        </defs>
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={`url(#hatch-${uid})`}
          strokeDasharray={isEmpty ? '4 4' : undefined}
          strokeWidth="16"
          strokeLinecap="butt"
        />
        {!isEmpty && (
          <>
            <path
              d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
              fill="none"
              stroke={arcColor}
              strokeWidth="16"
              strokeLinecap="butt"
              strokeDasharray={halfCirc}
              strokeDashoffset={strokeOffset}
              style={{ transition: 'stroke-dashoffset 500ms ease-out' }}
            />
            <circle
              cx={dotX}
              cy={dotY}
              r="5"
              fill="var(--arc-ivory)"
              stroke={arcColor}
              strokeWidth="2.5"
            />
          </>
        )}
        {isEmpty && (
          <text
            x={cx}
            y={cy - 10}
            textAnchor="middle"
            fill="var(--arc-text-muted)"
            fontSize="22"
            fontFamily="var(--font-geist-mono), monospace"
          >
            0
          </text>
        )}
      </svg>
      {label && (
        <span className="mt-1 text-[11px] font-medium text-[var(--arc-text-muted)]">
          {label}
        </span>
      )}
    </div>
  );
}

/**
 * Calibrated matte compass/voice telemetry dial (strictly Charcoal + ARC Orange, zero neon glow).
 */
export function ArcTelemetryDial({
  active = false,
  label = 'STANDBY',
  size = 112,
}: {
  active?: boolean;
  label?: string;
  size?: number;
}) {
  const ticks = Array.from({ length: 24 }, (_, i) => i * 15);
  return (
    <div className="inline-flex flex-col items-center gap-2">
      <svg
        width={size}
        height={size}
        viewBox="0 0 112 112"
        className="overflow-visible"
        aria-label={`ARC telemetry: ${label}`}
      >
        <circle
          cx="56"
          cy="56"
          r="46"
          fill="none"
          stroke="var(--arc-border)"
          strokeWidth="1"
        />
        {ticks.map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const inner = deg % 45 === 0 ? 37 : 40;
          const x1 = 56 + inner * Math.cos(rad);
          const y1 = 56 + inner * Math.sin(rad);
          const x2 = 56 + 44 * Math.cos(rad);
          const y2 = 56 + 44 * Math.sin(rad);
          return (
            <line
              key={deg}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={
                active && deg % 90 === 0
                  ? 'var(--arc-accent)'
                  : 'var(--arc-border-strong)'
              }
              strokeWidth={deg % 45 === 0 ? 1.6 : 1}
            />
          );
        })}
        <circle
          cx="56"
          cy="56"
          r={active ? 18 : 14}
          fill={active ? 'var(--arc-accent-soft)' : 'var(--arc-surface-elevated)'}
          stroke={active ? 'var(--arc-accent)' : 'var(--arc-border-strong)'}
          strokeWidth="1.5"
          style={{ transition: 'all 180ms ease-out' }}
        />
        <circle
          cx="56"
          cy="56"
          r="4"
          fill={active ? 'var(--arc-accent)' : 'var(--arc-text-muted)'}
        />
      </svg>
      <span className="arc-mono text-[10px] tracking-[0.16em] uppercase text-[var(--arc-text-muted)]">
        {label}
      </span>
    </div>
  );
}
