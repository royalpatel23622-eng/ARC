'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Flame, Trophy } from 'lucide-react';
import { Badge, HatchedBar, cn } from '@/components/ui/Primitives';
import type { HabitAnalyticsBundle } from '@/lib/domain/growth-analytics';

export function HabitsAnalyticsTab({
  habits,
  onToggleHabitToday,
}: {
  habits: HabitAnalyticsBundle;
  onToggleHabitToday: (habitId: string, habitName: string, wasCompleted: boolean) => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleToggle = async (habitId: string, name: string, wasCompleted: boolean) => {
    setBusyId(habitId);
    try {
      await onToggleHabitToday(habitId, name, wasCompleted);
    } finally {
      setBusyId(null);
    }
  };

  if (habits.activeHabits.length === 0) {
    return (
      <div className="arc-bento-card p-10 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
          <Flame className="h-6 w-6" />
        </div>
        <h2 className="font-editorial text-xl font-medium">No active habits yet</h2>
        <p className="text-xs text-[var(--arc-text-muted)] max-w-sm mx-auto">
          Create daily or weekday routines in Personal Dev to unlock streaks, weekly adherence, and completion heatmaps.
        </p>
        <Link
          href="/personal"
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-4 py-2 text-xs font-bold text-[#222222]"
        >
          Open Journal &amp; Habits
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Adherence Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Today&apos;s Check-ins
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {habits.completedToday}
            <span className="text-base font-sans text-[var(--arc-text-muted)]"> / {habits.totalActive}</span>
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Incomplete today is in progress
          </p>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Weekly Adherence
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {habits.weeklyAdherenceAvg}%
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            {habits.thisWeekCompleted} of {habits.thisWeekTarget} check-ins
          </p>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Monthly Adherence
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {habits.monthlyAdherenceAvg}%
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Trailing 30-day average
          </p>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Best Streak
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {Math.max(0, ...habits.activeHabits.map((h) => h.longestStreak))}d
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Longest unbroken run
          </p>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-end gap-3 text-[11px] text-[var(--arc-text-muted)] px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-[var(--arc-accent)]" /> Completed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] border border-dashed border-[var(--arc-accent)] bg-[var(--arc-accent-soft)]" /> In progress (today)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] border border-[var(--arc-border-strong)] bg-[var(--arc-bg)]" /> Missed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-[var(--arc-surface-muted)]/60 opacity-55" /> Unscheduled
        </span>
      </div>

      {/* Individual Habit Cards + 30-Day Heatmap */}
      <div className="space-y-3.5">
        {habits.activeHabits.map((item) => {
          const { habit, summary } = item;
          const isBusy = busyId === habit.id;
          return (
            <section key={habit.id} className="arc-bento-card p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggle(habit.id, habit.name, summary.completedToday)}
                  className="flex items-center gap-3 text-left min-w-0 cursor-pointer disabled:opacity-60 group"
                >
                  <CheckCircle2
                    className={cn(
                      'h-6 w-6 shrink-0 transition-transform duration-200',
                      summary.completedToday
                        ? 'text-[var(--arc-success)] scale-100 arc-check-pop'
                        : 'text-[var(--arc-text-muted)] group-hover:text-[var(--arc-accent-text)] group-hover:scale-105'
                    )}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold truncate">{habit.name}</span>
                      <Badge tone="neutral">{habit.frequency}</Badge>
                    </div>
                    <div className="arc-mono mt-0.5 text-[11px] text-[var(--arc-text-muted)]">
                      {summary.thisWeekCount}/{summary.weeklyTarget} this week · {summary.last30DaysCount} in 30d
                    </div>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--arc-accent-soft)] px-2.5 py-1 arc-mono text-[11px] font-bold text-[var(--arc-accent-text)]">
                    <Flame className="h-3.5 w-3.5" /> {item.currentStreak}d
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2.5 py-1 arc-mono text-[11px] text-[var(--arc-text-secondary)]">
                    <Trophy className="h-3 w-3 text-[var(--arc-warning)]" /> Best {item.longestStreak}d
                  </span>
                  <Badge tone={summary.weeklyAdherencePercent >= 70 ? 'green' : 'amber'}>
                    {summary.weeklyAdherencePercent}% wk · {item.monthlyAdherencePercent}% mo
                  </Badge>
                </div>
              </div>

              <HatchedBar
                percent={summary.weeklyAdherencePercent}
                color={summary.completedToday ? 'green' : 'accent'}
                heightClass="h-1.5"
              />

              {/* 30-Day Heatmap Row */}
              <div className="grid grid-cols-10 sm:grid-cols-15 gap-1.5">
                {item.heatmapDays.map((cell, idx) => (
                  <div
                    key={cell.date}
                    title={`${cell.label}: ${cell.status.replace(/_/g, ' ')}`}
                    style={{ animationDelay: `${Math.min(idx * 8, 220)}ms` }}
                    className={cn(
                      'arc-heat-cell h-6 sm:h-7 rounded-[6px] border flex items-center justify-center text-[9px] arc-mono',
                      cell.status === 'completed' &&
                        'bg-[var(--arc-accent)] border-transparent text-[#222222] font-bold',
                      cell.status === 'in_progress' &&
                        'border-dashed border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]',
                      cell.status === 'missed' &&
                        'border-[var(--arc-border-strong)]/60 bg-[var(--arc-bg)] text-[var(--arc-text-muted)]',
                      (cell.status === 'unscheduled' || cell.status === 'future') &&
                        'border-transparent bg-[var(--arc-surface-muted)]/50 text-[var(--arc-text-muted)]/40'
                    )}
                  >
                    {Number(cell.date.slice(8, 10))}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
