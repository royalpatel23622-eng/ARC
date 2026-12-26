'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/components/ui/Primitives';

export type ArcCompanionState =
  | 'idle'
  | 'thinking'
  | 'speaking'
  | 'success'
  | 'error'
  | 'wink'
  | 'curious'
  | 'excited'
  | 'sleepy'
  | 'focused';

export interface ArcCompanionProps {
  /** Real AI/assistant status driving the mascot's expression and CSS animations. */
  state?: ArcCompanionState;
  /** Disables idle breathing, blinking, and state motion when false (e.g. static contexts). */
  animate?: boolean;
  /** Accessible label read by screen readers. */
  title?: string;
  /** Optional description for assistive technology. */
  description?: string;
  /** Additional className controlling responsive dimensions (e.g. "h-8 w-8" or "h-28 w-28"). */
  className?: string;
  /** Set true to skip rendering the grain filter at ultra-tiny icon sizes if needed. */
  preserveGrain?: boolean;
  /** Enables subtle cursor-tracking eye motion (respects reduced motion). */
  followCursor?: boolean;
}

/**
 * Reusable animated inline SVG companion built directly from `arc-mascot-detailed.svg`.
 * Preserves the exact original silhouette, gradients, grain texture, and facial parts,
 * animating body, left eye, right eye, eyebrows, smirk, and goatee with lightweight CSS.
 * Namespaces <defs> IDs with React `useId()` so multiple instances coexist safely.
 */
export function ArcCompanion({
  state = 'idle',
  animate = true,
  title = 'ARC AI companion',
  description = 'Coral-red arch-shaped mascot with glossy eyes, raised brow, smirk and goatee.',
  className,
  preserveGrain = true,
  followCursor = false,
}: ArcCompanionProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  const silhouetteId = `${uid}-silhouette`;
  const bodyClipId = `${uid}-bodyClip`;
  const bodyGradId = `${uid}-body`;
  const notchGradId = `${uid}-notch`;
  const eyeGradId = `${uid}-eye`;
  const faceGradId = `${uid}-face`;
  const grainFilterId = `${uid}-grain`;
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;

  const [blinking, setBlinking] = useState(false);

  // Randomized natural blinking (with occasional double-blink), honoring reduced motion.
  useEffect(() => {
    if (!animate || state === 'wink' || state === 'sleepy' || typeof window === 'undefined') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.matches) return;

    let cancelled = false;
    let timerId: number | null = null;
    let doubleTimerId: number | null = null;
    let endTimerId: number | null = null;

    const triggerBlink = (afterDone: () => void) => {
      if (cancelled || mq.matches) return;
      setBlinking(true);
      endTimerId = window.setTimeout(() => {
        if (cancelled) return;
        setBlinking(false);
        afterDone();
      }, 145);
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const baseDelay =
        state === 'thinking'
          ? 2400 + Math.random() * 2800
          : state === 'speaking'
            ? 2800 + Math.random() * 3200
            : 2900 + Math.random() * 3600;
      timerId = window.setTimeout(() => {
        triggerBlink(() => {
          // ~18% chance of a natural quick double-blink
          if (Math.random() < 0.18 && !cancelled) {
            doubleTimerId = window.setTimeout(() => {
              triggerBlink(scheduleNext);
            }, 130);
          } else {
            scheduleNext();
          }
        });
      }, baseDelay);
    };

    scheduleNext();

    const onMotionChange = () => {
      if (mq.matches) setBlinking(false);
    };
    mq.addEventListener?.('change', onMotionChange);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (doubleTimerId !== null) window.clearTimeout(doubleTimerId);
      if (endTimerId !== null) window.clearTimeout(endTimerId);
      mq.removeEventListener?.('change', onMotionChange);
    };
  }, [animate, state]);

  // Subtle cursor-tracking eye gaze using CSS custom properties (zero React re-renders)
  useEffect(() => {
    if (!followCursor || !animate || typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.matches) return;

    let rafId = 0;
    let lastX = 0;
    let lastY = 0;

    const applyGaze = () => {
      rafId = 0;
      const el = svgRef.current;
      if (!el || mq.matches) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.46;
      const dx = lastX - cx;
      const dy = lastY - cy;
      const dist = Math.hypot(dx, dy);
      const maxOffset = 11;
      const strength = Math.min(1, dist / 260);
      const nx = dist > 1 ? (dx / dist) * maxOffset * strength : 0;
      const ny = dist > 1 ? (dy / dist) * (maxOffset * 0.78) * strength : 0;
      el.style.setProperty('--arc-eye-dx', `${nx.toFixed(1)}px`);
      el.style.setProperty('--arc-eye-dy', `${ny.toFixed(1)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(applyGaze);
    };

    const onPointerLeave = () => {
      const el = svgRef.current;
      if (!el) return;
      el.style.setProperty('--arc-eye-dx', '0px');
      el.style.setProperty('--arc-eye-dy', '0px');
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [animate, followCursor]);

  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 768 768"
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
      data-companion-state={state}
      data-blinking={blinking && animate && state !== 'wink' && state !== 'sleepy' ? 'true' : 'false'}
      data-animate={animate ? 'true' : 'false'}
      className={cn(
        'arc-companion shrink-0 overflow-visible select-none',
        className
      )}
    >
      <title id={titleId}>{title}</title>
      <desc id={descId}>{description}</desc>
      <defs>
        <path
          id={silhouetteId}
          d="M384 94C236 94 130 238 81 401C39 541 53 625 149 658C224 685 294 665 339 611C357 591 370 581 384 581C398 581 411 591 429 611C474 665 544 685 619 658C715 625 729 541 687 401C638 238 532 94 384 94Z"
        />
        <clipPath id={bodyClipId}>
          <use href={`#${silhouetteId}`} />
        </clipPath>
        <radialGradient id={bodyGradId} cx="37%" cy="20%" r="84%">
          <stop offset="0" stopColor="#ff8a7d" />
          <stop offset=".48" stopColor="#ee5951" />
          <stop offset=".78" stopColor="#db403b" />
          <stop offset="1" stopColor="#992925" />
        </radialGradient>
        <radialGradient id={notchGradId} cx="50%" cy="83%" r="28%">
          <stop offset="0" stopColor="#6d161c" stopOpacity=".8" />
          <stop offset=".64" stopColor="#ac2528" stopOpacity=".38" />
          <stop offset="1" stopColor="#c93232" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={eyeGradId} cx="32%" cy="22%" r="90%">
          <stop stopColor="#354050" />
          <stop offset=".45" stopColor="#131c2b" />
          <stop offset="1" stopColor="#050910" />
        </radialGradient>
        <linearGradient id={faceGradId} x1="0" x2=".2" y1="0" y2="1">
          <stop stopColor="#343136" />
          <stop offset="1" stopColor="#17171c" />
        </linearGradient>
        {preserveGrain && (
          <filter id={grainFilterId} x="0" y="0" width="100%" height="100%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".6"
              numOctaves="3"
              stitchTiles="stitch"
              result="noise"
            />
            <feColorMatrix in="noise" type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope=".28" />
            </feComponentTransfer>
          </filter>
        )}
      </defs>

      <g className="arc-companion-body" data-part="body">
        <use href={`#${silhouetteId}`} fill={`url(#${bodyGradId})`} />
        <use href={`#${silhouetteId}`} fill={`url(#${notchGradId})`} />
        {preserveGrain && (
          <g clipPath={`url(#${bodyClipId})`} opacity=".54">
            <rect
              width="768"
              height="768"
              filter={`url(#${grainFilterId})`}
              opacity=".72"
            />
          </g>
        )}
      </g>

      <g
        className="arc-companion-face"
        data-part="face"
      >
        <g className={cn(followCursor && 'arc-companion-gaze')} data-part="eye-gaze">
          <g className="arc-companion-left-eye" data-part="left-eye">
          <ellipse
            cx="283"
            cy="362"
            rx="48"
            ry="36"
            fill="#751f26"
            opacity=".35"
            transform="translate(0 4)"
          />
          <ellipse cx="283" cy="362" rx="48" ry="32" fill={`url(#${eyeGradId})`} />
          <ellipse cx="266" cy="347" rx="11.5" ry="12" fill="#fff" opacity=".94" />
          <ellipse cx="310" cy="361" rx="9" ry="7" fill="#e8e2e2" opacity=".8" />
          <circle cx="297" cy="376" r="4.7" fill="#fff" />
        </g>

        <g className="arc-companion-right-eye" data-part="right-eye">
          <ellipse
            cx="486"
            cy="360"
            rx="48"
            ry="45"
            fill="#751f26"
            opacity=".35"
            transform="translate(0 5)"
          />
          <ellipse cx="486" cy="360" rx="47" ry="41" fill={`url(#${eyeGradId})`} />
          <ellipse cx="469" cy="343" rx="12" ry="12.8" fill="#fff" opacity=".96" />
          <ellipse cx="505" cy="358" rx="9" ry="8" fill="#e8e2e2" opacity=".8" />
          <circle cx="498" cy="375" r="4.7" fill="#fff" />
        </g>
        </g>

        <g
          className="arc-companion-brows"
          data-part="brows"
          fill="none"
          stroke={`url(#${faceGradId})`}
          strokeWidth="15"
          strokeLinecap="round"
        >
          <path
            className="arc-companion-brow-left"
            data-part="brow-left"
            d="M240 309Q279 295 323 321"
          />
          <path
            className="arc-companion-brow-right"
            data-part="brow-right"
            d="M438 301Q480 273 521 294"
          />
        </g>

        <path
          className="arc-companion-smirk"
          data-part="smirk"
          d="M349 432Q388 459 425 422"
          fill="none"
          stroke="#28252b"
          strokeWidth="11"
          strokeLinecap="round"
        />

        <path
          className="arc-companion-goatee"
          data-part="goatee"
          d="M384 455C402 455 405 470 396 480L384 490 372 480C363 470 366 455 384 455Z"
          fill={`url(#${faceGradId})`}
        />
      </g>
    </svg>
  );
}
