'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Lock,
  PenLine,
  Search,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { Badge, Input, cn } from '@/components/ui/Primitives';
import {
  buildGroundedRecap,
  type FocusAnalytics,
  type GoalAnalyticsBundle,
  type HabitAnalyticsBundle,
} from '@/lib/domain/growth-analytics';
import type { JournalEntry } from '@/lib/types';

export function ReviewsAnalyticsTab({
  journalEntries,
  focus,
  habits,
  goals,
  onOpenWriteReview,
}: {
  journalEntries: JournalEntry[];
  focus: FocusAnalytics;
  habits: HabitAnalyticsBundle;
  goals: GoalAnalyticsBundle;
  onOpenWriteReview: () => void;
}) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'daily' | 'weekly_review' | 'monthly_review'>('all');
  const [includePrivate, setIncludePrivate] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const recap = useMemo(
    () =>
      buildGroundedRecap({
        focus,
        habits,
        goals,
        journalEntries,
        includePrivateJournal: includePrivate,
      }),
    [focus, goals, habits, includePrivate, journalEntries]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return journalEntries.filter((entry) => {
      if (typeFilter !== 'all' && entry.entry_type !== typeFilter) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.biggest_achievement.toLowerCase().includes(q) ||
        entry.entry_date.includes(q)
      );
    });
  }, [journalEntries, query, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Grounded Activity Recap (private journal excluded unless user explicitly opts in) */}
      <section className="arc-bento-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-accent-text)]">
              <Sparkles className="h-4 w-4" />
              Period Recap ({focus.bounds.label})
            </h2>
            <p className="text-[11.5px] text-[var(--arc-text-muted)]">
              Built strictly from real focus, task, habit, and goal records
            </p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-3 py-1.5 text-[11px] text-[var(--arc-text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includePrivate}
              onChange={(e) => setIncludePrivate(e.target.checked)}
              className="accent-[#FF6D1F]"
            />
            <Lock className="h-3 w-3 text-[var(--arc-text-muted)]" />
            Include private journal
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3.5 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--arc-success)]">
              <Trophy className="h-3.5 w-3.5" /> Achievements
            </div>
            {recap.achievements.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">No completed milestones or sessions yet.</p>
            ) : (
              <ul className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
                {recap.achievements.map((a, idx) => (
                  <li key={idx}>• {a}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3.5 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--arc-warning)]">
              <AlertCircle className="h-3.5 w-3.5" /> Missed Targets
            </div>
            {recap.missedTargets.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">All tracked targets are on pace.</p>
            ) : (
              <ul className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
                {recap.missedTargets.map((m, idx) => (
                  <li key={idx}>• {m}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3.5 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--arc-accent-text)]">
              <ArrowRight className="h-3.5 w-3.5" /> Next Steps
            </div>
            {recap.nextSteps.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">Stay consistent and log your next session.</p>
            ) : (
              <ul className="space-y-1.5 text-xs text-[var(--arc-text-secondary)]">
                {recap.nextSteps.map((n, idx) => (
                  <li key={idx}>• {n}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {includePrivate && recap.journalSnippets.length > 0 && (
          <div className="border-t border-[var(--arc-border)]/70 pt-3 space-y-1.5">
            <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
              Included Journal Highlights
            </div>
            {recap.journalSnippets.map((snip) => (
              <div key={snip.id} className="rounded-lg bg-[var(--arc-bg)]/60 px-3 py-2 text-xs text-[var(--arc-text-secondary)]">
                <strong className="text-[var(--arc-text)]">{snip.title}</strong> ({snip.date}): {snip.snippet}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Search, Filters & Write Reflection */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reflections..."
              className="pl-8 min-h-[36px] text-xs"
            />
          </div>
          <div role="tablist" aria-label="Review type filter" className="inline-flex rounded-full p-0.5 border border-[var(--arc-border)]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'daily', label: 'Daily' },
                { id: 'weekly_review', label: 'Weekly' },
                { id: 'monthly_review', label: 'Monthly' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={typeFilter === f.id}
                onClick={() => setTypeFilter(f.id)}
                className={cn(
                  'rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer transition-colors',
                  typeFilter === f.id
                    ? 'bg-[var(--arc-accent)] text-[#222222] font-semibold'
                    : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenWriteReview}
          className="arc-spring-btn inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 py-2 text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] cursor-pointer shrink-0"
        >
          <PenLine className="h-3.5 w-3.5" /> Write reflection
        </button>
      </div>

      {/* Review Timeline */}
      {filtered.length === 0 ? (
        <div className="arc-bento-card p-10 text-center space-y-2.5">
          <h3 className="font-editorial text-xl font-medium">
            {journalEntries.length === 0 ? 'No reviews recorded yet' : 'No matching reflections'}
          </h3>
          <p className="text-xs text-[var(--arc-text-muted)]">
            {journalEntries.length === 0
              ? 'Capture daily check-ins, weekly wins, and monthly retrospectives to track real growth.'
              : 'Try adjusting your search or filter.'}
          </p>
          {journalEntries.length === 0 && (
            <button
              type="button"
              onClick={onOpenWriteReview}
              className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 py-2 text-xs font-bold text-[#222222] cursor-pointer"
            >
              <PenLine className="h-3.5 w-3.5" /> Write first reflection
            </button>
          )}
        </div>
      ) : (
        <ol className="relative ml-2 border-l border-[var(--arc-border-strong)] pl-5 space-y-3">
          {filtered.map((entry) => {
            const isOpen = Boolean(expandedIds[entry.id]);
            return (
              <li key={entry.id} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute -left-[25px] top-4 h-2.5 w-2.5 rounded-full border-2 border-[var(--arc-accent)] bg-[var(--arc-surface)]"
                />
                <div className="arc-bento-card p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold truncate">
                          {entry.title || `${entry.entry_type.replace(/_/g, ' ')} reflection`}
                        </span>
                        <Badge tone="neutral">{entry.entry_type.replace(/_/g, ' ')}</Badge>
                      </div>
                      <div className="arc-mono text-[10.5px] text-[var(--arc-text-muted)] mt-0.5">
                        {entry.entry_date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [entry.id]: !isOpen }))
                      }
                      aria-label="Toggle reflection details"
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] cursor-pointer shrink-0"
                    >
                      {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  {entry.content && (
                    <p
                      className={cn(
                        'text-xs text-[var(--arc-text-secondary)] whitespace-pre-wrap',
                        !isOpen && 'line-clamp-2'
                      )}
                    >
                      {entry.content}
                    </p>
                  )}
                  {(entry.biggest_achievement || entry.biggest_obstacle) && (isOpen || !entry.content) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {entry.biggest_achievement && (
                        <div className="rounded-lg bg-[var(--arc-success-soft)] px-2.5 py-1.5 text-[11px] text-[var(--arc-text)]">
                          <strong>Win:</strong> {entry.biggest_achievement}
                        </div>
                      )}
                      {entry.biggest_obstacle && (
                        <div className="rounded-lg bg-[var(--arc-warning-soft)] px-2.5 py-1.5 text-[11px] text-[var(--arc-text)]">
                          <strong>Obstacle:</strong> {entry.biggest_obstacle}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
