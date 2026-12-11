'use client';

import { type ReactNode } from 'react';
import Link from 'next/link';
import { Maximize2, Minimize2, Plus, Sparkles, CalendarDays } from 'lucide-react';

export type CharacterMood = 'wink' | 'focus' | 'happy' | 'chill' | 'alert';

interface WinkCharacterProps {
  mood?: CharacterMood;
  size?: number;
  className?: string;
  label?: string;
}

/**
 * Playful animated character medallions (adapted from Winkfold reference)
 * using the official ARC palette + crisp expressive supporting fills.
 */
export function WinkCharacter({
  mood = 'wink',
  size = 44,
  className = '',
  label,
}: WinkCharacterProps) {
  if (mood === 'focus') {
    // Rounded sage-mint square character
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={`inline-block shrink-0 ${className}`}
      >
        <g transform="rotate(-5 32 32)">
          <rect
            x="8"
            y="8"
            width="48"
            height="48"
            rx="15"
            fill="#52AD76"
            stroke="#222222"
            strokeWidth="2.5"
          />
          <rect x="17" y="19" width="12" height="13" rx="4" fill="#FAF3E1" />
          <rect x="35" y="19" width="12" height="13" rx="4" fill="#FAF3E1" />
          <circle cx="24" cy="25.5" r="2.8" fill="#222222" className="arc-wink-eye" />
          <circle cx="40" cy="25.5" r="2.8" fill="#222222" className="arc-wink-eye" />
          <path
            d="M22 41C25.5 45.5 38.5 45.5 42 41"
            stroke="#222222"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </g>
      </svg>
    );
  }

  if (mood === 'chill') {
    // Warm sand / coral rounded square with crisp glasses / focus brow
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={`inline-block shrink-0 ${className}`}
      >
        <g transform="rotate(6 32 32)">
          <rect
            x="9"
            y="9"
            width="46"
            height="46"
            rx="14"
            fill="#FF6D1F"
            stroke="#222222"
            strokeWidth="2.5"
          />
          <rect x="16" y="21" width="13" height="9" rx="3" fill="#222222" />
          <rect x="35" y="21" width="13" height="9" rx="3" fill="#222222" />
          <path d="M29 25H35" stroke="#222222" strokeWidth="2.5" />
          <path d="M19 24H23" stroke="#FAF3E1" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M38 24H42" stroke="#FAF3E1" strokeWidth="1.8" strokeLinecap="round" />
          <path
            d="M24 39C28 42.5 36 42.5 40 39"
            stroke="#222222"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </g>
      </svg>
    );
  }

  if (mood === 'happy') {
    // Lime-gold pill circle character
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={`inline-block shrink-0 ${className}`}
      >
        <circle cx="32" cy="32" r="25" fill="#FBBF24" stroke="#222222" strokeWidth="2.5" />
        <path
          d="M19 27C21 23 25 23 27 27"
          stroke="#222222"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M37 27C39 23 43 23 45 27"
          stroke="#222222"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M22 36C25 43 39 43 42 36Z"
          fill="#222222"
          stroke="#222222"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="17" cy="34" r="3" fill="#FF6D1F" opacity="0.45" />
        <circle cx="47" cy="34" r="3" fill="#FF6D1F" opacity="0.45" />
      </svg>
    );
  }

  if (mood === 'alert') {
    // Charcoal & coral inquisitive character
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={`inline-block shrink-0 ${className}`}
      >
        <circle cx="32" cy="32" r="24" fill="#F5E7C6" stroke="#222222" strokeWidth="2.5" />
        <circle cx="24" cy="28" r="3.2" fill="#222222" className="arc-wink-eye" />
        <circle cx="40" cy="28" r="3.2" fill="#222222" className="arc-wink-eye" />
        <path
          d="M26 40H38"
          stroke="#FF6D1F"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Default: 'wink' — iconic warm amber circular wink medallion (inline headline hero)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`inline-block shrink-0 ${className}`}
    >
      <circle cx="32" cy="32" r="25" fill="#FBBF24" stroke="#222222" strokeWidth="2.5" />
      <circle cx="23.5" cy="28" r="3" fill="#222222" className="arc-wink-eye" />
      <path
        d="M36 27.5L43 24.5M36 27.5L43 30.5"
        stroke="#222222"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25 36.5C27.5 40.5 34.5 40.5 38 35.5"
        stroke="#222222"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M32 32L32.8 25"
        stroke="#222222"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Illustrated Onboarding Keyring / Charms (directly inspired by Ref 8 uiinspo-1179.mp4):
 * Features dangling ARC domain charms (Study book, Orange Command Key, Capital Vault, AI Ring)
 * gently swaying on metallic ring links.
 */
export function OnboardingCharmIllustration({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 360 320"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`w-full max-w-[320px] select-none ${className}`}
      role="img"
      aria-label="ARC personal command keyring connecting Study, Ventures, Capital, and Intelligence"
    >
      {/* Subtle sand radial cushion behind the keyring */}
      <circle cx="180" cy="176" r="122" fill="#F5E7C6" opacity="0.55" />

      {/* Top suspension chain links */}
      <rect x="171" y="-12" width="18" height="44" rx="9" stroke="#57534E" strokeWidth="5.5" />
      <rect x="171" y="22" width="18" height="38" rx="9" stroke="#3F3B36" strokeWidth="5.5" fill="#FAF3E1" />

      {/* Main steel split-ring */}
      <circle cx="180" cy="94" r="34" stroke="#222222" strokeWidth="8.5" />
      <circle cx="180" cy="94" r="34" stroke="#A8A29E" strokeWidth="2.5" strokeDasharray="36 178" />

      {/* Charm 1 (Left): Amber Study / Focus Coin */}
      <g className="arc-charm-sway">
        <path d="M148 104L118 134" stroke="#3F3B36" strokeWidth="5" strokeLinecap="round" />
        <g transform="translate(46, 128) rotate(-10)">
          <circle cx="48" cy="48" r="42" fill="#FBBF24" stroke="#D97706" strokeWidth="4" />
          <circle cx="48" cy="48" r="33" stroke="#FEF3C7" strokeWidth="2" opacity="0.7" />
          {/* Geometric Arc monogram */}
          <path
            d="M34 61L48 31L62 61M39 52H57"
            stroke="#222222"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>

      {/* Charm 2 (Bottom-Left): Emerald Ledger / Wallet */}
      <g className="arc-charm-sway" style={{ animationDelay: '0.7s' }}>
        <rect x="155" y="122" width="11" height="32" rx="5.5" stroke="#3F3B36" strokeWidth="4.5" />
        <g transform="translate(86, 158) rotate(-14)">
          <rect x="6" y="14" width="84" height="68" rx="14" fill="#1F6F50" stroke="#144D37" strokeWidth="3" />
          <path d="M16 14L66 2C71 1 76 5 76 10V14H16Z" fill="#52AD76" />
          <rect x="60" y="37" width="34" height="22" rx="6" fill="#FAF3E1" stroke="#222222" strokeWidth="2.5" />
          <circle cx="71" cy="48" r="3.5" fill="#222222" />
        </g>
      </g>

      {/* Charm 3 (Bottom-Right): Signature ARC Orange Command Key */}
      <g className="arc-charm-sway" style={{ animationDelay: '1.2s' }}>
        <rect x="192" y="120" width="11" height="34" rx="5.5" stroke="#3F3B36" strokeWidth="4.5" />
        <g transform="translate(178, 152) rotate(-12)">
          <circle cx="34" cy="34" r="27" fill="#FF6D1F" stroke="#C2410C" strokeWidth="3" />
          <circle cx="34" cy="34" r="9" fill="#FAF3E1" />
          <path
            d="M27 59H41V118L34 126L27 118V104H17V92H27V82H15V71H27V59Z"
            fill="#FF6D1F"
            stroke="#C2410C"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        </g>
      </g>

      {/* Charm 4 (Right): Midnight Diamond Intelligence Core */}
      <g className="arc-charm-sway" style={{ animationDelay: '0.35s' }}>
        <path d="M214 102L248 124" stroke="#3F3B36" strokeWidth="5" strokeLinecap="round" />
        <g transform="translate(232, 114) rotate(12)">
          <polygon
            points="40,4 74,44 40,86 6,44"
            fill="#222222"
            stroke="#3F3B36"
            strokeWidth="2.5"
          />
          <polygon points="40,4 74,44 40,56" fill="#3B82F6" opacity="0.45" />
          <polygon points="40,4 6,44 40,56" fill="#FF6D1F" opacity="0.72" />
          <circle cx="40" cy="44" r="9" fill="#FAF3E1" />
        </g>
      </g>
    </svg>
  );
}

interface FloatingCommandCapsuleProps {
  label?: string;
  subLabel?: string;
  density: 'compact' | 'expanded';
  onToggleDensity: () => void;
  onQuickCapture?: () => void;
  quickLinks?: Array<{ href: string; label: string; icon?: ReactNode }>;
  className?: string;
}

/**
 * Floating Obsidian Command Capsule (directly inspired by Ref 6 agent/claude Resize pill
 * and Ref 7 Winkfold bar) — tactile rounded capsule with dotted matrix emblem,
 * squircle action tiles, and subtle monospace identifier underneath.
 */
export function FloatingCommandCapsule({
  label = 'Resize',
  subLabel = 'arc / mission-control',
  density,
  onToggleDensity,
  onQuickCapture,
  className = '',
}: FloatingCommandCapsuleProps) {
  return (
    <div className={`inline-flex flex-col items-start gap-2 ${className}`}>
      <div
        className="inline-flex items-center gap-2.5 rounded-full border border-[#34343B] bg-[#141416] p-1.5 pr-2.5 text-[#FAF3E1] shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] ring-1 ring-white/5"
        role="toolbar"
        aria-label="Mission control command bar"
      >
        {/* Left circular dotted matrix emblem */}
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#242429] border border-white/10"
          aria-hidden="true"
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <circle cx="9" cy="9" r="2.2" fill="#FAF3E1" />
            <circle cx="9" cy="3.2" r="1.4" fill="#A39E93" />
            <circle cx="9" cy="14.8" r="1.4" fill="#A39E93" />
            <circle cx="3.2" cy="9" r="1.4" fill="#A39E93" />
            <circle cx="14.8" cy="9" r="1.4" fill="#A39E93" />
            <circle cx="4.8" cy="4.8" r="1.1" fill="#6B675E" />
            <circle cx="13.2" cy="4.8" r="1.1" fill="#6B675E" />
            <circle cx="4.8" cy="13.2" r="1.1" fill="#6B675E" />
            <circle cx="13.2" cy="13.2" r="1.1" fill="#6B675E" />
          </svg>
        </span>

        <span className="px-1 text-sm font-medium tracking-tight text-[#FAF3E1]">
          {label}
        </span>

        {/* Sky/Orange squircle toggle buttons mimicking Ref 6 */}
        <button
          type="button"
          onClick={onToggleDensity}
          title={
            density === 'expanded'
              ? 'Switch to Compact Grid'
              : 'Expand Mission Layout'
          }
          aria-pressed={density === 'expanded'}
          className="flex h-9 w-11 items-center justify-center rounded-xl bg-[#0EA5E9] text-white shadow-sm transition-transform hover:scale-[1.04] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D1F]"
        >
          {density === 'expanded' ? (
            <Minimize2 className="h-4 w-4" />
          ) : (
            <Maximize2 className="h-4 w-4" />
          )}
        </button>

        {onQuickCapture && (
          <button
            type="button"
            onClick={onQuickCapture}
            title="Quick Capture"
            aria-label="Open Quick Capture"
            className="flex h-9 w-11 items-center justify-center rounded-xl bg-[#FF6D1F] text-[#FAF3E1] shadow-sm transition-transform hover:scale-[1.04] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FAF3E1]"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}

        <Link
          href="/study"
          title="Open Focus Calendar"
          aria-label="Open Study Focus Calendar"
          className="flex h-9 w-10 items-center justify-center rounded-xl bg-[#27272D] text-[#FAF3E1] transition-colors hover:bg-[#32323A]"
        >
          <CalendarDays className="h-4 w-4 text-[#FBBF24]" />
        </Link>

        <Link
          href="/arc"
          title="Ask ARC Intelligence"
          aria-label="Open ARC Intelligence"
          className="flex h-9 w-10 items-center justify-center rounded-xl bg-[#27272D] text-[#FAF3E1] transition-colors hover:bg-[#32323A]"
        >
          <Sparkles className="h-4 w-4 text-[#34D399]" />
        </Link>
      </div>
      {subLabel && (
        <span className="pl-2 font-mono text-[11px] tracking-tight text-muted">
          {subLabel.split('/')[0]}
          <span className="opacity-50">/{subLabel.split('/').slice(1).join('/')}</span>
        </span>
      )}
    </div>
  );
}
