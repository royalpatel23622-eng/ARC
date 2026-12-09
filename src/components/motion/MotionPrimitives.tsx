'use client';

import React, { useEffect, useState } from 'react';
import { cn } from '@/components/ui/Primitives';

/**
 * Ambient GPU-composited warm blush (#EECAC1) + sage (#527553) liquid gradient orbs.
 */
export function LiquidBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <div
        className="arc-blob-a absolute -top-28 -left-24 h-[30rem] w-[30rem] rounded-full blur-3xl opacity-75 dark:opacity-35"
        style={{ background: 'radial-gradient(circle, #EECAC1 0%, transparent 72%)' }}
      />
      <div
        className="arc-blob-b absolute top-1/3 -right-28 h-[28rem] w-[28rem] rounded-full blur-3xl opacity-30 dark:opacity-25"
        style={{ background: 'radial-gradient(circle, #527553 0%, transparent 72%)' }}
      />
      <div
        className="absolute bottom-[-8rem] left-1/4 h-[24rem] w-[24rem] rounded-full blur-3xl opacity-50 dark:opacity-20"
        style={{ background: 'radial-gradient(circle, #EECAC1 0%, transparent 72%)' }}
      />
    </div>
  );
}

/**
 * Smooth fade & subtle slide transition keyed by route pathname.
 */
export function PageTransition({
  routeKey,
  children,
}: {
  routeKey: string;
  children: React.ReactNode;
}) {
  return (
    <div key={routeKey} className="arc-page-enter">
      {children}
    </div>
  );
}

/**
 * Staggered entrance wrapper for dashboard cards & lists.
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
 * Smooth cubic ease-out animated statistic counter respecting prefers-reduced-motion.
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
    const duration = 520;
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
    <span>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/**
 * Animated SVG circular progress ring using Sage (#527553) to Rose Blush (#EECAC1).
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
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, progressPercent));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center py-3">
      <div
        className={cn(
          'relative flex items-center justify-center rounded-full transition-shadow duration-500',
          active && 'shadow-[0_0_40px_-8px_rgba(82,117,83,0.5)]'
        )}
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
            stroke="currentColor"
            className="text-[#EECAC1]/45 dark:text-[#3C4D3E]/60"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="url(#arcTimerGrad)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            style={{
              transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
          <defs>
            <linearGradient id="arcTimerGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#527553" />
              <stop offset="100%" stopColor="#EECAC1" />
            </linearGradient>
          </defs>
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
          {children}
        </div>
      </div>
    </div>
  );
}
