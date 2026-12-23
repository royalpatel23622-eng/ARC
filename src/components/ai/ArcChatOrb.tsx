'use client';

import React, { useMemo, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { cn } from '@/components/ui/Primitives';

gsap.registerPlugin(useGSAP);

export type ArcOrbVisualState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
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

/**
 * Generates deterministic spherical Fibonacci halftone dots inspired by the
 * dotted glass sphere motif, strictly colored in ARC's warm orange/amber palette.
 */
function buildSphereDots(count = 132): Array<{ x: number; y: number; r: number; o: number; hot: boolean }> {
  const dots: Array<{ x: number; y: number; r: number; o: number; hot: boolean }> = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y3 = 1 - t * 2;
    const ringRadius = Math.sqrt(Math.max(0, 1 - y3 * y3));
    const theta = goldenAngle * i;
    const x3 = Math.cos(theta) * ringRadius;
    const z3 = Math.sin(theta) * ringRadius;
    // Render front hemisphere + faint wrap for volumetric depth
    if (z3 < -0.2) continue;
    const depth = (z3 + 0.2) / 1.2;
    const x = 100 + x3 * 68;
    const y = 100 + y3 * 68;
    const r = 1.05 + depth * 2.15;
    const o = Math.max(0.14, depth * 0.92);
    const hot = x3 * 0.55 - y3 * 0.45 > 0.12;
    dots.push({ x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), r: Number(r.toFixed(2)), o: Number(o.toFixed(2)), hot });
  }
  return dots;
}

export function ArcChatOrb({
  state,
  variant,
  onClick,
  className,
}: ArcChatOrbProps) {
  const rootRef = useRef<HTMLButtonElement | null>(null);
  const dots = useMemo(() => buildSphereDots(variant === 'hero' ? 136 : 56), [variant]);
  const isHero = variant === 'hero';
  const sizeClass = isHero
    ? 'h-24 w-24 sm:h-32 sm:w-32 xl:h-36 xl:w-36'
    : 'h-9 w-9 sm:h-10 sm:w-10';

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const ring = '.arc-orb-ring';
        const aura = '.arc-orb-aura';
        const core = '.arc-orb-core';
        const root = rootRef.current;

        if (state === 'listening') {
          gsap.to(root, { scale: 1.06, duration: 0.45, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(aura, { scale: 1.24, opacity: 1, duration: 0.48, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(ring, { rotation: 360, duration: 5.5, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
          gsap.to(core, { rotation: -360, duration: 16, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
        } else if (state === 'thinking') {
          gsap.to(ring, { rotation: 360, duration: 1.35, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
          gsap.to(core, { scale: 1.04, opacity: 0.92, duration: 0.5, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(aura, { scale: 1.16, opacity: 0.95, duration: 0.65, repeat: -1, yoyo: true, ease: 'sine.inOut' });
        } else if (state === 'speaking') {
          gsap.to(root, { scale: 1.05, duration: 0.34, repeat: -1, yoyo: true, ease: 'power1.inOut' });
          gsap.to(aura, { scale: 1.22, opacity: 0.95, duration: 0.38, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(core, { rotation: 14, duration: 0.85, repeat: -1, yoyo: true, ease: 'sine.inOut', transformOrigin: '50% 50%' });
        } else if (state === 'error') {
          gsap.fromTo(
            root,
            { x: 0 },
            { x: 5, duration: 0.08, repeat: 5, yoyo: true, ease: 'power1.inOut', clearProps: 'x' }
          );
          gsap.to(aura, { opacity: 0.65, duration: 0.3, ease: 'power2.out' });
        } else if (state === 'awaiting_approval') {
          gsap.to(ring, { rotation: 360, duration: 7, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
          gsap.to(aura, { scale: 1.14, opacity: 0.9, duration: 0.7, repeat: -1, yoyo: true, ease: 'sine.inOut' });
        } else if (state === 'paused' || state === 'paused_inactivity') {
          gsap.to(aura, { opacity: 0.3, scale: 0.96, duration: 0.4, ease: 'power2.out' });
        } else {
          // Idle calm breathing
          gsap.to(root, { scale: 1.03, duration: 2.8, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(aura, { scale: 1.12, opacity: 0.85, duration: 2.8, repeat: -1, yoyo: true, ease: 'sine.inOut' });
          gsap.to(core, { rotation: 360, duration: 34, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
        }
      });
      return () => mm.revert();
    },
    { scope: rootRef, dependencies: [state, variant] }
  );

  const primary =
    state === 'error'
      ? '#E46C64'
      : state === 'speaking'
        ? '#52AD76'
        : state === 'paused' || state === 'paused_inactivity'
          ? '#B89B72'
          : state === 'awaiting_approval'
            ? '#E0A73B'
            : '#FF6D1F';

  const secondary =
    state === 'error'
      ? '#FF8A65'
      : state === 'speaking'
        ? '#FF9E57'
        : state === 'listening'
          ? '#FFC371'
          : state === 'thinking'
            ? '#FFD29D'
            : '#F5E7C6';

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={onClick}
      data-flip-id="arc-orb"
      data-orb-state={state}
      data-orb-variant={variant}
      aria-label={`ARC orb status: ${state}`}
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
          filter: isHero ? 'blur(14px)' : 'blur(6px)',
          opacity: state === 'paused' || state === 'paused_inactivity' ? 0.35 : 0.9,
        }}
      />

      {/* Soft glass outer shell */}
      <span
        aria-hidden="true"
        className="arc-orb-shell pointer-events-none absolute inset-0 rounded-full border"
        style={{
          borderColor: `${primary}55`,
          background: `radial-gradient(120% 120% at 30% 25%, ${secondary}30 0%, ${primary}14 48%, rgba(34,34,34,0.08) 100%)`,
          backdropFilter: 'blur(8px)',
          boxShadow: isHero
            ? `inset 0 1px 18px ${secondary}38, 0 20px 50px -20px ${primary}75`
            : `inset 0 1px 8px ${secondary}30, 0 6px 18px -8px ${primary}80`,
        }}
      />

      {/* Orbiting ring */}
      <svg
        viewBox="0 0 200 200"
        className="arc-orb-ring pointer-events-none relative h-full w-full"
        fill="none"
      >
        <defs>
          <linearGradient id={`arc-orb-ring-${variant}`} x1="20" y1="20" x2="180" y2="180" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={primary} stopOpacity="0.95" />
            <stop offset="55%" stopColor={secondary} stopOpacity="0.8" />
            <stop offset="100%" stopColor={primary} stopOpacity="0.25" />
          </linearGradient>
        </defs>
        <circle
          cx="100"
          cy="100"
          r={isHero ? 84 : 80}
          stroke={`url(#arc-orb-ring-${variant})`}
          strokeWidth={isHero ? (state === 'thinking' ? 4 : 2.5) : 7}
          strokeDasharray={state === 'thinking' ? '85 55 40 35' : state === 'listening' ? '140 28' : undefined}
          strokeLinecap="round"
        />
        {isHero && (
          <circle
            cx="100"
            cy="100"
            r="92"
            stroke={primary}
            strokeOpacity="0.22"
            strokeWidth="1"
          />
        )}
      </svg>

      {/* Halftone dotted spherical core */}
      <svg
        viewBox="0 0 200 200"
        className="arc-orb-core pointer-events-none absolute inset-0 h-full w-full"
        fill="none"
      >
        {dots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={isHero ? d.r : d.r * 1.3}
            fill={d.hot ? primary : 'var(--arc-text-muted)'}
            fillOpacity={d.hot ? Math.min(1, d.o + 0.08) : Math.min(0.85, d.o * 0.85)}
          />
        ))}
      </svg>
    </button>
  );
}
