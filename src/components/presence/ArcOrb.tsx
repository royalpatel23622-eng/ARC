'use client';

import React from 'react';
import { ORB_VISUAL_SPECS, type ArcOrbState } from '@/presence/orb-state';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';

function mapOrbStateToCompanion(state: ArcOrbState): ArcCompanionState {
  if (state === 'thinking' || state === 'awaiting_approval' || state === 'executing') return 'thinking';
  if (state === 'listening' || state === 'waking') return 'speaking';
  if (state === 'success') return 'success';
  if (state === 'error') return 'error';
  return 'idle';
}

export function ArcOrb({
  state,
  size = 'md',
  detail,
  className = '',
}: {
  state: ArcOrbState;
  size?: 'sm' | 'md' | 'lg';
  detail?: string;
  className?: string;
}) {
  const spec = ORB_VISUAL_SPECS[state] || ORB_VISUAL_SPECS.listening;
  const dims =
    size === 'sm' ? 'h-16 w-16' : size === 'lg' ? 'h-40 w-40' : 'h-28 w-28';
  const companionState = mapOrbStateToCompanion(state);

  return (
    <div className={`flex flex-col items-center gap-2 select-none ${className}`}>
      <div
        className={`relative flex items-center justify-center rounded-full bg-[#060709] ${dims}`}
        role="img"
        aria-label={`ARC Companion state: ${spec.label}`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-1 rounded-full blur-md transition-all duration-300"
          style={{
            opacity: spec.glowOpacity,
            transform: `scale(${spec.pulseScale})`,
            background: `radial-gradient(circle at 28% 50%, ${spec.leftHue}66, transparent 58%), radial-gradient(circle at 72% 50%, ${spec.rightHue}66, transparent 58%)`,
          }}
        />
        <svg viewBox="0 0 220 220" className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
          <defs>
            <linearGradient id={`arc-orb-left-${state}`} x1="20" y1="30" x2="110" y2="195" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={spec.leftHue} />
              <stop offset="70%" stopColor={spec.leftHue} stopOpacity="0.8" />
              <stop offset="100%" stopColor={spec.leftHue} stopOpacity="0.2" />
            </linearGradient>
            <linearGradient id={`arc-orb-right-${state}`} x1="200" y1="30" x2="110" y2="195" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={spec.rightHue} />
              <stop offset="70%" stopColor={spec.rightHue} stopOpacity="0.8" />
              <stop offset="100%" stopColor={spec.rightHue} stopOpacity="0.2" />
            </linearGradient>
          </defs>
          <g
            style={{
              transformOrigin: '110px 110px',
              animation:
                spec.ringSpeedSeconds > 0
                  ? `spin ${spec.ringSpeedSeconds}s linear infinite`
                  : undefined,
            }}
          >
            <path
              d="M 110 20 A 90 90 0 0 0 110 200"
              stroke={`url(#arc-orb-left-${state})`}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <path
              d="M 110 20 A 90 90 0 0 1 110 200"
              stroke={`url(#arc-orb-right-${state})`}
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        </svg>
        <ArcCompanion state={companionState} className="relative z-10 h-[78%] w-[78%]" />
      </div>
      <div className="text-center">
        <p className="text-xs font-semibold tracking-wide text-[#FAF3E1]">{spec.label}</p>
        {detail ? (
          <p className="mt-0.5 text-[11px] text-[#A39E93] max-w-xs truncate">{detail}</p>
        ) : null}
      </div>
    </div>
  );
}
