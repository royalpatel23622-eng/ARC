'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  ChevronRight,
  Lightbulb,
  Settings,
  Sun,
  Users,
} from 'lucide-react';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import { Select, cn } from '@/components/ui/Primitives';
import {
  ALL_DB_STAGES,
  CREATOR_STAGES,
  computeChecklistProgress,
  formatStudioDateLabel,
  getNextProductionDeadline,
  type CreatorStageKey,
} from '@/lib/domain/content-studio';
import type { Contact, ContentItem, ContentStage } from '@/lib/types';

export interface EnrichedContentItem extends ContentItem {
  linkedContact: Contact | null;
}

export function ContentStudioOverview({
  items,
  todayStr,
  stageCounts,
  activeStageFilter,
  recentAnimKey,
  onQuickCaptureIdea,
  onSelectStageFilter,
  onOpenWorkspace,
  onChangeStage,
  onSwitchTab,
  onScheduleClick,
}: {
  items: EnrichedContentItem[];
  todayStr: string;
  stageCounts: Record<CreatorStageKey, number>;
  activeStageFilter: CreatorStageKey | 'all';
  recentAnimKey: CreatorStageKey | null;
  onQuickCaptureIdea: (title: string) => Promise<void>;
  onSelectStageFilter: (stage: CreatorStageKey) => void;
  onOpenWorkspace: (id: string, initialTab?: string) => void;
  onChangeStage: (id: string, nextStage: ContentStage) => Promise<void>;
  onSwitchTab: (tab: 'overview' | 'ideas' | 'pipeline' | 'calendar' | 'people' | 'published') => void;
  onScheduleClick: () => void;
}) {
  const [ideaDraft, setIdeaDraft] = useState('');
  const [capturing, setCapturing] = useState(false);

  const nextDeadline = getNextProductionDeadline(items, todayStr);
  const featured =
    items.find((i) => i.stage !== 'published') || items[0] || null;
  const featuredProgress = featured ? computeChecklistProgress(featured) : null;

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ideaDraft.trim();
    if (!clean || capturing) return;
    setCapturing(true);
    try {
      await onQuickCaptureIdea(clean);
      setIdeaDraft('');
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* ==================== TOP ROW: DIRECTOR HERO + NEXT UP ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left: Editorial Director ARC Hero Banner */}
        <section className="lg:col-span-8 relative overflow-hidden rounded-[24px] border border-[var(--arc-border)] bg-gradient-to-br from-[#fdf3df] via-[#fbf5e8] to-[#f4e4c4] dark:from-[#2b241c] dark:via-[#23201c] dark:to-[#1d1a17] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 shadow-[var(--arc-shadow)]">
          {/* Decorative Director ARC WebP Illustration */}
          <div className="shrink-0 self-center sm:self-end -mb-2 sm:-mb-6 sm:-ml-2 w-40 sm:w-56 md:w-64">
            <Image
              src="/images/content-studio/director-arc.webp"
              alt="Director ARC in studio chair with megaphone and clapperboard"
              width={256}
              height={256}
              unoptimized
              className="h-auto w-full object-contain select-none drop-shadow-[0_12px_20px_rgba(92,54,22,0.22)]"
            />
          </div>

          {/* Right Side: Headline + Quick Idea Capture */}
          <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
            <div>
              <h2 className="font-editorial italic text-3xl sm:text-[38px] font-semibold tracking-tight leading-[1.06] text-[#222222] dark:text-[#FAF3E1]">
                Ideas deserve
                <br />
                a first take.
              </h2>
              <svg
                aria-hidden="true"
                viewBox="0 0 180 10"
                className="mx-auto sm:mx-0 mt-1 w-40 h-2.5 text-[var(--arc-accent)]"
                fill="none"
              >
                <path
                  d="M2 7.5C48 2.4 118 2 178 6.2"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            <form
              onSubmit={(e) => void handleCapture(e)}
              className="flex items-center gap-2 rounded-full border border-[var(--arc-border-strong)]/60 bg-[#fffaf0]/92 dark:bg-[#191714]/90 p-1.5 pl-3.5 shadow-sm"
            >
              <Lightbulb className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
              <input
                type="text"
                value={ideaDraft}
                onChange={(e) => setIdeaDraft(e.target.value)}
                placeholder="Capture an idea..."
                aria-label="Quick capture content idea"
                className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-[var(--arc-text)] placeholder:text-[var(--arc-text-muted)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={capturing || !ideaDraft.trim()}
                aria-label="Save idea to Idea Vault"
                className="arc-spring-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--arc-accent)] text-[#222222] shadow-sm cursor-pointer disabled:opacity-45"
              >
                <ArrowRight className="h-4 w-4 stroke-[2.5]" />
              </button>
            </form>
          </div>
        </section>

        {/* Right: Next Up Card */}
        <section className="arc-bento-card lg:col-span-4 p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-4 my-auto">
            <Image
              src="/images/content-studio/icons/scheduled.webp"
              alt=""
              aria-hidden="true"
              width={96}
              height={96}
              unoptimized
              className="h-20 w-20 sm:h-24 sm:w-24 object-contain shrink-0 select-none"
            />
            <div className="min-w-0 space-y-1">
              <h3 className="font-editorial text-xl sm:text-2xl font-medium text-[var(--arc-text)]">
                Next up
              </h3>
              {nextDeadline ? (
                <>
                  <p className="text-xs font-semibold text-[var(--arc-text)] truncate">
                    {nextDeadline.item.title}
                  </p>
                  <p className="arc-mono text-[11px] font-semibold text-[var(--arc-accent-text)] capitalize">
                    {nextDeadline.kind} · {formatStudioDateLabel(nextDeadline.date)}
                  </p>
                </>
              ) : (
                <p className="text-xs text-[var(--arc-text-muted)]">
                  No production date set.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={nextDeadline ? () => onOpenWorkspace(nextDeadline.item.id, nextDeadline.kind === 'recording' ? 'recording' : 'publishing') : onScheduleClick}
            className="arc-spring-btn w-full inline-flex h-10 items-center justify-center gap-2 rounded-full border border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)] text-xs font-bold text-[var(--arc-accent-text)] hover:border-[var(--arc-accent)] cursor-pointer"
          >
            <Calendar className="h-3.5 w-3.5" />
            {nextDeadline ? 'Open production plan' : 'Schedule a recording'}
          </button>
        </section>
      </div>

      {/* ==================== ANIMATED FILM-STRIP PIPELINE ==================== */}
      <section aria-label="Production stage pipeline" className="arc-film-strip">
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {CREATOR_STAGES.map((st, idx) => {
            const count = stageCounts[st.key] || 0;
            const active = activeStageFilter === st.key;
            const animClass =
              recentAnimKey === st.key
                ? st.key === 'idea'
                  ? 'arc-studio-bulb-pulse'
                  : st.key === 'editing'
                    ? 'arc-studio-scissors-snip'
                    : st.key === 'published'
                      ? 'arc-studio-reel-spin'
                      : undefined
                : undefined;

            return (
              <div key={st.key} className="relative flex items-center">
                <button
                  type="button"
                  onClick={() => onSelectStageFilter(st.key)}
                  className={cn(
                    'arc-spring-btn w-full flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left cursor-pointer transition-all duration-200',
                    active || count > 0
                      ? 'border-[var(--arc-accent)]/55 bg-[var(--arc-accent-soft)] shadow-[0_8px_20px_-14px_rgba(255,109,31,0.75)]'
                      : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/80 hover:border-[var(--arc-accent)]/40'
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Image
                      src={st.iconPath}
                      alt=""
                      aria-hidden="true"
                      width={44}
                      height={44}
                      unoptimized
                      className={cn('h-10 w-10 sm:h-11 sm:w-11 object-contain shrink-0', animClass)}
                    />
                    <span className="text-xs font-bold text-[var(--arc-text)] truncate">
                      {st.label}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'arc-mono inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold shrink-0',
                      count > 0
                        ? 'bg-[var(--arc-accent)] text-[#222222]'
                        : 'border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-muted)]'
                    )}
                  >
                    {count}
                  </span>
                </button>
                {idx < CREATOR_STAGES.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="hidden xl:inline-flex pl-1 text-[var(--arc-text-muted)] text-xs shrink-0"
                  >
                    →
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ==================== BOTTOM SPLIT: IN PRODUCTION + TOOLBOX | STUDIO DESK ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {/* In Production / Idea Vault Featured Card */}
          <section className="arc-bento-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-editorial text-lg font-medium text-[var(--arc-text)]">
                In production / Idea Vault
              </h2>
              <button
                type="button"
                onClick={() => onSwitchTab('ideas')}
                className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
              >
                View all ({items.length}) →
              </button>
            </div>

            {!featured ? (
              <div className="rounded-2xl border border-dashed border-[var(--arc-border)] p-6 text-center text-xs text-[var(--arc-text-muted)]">
                Capture your first Startup Diaries idea in the studio banner above.
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/65 p-3.5">
                {/* Compact Episode Visual Thumbnail with Living ARC Mascot */}
                <div className="relative h-24 sm:h-24 w-full sm:w-40 shrink-0 rounded-xl overflow-hidden border border-[var(--arc-border)] bg-gradient-to-br from-[#f8e4bf] via-[#f2d4a2] to-[#e9c18a] dark:from-[#3a2f22] dark:to-[#241e18] flex items-end justify-center pt-2">
                  <span className="arc-mono absolute top-1.5 right-2 text-lg font-black tracking-tight text-white/75 dark:text-white/25 select-none">
                    ARC
                  </span>
                  <ArcCompanion
                    state={featured.stage === 'published' ? 'success' : 'wink'}
                    className="h-20 w-20 drop-shadow-[0_8px_12px_rgba(120,30,22,0.3)]"
                  />
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  <div>
                    <h3 className="font-editorial text-lg font-semibold leading-snug truncate">
                      {featured.title}
                    </h3>
                    <p className="text-[11.5px] text-[var(--arc-text-muted)] truncate">
                      {featured.series} · {featured.category}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={`Stage for ${featured.title}`}
                      value={featured.stage}
                      onChange={(e) =>
                        void onChangeStage(featured.id, e.target.value as ContentStage)
                      }
                      className="h-7 min-h-[28px] w-auto rounded-full py-0 pl-2.5 pr-6 text-[11px] font-semibold"
                    >
                      {ALL_DB_STAGES.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </Select>

                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-0.5 text-[11px] text-[var(--arc-text-secondary)]">
                      <Users className="h-3 w-3" />
                      {featured.linkedContact?.name || featured.guest_name || 'Guest: Unassigned'}
                    </span>

                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-2.5 py-0.5 arc-mono text-[10.5px] text-[var(--arc-text-secondary)]">
                      <Calendar className="h-3 w-3" />
                      {formatStudioDateLabel(featured.recording_date || featured.publish_date)}
                    </span>

                    {featuredProgress && featuredProgress.total > 0 && (
                      <span className="arc-mono text-[10.5px] font-semibold text-[var(--arc-accent-text)]">
                        {featuredProgress.done}/{featuredProgress.total} checks
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenWorkspace(featured.id)}
                  className="arc-spring-btn shrink-0 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] cursor-pointer whitespace-nowrap"
                >
                  Open workspace <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </section>

          {/* Creative Toolbox 3-Card Row */}
          <section className="arc-bento-card p-4 sm:p-5 space-y-3">
            <h2 className="font-editorial text-lg font-medium text-[var(--arc-text)]">
              Creative toolbox
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  label: 'Script & storyboard',
                  tab: 'script',
                  icon: '/images/content-studio/icons/storyboard.webp',
                },
                {
                  label: 'Assets & thumbnail',
                  tab: 'assets',
                  icon: '/images/content-studio/icons/assets.webp',
                },
                {
                  label: 'Shorts & repurpose',
                  tab: 'shorts',
                  icon: '/images/content-studio/icons/shorts.webp',
                },
              ].map((tool) => (
                <button
                  key={tool.tab}
                  type="button"
                  onClick={() =>
                    featured ? onOpenWorkspace(featured.id, tool.tab) : onSwitchTab('ideas')
                  }
                  className="arc-spring-btn flex items-center justify-between gap-2 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/65 p-3 text-left hover:border-[var(--arc-accent)] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Image
                      src={tool.icon}
                      alt=""
                      aria-hidden="true"
                      width={44}
                      height={44}
                      unoptimized
                      className="h-11 w-11 object-contain shrink-0"
                    />
                    <span className="text-xs font-bold leading-snug text-[var(--arc-text)]">
                      {tool.label}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Right: Studio Desk */}
        <aside className="arc-bento-card lg:col-span-4 p-4 sm:p-5 space-y-3">
          <h2 className="font-editorial text-lg font-medium text-[var(--arc-text)]">
            Studio desk
          </h2>

          <button
            type="button"
            onClick={() => onSwitchTab('calendar')}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/65 p-3.5 text-left hover:border-[var(--arc-accent)] cursor-pointer transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Calendar className="h-5 w-5 text-[var(--arc-accent-text)] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-[var(--arc-text)]">Content calendar</div>
                <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                  {nextDeadline ? `Next: ${formatStudioDateLabel(nextDeadline.date)}` : 'No recording scheduled.'}
                </div>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-1 text-[10.5px] font-bold text-[var(--arc-accent-text)]">
              Plan next
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSwitchTab('people')}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/65 p-3.5 text-left hover:border-[var(--arc-accent)] cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-3 text-xs font-bold text-[var(--arc-text)]">
              <Users className="h-5 w-5 text-[var(--arc-accent-text)] shrink-0" />
              Add guest / collaborator
            </span>
            <ChevronRight className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
          </button>

          <Link
            href="/briefings"
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/65 p-3.5 text-left hover:border-[var(--arc-accent)] transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Sun className="h-5 w-5 text-[var(--arc-accent-text)] shrink-0" />
              <div className="min-w-0">
                <div className="font-editorial italic text-sm font-semibold text-[var(--arc-text)]">
                  ARC briefing
                </div>
                <div className="text-[11px] text-[var(--arc-text-muted)]">
                  Include upcoming content plans in daily brief.
                </div>
              </div>
            </div>
            <Settings className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0" />
          </Link>
        </aside>
      </div>
    </div>
  );
}
