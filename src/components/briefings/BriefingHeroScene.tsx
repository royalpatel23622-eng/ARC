'use client';

import React from 'react';
import Link from 'next/link';
import { Bookmark, Flame, Play, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import { ArcCompanion, type ArcCompanionState } from '@/components/brand/ArcCompanion';
import { Badge, cn } from '@/components/ui/Primitives';

/**
 * Lightweight layered CSS/SVG Living Morning Sunrise & Moonlit Nightly Briefing Scene.
 * Matches the editorial morning newspaper hero closely without rendering the UI as a static image.
 */
export function BriefingHeroScene({
  reportType,
  personaLabel,
  savedTimeLabel,
  greeting,
  subtitle,
  oneBoldMove,
  biggestTrap,
  morningVerdict,
  quoteText,
  quoteAuthor,
  mascotMood,
  onMascotTap,
  focusHref,
}: {
  reportType: 'morning' | 'nightly';
  personaLabel: string;
  savedTimeLabel: string;
  greeting: string;
  subtitle: string;
  oneBoldMove: string;
  biggestTrap?: string | null;
  morningVerdict?: {
    status: 'nailed' | 'partial' | 'pending' | 'no_morning';
    headline: string;
    detail: string;
  } | null;
  quoteText: string;
  quoteAuthor: string;
  mascotMood: ArcCompanionState;
  onMascotTap: () => void;
  focusHref: string;
}) {
  const isMorning = reportType === 'morning';

  return (
    <section
      className={cn(
        'relative overflow-hidden rounded-[24px] border p-5 sm:p-6 transition-colors duration-300',
        isMorning
          ? 'border-[#e8d5b2] dark:border-[var(--arc-border-strong)] bg-gradient-to-br from-[#fdf1d4] via-[#fbf5e6] to-[#f8e7c5] dark:from-[#2d261e] dark:via-[#24211e] dark:to-[#1e1b18]'
          : 'border-[#3a3630] bg-gradient-to-br from-[#1f1e26] via-[#222227] to-[#2c2520] text-[#FAF3E1]'
      )}
    >
      {/* Layered Lightweight Scene Backdrop (Sunrise OR Moonlit Stars) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        {isMorning ? (
          <>
            {/* Warm Sunrise Glow + Rays */}
            <div className="absolute -left-10 -top-10 h-60 w-60 rounded-full bg-[radial-gradient(circle,rgba(255,193,102,0.52)_0%,rgba(255,193,102,0.16)_46%,transparent_72%)]" />
            <svg
              viewBox="0 0 260 180"
              className="absolute left-6 top-0 h-44 w-64 text-[#f59e0b]/25 dark:text-[#ff8c42]/18"
              fill="none"
            >
              <circle cx="145" cy="96" r="42" fill="currentColor" opacity="0.55" />
              {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => {
                const rad = (deg * Math.PI) / 180;
                const x1 = 145 + Math.cos(rad) * 50;
                const y1 = 96 + Math.sin(rad) * 50;
                const x2 = 145 + Math.cos(rad) * 74;
                const y2 = 96 + Math.sin(rad) * 74;
                return (
                  <line
                    key={deg}
                    x1={x1.toFixed(1)}
                    y1={y1.toFixed(1)}
                    x2={x2.toFixed(1)}
                    y2={y2.toFixed(1)}
                    stroke="currentColor"
                    strokeWidth="4"
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>
            {/* Subtle Bookshelf & Coffee Mug Silhouette */}
            <svg
              viewBox="0 0 120 70"
              className="hidden sm:block absolute left-2 bottom-2 h-16 w-28 opacity-45 dark:opacity-25"
              fill="none"
            >
              <rect x="4" y="48" width="42" height="10" rx="2" fill="#d97736" opacity="0.7" />
              <rect x="8" y="38" width="38" height="10" rx="2" fill="#e8b87d" opacity="0.8" />
              <rect x="6" y="28" width="34" height="10" rx="2" fill="#c76a3b" opacity="0.6" />
              <path d="M18 14 C12 20 8 18 10 26" stroke="#4f7c54" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
            </svg>
          </>
        ) : (
          <>
            {/* Calm Moonlit Sky + Crescent + Subtle Stars */}
            <div className="absolute -left-8 -top-8 h-56 w-56 rounded-full bg-[radial-gradient(circle,rgba(245,231,198,0.16)_0%,transparent_70%)]" />
            <svg
              viewBox="0 0 220 140"
              className="absolute left-6 top-2 h-36 w-56 text-[#f5e7c6]"
              fill="none"
            >
              <path
                d="M148 26 A22 22 0 1 0 174 58 A18 18 0 1 1 148 26 Z"
                fill="currentColor"
                opacity="0.38"
              />
              <circle cx="48" cy="24" r="2" fill="currentColor" opacity="0.6" />
              <circle cx="88" cy="18" r="1.5" fill="currentColor" opacity="0.45" />
              <circle cx="118" cy="40" r="1.8" fill="currentColor" opacity="0.5" />
              <circle cx="32" cy="54" r="1.4" fill="currentColor" opacity="0.38" />
              <circle cx="188" cy="22" r="1.6" fill="currentColor" opacity="0.5" />
            </svg>
          </>
        )}
      </div>

      {/* Main Content */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-5">
        {/* Living ARC Mascot Anchor */}
        <button
          type="button"
          onClick={onMascotTap}
          aria-label="ARC briefing anchor mascot"
          className="group relative self-start sm:self-center shrink-0 flex flex-col items-center cursor-pointer focus:outline-none"
        >
          <div className="arc-roam-float transition-transform duration-150 group-hover:scale-105 group-active:scale-95">
            <ArcCompanion
              state={mascotMood}
              followCursor
              className="h-24 w-24 sm:h-[124px] sm:w-[124px] drop-shadow-[0_14px_22px_rgba(120,32,20,0.34)]"
            />
          </div>
          <div
            aria-hidden="true"
            className="arc-roam-shadow arc-roam-shadow-float h-2 w-16 rounded-full -mt-1"
          />
        </button>

        {/* Editorial Headline & Recommended Action */}
        <div className="min-w-0 flex-1 space-y-2.5">
          {/* Top Badge Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                'arc-mono inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-[0.1em]',
                isMorning
                  ? 'bg-[#ff6d1f]/18 text-[#a93d04] dark:text-[#ffb280]'
                  : 'bg-[#f5e7c6]/14 text-[#f5e7c6]'
              )}
            >
              <Sparkles className="h-3 w-3" />
              {isMorning ? 'Morning Launch' : 'Nightly Debrief'} · {personaLabel}
            </span>

            <span
              className={cn(
                'arc-mono inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium',
                isMorning
                  ? 'border-[var(--arc-border-strong)]/60 bg-[#fffaf0]/80 dark:bg-[#2a2723]/80 text-[var(--arc-text-secondary)]'
                  : 'border-[#f5e7c6]/20 bg-[#1a191e]/75 text-[#f5e7c6]/80'
              )}
            >
              <Bookmark className="h-3 w-3 text-[var(--arc-accent)]" />
              {savedTimeLabel}
            </span>
          </div>

          {/* Big Editorial Headline */}
          <h2
            className={cn(
              'font-editorial text-3xl sm:text-[38px] font-semibold tracking-tight leading-[1.06]',
              isMorning ? 'text-[#222222] dark:text-[#FAF3E1]' : 'text-[#FAF3E1]'
            )}
          >
            {greeting}
          </h2>
          <p
            className={cn(
              'text-xs sm:text-sm leading-relaxed max-w-xl',
              isMorning ? 'text-[#514839] dark:text-[#d8ccb6]' : 'text-[#d8ccb6]'
            )}
          >
            {subtitle}
          </p>

          {/* One Bold Move Highlight Strip */}
          <div
            className={cn(
              'mt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border px-4 py-3',
              isMorning
                ? 'border-[#ff6d1f]/35 bg-[#fff5e2]/88 dark:bg-[#33271d]/88'
                : 'border-[#ff6d1f]/40 bg-[#ff6d1f]/12'
            )}
          >
            <div className="min-w-0">
              <div className="arc-mono inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.11em] text-[var(--arc-accent-text)] dark:text-[#ff9c61]">
                <Zap className="h-3 w-3 fill-current" />
                {isMorning ? 'One Bold Move' : "Tomorrow's First Action"}
              </div>
              <p
                className={cn(
                  'mt-0.5 text-xs sm:text-[13.5px] font-semibold leading-snug',
                  isMorning ? 'text-[#222222] dark:text-[#FAF3E1]' : 'text-[#FAF3E1]'
                )}
              >
                {oneBoldMove}
              </p>
            </div>
            <Link
              href={focusHref}
              className="arc-spring-btn shrink-0 self-start sm:self-center inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 py-2 text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] whitespace-nowrap"
            >
              <Play className="h-3 w-3 fill-current" /> Start Focus
            </Link>
          </div>

          {biggestTrap && (
            <div className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--arc-warning-soft)] border border-[var(--arc-warning)]/30 px-3 py-1.5 text-[11px] text-[var(--arc-text)] dark:text-[#f5e7c6]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--arc-warning)]" />
              <span>{biggestTrap}</span>
            </div>
          )}

          {morningVerdict && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)]/70 bg-black/10 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 arc-mono text-[9.5px] uppercase tracking-wider text-[#ff9c61] font-bold">
                  <Flame className="h-3 w-3" /> Morning → Nightly
                </span>{' '}
                <strong className={isMorning ? 'text-[var(--arc-text)]' : 'text-[#FAF3E1]'}>
                  {morningVerdict.headline}
                </strong>
              </div>
              <Badge
                tone={
                  morningVerdict.status === 'nailed'
                    ? 'green'
                    : morningVerdict.status === 'partial'
                      ? 'accent'
                      : 'amber'
                }
              >
                {morningVerdict.status === 'nailed'
                  ? 'Nailed it'
                  : morningVerdict.status === 'partial'
                    ? 'Progress'
                    : morningVerdict.status === 'pending'
                      ? 'Open'
                      : 'No AM'}
              </Badge>
            </div>
          )}

          {/* Editorial Quote Footer */}
          <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
            <p
              className={cn(
                'font-editorial italic text-xs sm:text-[13px]',
                isMorning ? 'text-[#5b503e] dark:text-[#cfc2aa]' : 'text-[#d2c5ae]'
              )}
            >
              &ldquo;{quoteText}&rdquo;
            </p>
            <span
              className={cn(
                'arc-mono text-[10px] font-semibold uppercase tracking-[0.1em] shrink-0',
                isMorning ? 'text-[#6c604d] dark:text-[#b5a994]' : 'text-[#b5a994]'
              )}
            >
              — {quoteAuthor}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
