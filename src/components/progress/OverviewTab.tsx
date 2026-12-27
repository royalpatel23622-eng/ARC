'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  FileText,
  Flag,
  Flame,
  Hourglass,
  PenLine,
  Quote as QuoteIcon,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import { AnimatedNumber } from '@/components/motion/MotionPrimitives';
import type { SessionDrillDownPayload } from '@/components/progress/ProgressModals';
import { CornerActionLink, HatchedBar, cn } from '@/components/ui/Primitives';
import {
  formatDurationCompact,
  type ArcInsightResult,
  type FocusAnalytics,
  type GoalAnalyticsBundle,
  type HabitAnalyticsBundle,
} from '@/lib/domain/growth-analytics';
import type { JournalEntry, Quote } from '@/lib/types';

function ConsistencyTickArc({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const totalTicks = 28;
  const activeTicks = Math.round((clamped / 100) * totalTicks);
  const cx = 64;
  const cy = 58;
  const rInner = 37;
  const rOuter = 49;

  return (
    <div className="flex flex-col items-center shrink-0">
      <svg viewBox="0 0 128 64" className="w-[104px] h-[52px]" aria-hidden="true">
        {Array.from({ length: totalTicks }, (_, i) => {
          const deg = 180 + (i / (totalTicks - 1)) * 180;
          const rad = (deg * Math.PI) / 180;
          const x1 = cx + Math.cos(rad) * rInner;
          const y1 = cy + Math.sin(rad) * rInner;
          const x2 = cx + Math.cos(rad) * rOuter;
          const y2 = cy + Math.sin(rad) * rOuter;
          const filled = i < activeTicks;
          return (
            <line
              key={i}
              x1={x1.toFixed(1)}
              y1={y1.toFixed(1)}
              x2={x2.toFixed(1)}
              y2={y2.toFixed(1)}
              stroke={filled ? 'var(--arc-accent)' : 'var(--arc-border-strong)'}
              strokeOpacity={filled ? 1 : 0.35}
              strokeWidth={filled ? 4.2 : 2.6}
              strokeLinecap="round"
              className="transition-all duration-300"
            />
          );
        })}
      </svg>
      <span className="text-[10px] font-medium text-[var(--arc-text-muted)] -mt-1">
        {clamped === 0 ? 'No logs yet' : '30d pace'}
      </span>
    </div>
  );
}

function GoalMountainIllustration() {
  return (
    <svg viewBox="0 0 120 90" className="h-[74px] w-[96px] shrink-0" aria-hidden="true">
      <circle cx="88" cy="24" r="14" fill="var(--arc-sand)" opacity="0.55" />
      <path d="M12 78 L46 28 L78 78 Z" fill="var(--arc-border)" opacity="0.72" />
      <path d="M40 78 L66 38 L104 78 Z" fill="var(--arc-accent)" opacity="0.22" />
      <path d="M46 28 L55 43 L46 40 L37 43 Z" fill="var(--arc-surface-elevated)" opacity="0.9" />
      <line x1="66" y1="38" x2="66" y2="16" stroke="var(--arc-text-secondary)" strokeWidth="2" strokeLinecap="round" />
      <path d="M66 17 L83 22 L66 28 Z" fill="var(--arc-accent)" />
      <line x1="6" y1="79" x2="112" y2="79" stroke="var(--arc-border-strong)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function JournalBookIllustration() {
  return (
    <svg viewBox="0 0 120 90" className="h-[74px] w-[96px] shrink-0" aria-hidden="true">
      <rect x="20" y="24" width="38" height="48" rx="4" transform="rotate(-6 39 48)" fill="var(--arc-sand)" stroke="var(--arc-border-strong)" strokeWidth="1.4" />
      <rect x="58" y="24" width="38" height="48" rx="4" transform="rotate(6 77 48)" fill="var(--arc-surface-elevated)" stroke="var(--arc-border-strong)" strokeWidth="1.4" />
      <path d="M68 23 L76 23 L76 42 L72 38 L68 42 Z" fill="var(--arc-accent)" />
      <line x1="28" y1="38" x2="49" y2="36" stroke="var(--arc-border-strong)" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      <line x1="29" y1="47" x2="50" y2="45" stroke="var(--arc-border-strong)" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
      <line x1="66" y1="49" x2="87" y2="51" stroke="var(--arc-border-strong)" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
      <line x1="65" y1="58" x2="83" y2="60" stroke="var(--arc-border-strong)" strokeWidth="1.6" strokeLinecap="round" opacity="0.45" />
    </svg>
  );
}

export function OverviewTab({
  focus,
  habits,
  goals,
  journalEntries,
  consistencyIndex,
  insight,
  favoriteQuote,
  onDrillDown,
  onCheckInNextHabit,
  onOpenCreateGoal,
  onOpenWriteReview,
  onSwitchTab,
}: {
  focus: FocusAnalytics;
  habits: HabitAnalyticsBundle;
  goals: GoalAnalyticsBundle;
  journalEntries: JournalEntry[];
  consistencyIndex: number;
  insight: ArcInsightResult;
  favoriteQuote: Quote | null;
  onDrillDown: (payload: SessionDrillDownPayload) => void;
  onCheckInNextHabit: () => Promise<void> | void;
  onOpenCreateGoal: () => void;
  onOpenWriteReview: () => void;
  onSwitchTab: (tab: 'overview' | 'focus' | 'habits' | 'goals' | 'reviews') => void;
}) {
  const [chartMode, setChartMode] = useState<'actual' | 'planned'>('actual');
  const [checkingIn, setCheckingIn] = useState(false);

  const is7d = focus.bounds.days <= 7;
  const maxBarMins = Math.max(
    60,
    ...focus.dailySeries.map((d) =>
      chartMode === 'planned' ? Math.max(d.actualMinutes, d.plannedMinutes) : d.actualMinutes
    )
  );
  // Friendly rounded Y-axis ceiling in hours
  const yCeilingHours = Math.max(2, Math.ceil(maxBarMins / 60 / 2) * 2);
  const yCeilingMins = yCeilingHours * 60;
  const yTicks = [yCeilingHours, Math.round(yCeilingHours * 0.66), Math.round(yCeilingHours * 0.33), 0];

  const handleQuickCheckIn = async () => {
    setCheckingIn(true);
    try {
      await onCheckInNextHabit();
    } finally {
      setCheckingIn(false);
    }
  };

  const handleInsightCta = () => {
    if (insight.actionType === 'checkin_habit') {
      void handleQuickCheckIn();
    } else if (insight.actionType === 'create_goal') {
      onOpenCreateGoal();
    } else if (insight.actionType === 'write_review') {
      onOpenWriteReview();
    }
  };

  const latestJournal = journalEntries[0] || null;
  const uncheckedHabit = habits.activeHabits.find((h) => !h.summary.completedToday) || null;

  return (
    <div className="space-y-4">
      {/* ==================== ROW 1: 5 COMPACT KPI CARDS ==================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {/* KPI 1: Focus Time */}
        <div className="arc-bento-card relative overflow-hidden p-4 flex flex-col justify-between min-h-[126px]">
          <div className="flex items-center justify-between gap-2">
            <span className="arc-mono inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-[var(--arc-text-muted)]">
              <Hourglass className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
              Focus Time
            </span>
            {focus.deltaPercent !== null && (
              <span
                className={cn(
                  'arc-mono rounded-full px-1.5 py-0.5 text-[9.5px] font-bold',
                  focus.deltaPercent >= 0
                    ? 'bg-[var(--arc-success-soft)] text-[var(--arc-success)]'
                    : 'bg-[var(--arc-danger-soft)] text-[var(--arc-danger)]'
                )}
              >
                {focus.deltaPercent >= 0 ? `+${focus.deltaPercent}%` : `${focus.deltaPercent}%`}
              </span>
            )}
          </div>
          <div className="mt-2 font-editorial text-[34px] font-semibold leading-none tracking-tight tabular-nums">
            {formatDurationCompact(focus.totalMinutes)}
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--arc-text-muted)] truncate relative z-10">
            Total study ({focus.bounds.label})
          </p>
          {/* Subtle warm decorative wave matching reference */}
          <svg
            aria-hidden="true"
            viewBox="0 0 120 40"
            className="pointer-events-none absolute -bottom-1 right-0 w-24 h-10 text-[var(--arc-accent)] opacity-15"
            fill="currentColor"
          >
            <path d="M0 40 Q32 8 66 24 T120 6 L120 40 Z" />
          </svg>
        </div>

        {/* KPI 2: Consistency Index */}
        <div className="arc-bento-card p-4 flex flex-col justify-between min-h-[126px]">
          <span className="arc-mono inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-[var(--arc-text-muted)]">
            <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Consistency
          </span>
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-editorial text-[32px] font-semibold leading-none tabular-nums">
                <AnimatedNumber value={consistencyIndex} />
                <span className="text-xs font-sans font-medium text-[var(--arc-text-muted)]"> /100</span>
              </div>
              <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--arc-text-muted)]">
                Combined habit &amp; goal velocity
              </p>
            </div>
            <ConsistencyTickArc value={consistencyIndex} />
          </div>
        </div>

        {/* KPI 3: Active Study Days */}
        <div className="arc-bento-card p-4 flex flex-col justify-between min-h-[126px]">
          <span className="arc-mono inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-[var(--arc-text-muted)]">
            <CalendarDays className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Active Study Days
          </span>
          <div className="mt-1 font-editorial text-[32px] font-semibold leading-none tabular-nums">
            <AnimatedNumber value={focus.activeDaysCount} />
            <span className="text-base font-sans font-medium text-[var(--arc-text-muted)]">
              {' '}
              / {focus.bounds.days}
            </span>
          </div>
          {is7d ? (
            <div className="mt-2 grid grid-cols-7 gap-1">
              {focus.dailySeries.map((day) => {
                const active = day.actualMinutes > 0;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() =>
                      onDrillDown({
                        title: `${day.shortDay}, ${day.label}`,
                        subtitle: `${day.sessionsCount} completed session(s)`,
                        sessions: day.sessions,
                      })
                    }
                    title={`${day.label}: ${formatDurationCompact(day.actualMinutes)}`}
                    className={cn(
                      'rounded-md py-1 text-center leading-none transition-all duration-150 cursor-pointer border',
                      active
                        ? 'border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] font-bold'
                        : 'border-[var(--arc-border)] bg-[var(--arc-bg)]/70 text-[var(--arc-text-muted)]'
                    )}
                  >
                    <div className="text-[8.5px]">{day.shortDay.slice(0, 3)}</div>
                    <div className="arc-mono text-[9.5px] mt-0.5">{day.dayNum}</div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-2.5 space-y-1">
              <div className="flex justify-between text-[10.5px] text-[var(--arc-text-muted)]">
                <span>Active rate</span>
                <span className="arc-mono font-semibold text-[var(--arc-text)]">
                  {Math.round((focus.activeDaysCount / Math.max(1, focus.elapsedDaysCount)) * 100)}%
                </span>
              </div>
              <HatchedBar
                percent={Math.round((focus.activeDaysCount / Math.max(1, focus.elapsedDaysCount)) * 100)}
                color="accent"
                heightClass="h-1.5"
              />
            </div>
          )}
        </div>

        {/* KPI 4: Routines Today (Signature Vivid Orange Card!) */}
        <div
          className="relative rounded-[22px] p-4 flex flex-col justify-between min-h-[126px] border border-[#d6500a]/25 shadow-[0_14px_28px_-14px_rgba(255,109,31,0.72)]"
          style={{
            background: 'linear-gradient(155deg, #ff853d 0%, #ff6d1f 55%, #ec590b 100%)',
          }}
        >
          <span className="arc-mono inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-[#222222]/85">
            <Zap className="h-3.5 w-3.5 fill-current" />
            Routines Today
          </span>
          <div className="mt-1 font-editorial text-[34px] font-semibold leading-none text-[#222222] tabular-nums">
            <AnimatedNumber value={habits.completedToday} />
            <span className="text-lg font-sans font-medium text-[#222222]/75">
              {' '}
              / {habits.totalActive}
            </span>
          </div>
          <div className="mt-2 border-t border-[#222222]/20 pt-2 text-[11px] font-semibold text-[#222222]/88">
            Weekly adherence: {habits.weeklyAdherenceAvg}%
          </div>
        </div>

        {/* KPI 5: Active Goals */}
        <div className="arc-bento-card p-4 flex flex-col justify-between min-h-[126px]">
          <span className="arc-mono inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-[var(--arc-text-muted)]">
            <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Active Goals
          </span>
          <div className="mt-1 font-editorial text-[34px] font-semibold leading-none tabular-nums">
            <AnimatedNumber value={goals.activeGoals.length} />
          </div>
          <div className="mt-2">
            {goals.activeGoals.length > 0 ? (
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px] text-[var(--arc-text-muted)]">
                  <span>Avg completion</span>
                  <span className="arc-mono font-semibold text-[var(--arc-text)]">{goals.avgProgress}%</span>
                </div>
                <HatchedBar percent={goals.avgProgress} color="green" heightClass="h-1.5" />
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenCreateGoal}
                className="text-[11px] font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
              >
                + Create first goal
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ==================== ROW 2: FOCUS OUTPUT + ARC INSIGHTS ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* FOCUS OUTPUT (8 cols) */}
        <section className="arc-bento-card lg:col-span-8 p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
            <div>
              <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
                <BarChart3 className="h-4 w-4 text-[var(--arc-accent-text)]" />
                Focus Output
              </h2>
              <p className="text-[11.5px] text-[var(--arc-text-muted)] mt-0.5">
                Completed study minutes logged per day ({focus.bounds.label})
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="arc-mono rounded-full bg-[var(--arc-accent-soft)] border border-[var(--arc-accent)]/25 px-2.5 py-1 text-[11px] font-bold text-[var(--arc-accent-text)]">
                {formatDurationCompact(focus.totalMinutes)} total
              </span>
              <span className="arc-mono rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--arc-text-secondary)]">
                {formatDurationCompact(focus.avgPerActiveDayMinutes)} avg / active day
              </span>
              <div
                role="tablist"
                aria-label="Focus chart comparison"
                className="inline-flex rounded-full p-0.5 border border-[var(--arc-border)]"
              >
                {(['actual', 'planned'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={chartMode === m}
                    onClick={() => setChartMode(m)}
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-[10.5px] font-medium capitalize cursor-pointer transition-colors',
                      chartMode === m
                        ? 'bg-[var(--arc-accent)] text-[#222222] font-semibold'
                        : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                    )}
                  >
                    {m === 'planned' ? 'vs Goal' : 'Actual'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {is7d ? (
            /* Precision 7-day interactive bar view matching reference ("0h so far" dashed card + best day highlight!) */
            <div className="relative pt-4 pb-1">
              <div className="flex gap-3">
                {/* Y-Axis scale */}
                <div className="hidden sm:flex flex-col justify-between h-[196px] pb-1 pr-1 text-right arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0 w-7">
                  {yTicks.map((t, idx) => (
                    <span key={idx}>{t}h</span>
                  ))}
                </div>

                {/* Chart Grid & Bars */}
                <div className="relative flex-1 min-w-0">
                  {/* Horizontal dashed guide lines */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[196px] flex flex-col justify-between"
                  >
                    {yTicks.map((_, idx) => (
                      <div
                        key={idx}
                        className={cn(
                          'border-t w-full',
                          idx === yTicks.length - 1
                            ? 'border-[var(--arc-border-strong)]/60'
                            : 'border-[var(--arc-border)]/70'
                        )}
                      />
                    ))}
                  </div>

                  {/* Interactive Columns */}
                  <div className="relative z-10 grid grid-cols-7 gap-2 sm:gap-3 h-[196px] items-end px-1">
                    {focus.dailySeries.map((day) => {
                      const heightPct =
                        day.actualMinutes > 0
                          ? Math.max(8, Math.min(100, (day.actualMinutes / yCeilingMins) * 100))
                          : 0;
                      const goalLinePct = Math.min(100, (day.plannedMinutes / yCeilingMins) * 100);
                      const isEmptyToday = day.isToday && day.actualMinutes === 0;
                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() =>
                            onDrillDown({
                              title: `${day.shortDay}, ${day.label}`,
                              subtitle: `${day.sessionsCount} session(s) · Target ${formatDurationCompact(day.plannedMinutes)}`,
                              sessions: day.sessions,
                            })
                          }
                          title={`${day.label}: ${formatDurationCompact(day.actualMinutes)} logged (target ${formatDurationCompact(day.plannedMinutes)})`}
                          className="group relative h-full flex flex-col items-center justify-end focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--arc-accent)] rounded-lg cursor-pointer"
                        >
                          {/* Optional Planned Goal hairline when "vs Goal" toggled */}
                          {chartMode === 'planned' && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-[var(--arc-text-muted)]/60"
                              style={{ bottom: `${goalLinePct}%` }}
                            />
                          )}

                          {isEmptyToday ? (
                            <div className="w-full max-w-[78px] h-[52px] rounded-xl border border-dashed border-[var(--arc-border-strong)] bg-[var(--arc-bg)]/55 flex flex-col items-center justify-center text-[10px] font-medium text-[var(--arc-text-muted)] leading-tight group-hover:border-[var(--arc-accent)] transition-colors">
                              <span className="arc-mono font-bold">0h</span>
                              <span>so far</span>
                            </div>
                          ) : day.actualMinutes > 0 ? (
                            <>
                              <span className="arc-mono text-[11px] font-bold text-[var(--arc-text)] mb-1">
                                {formatDurationCompact(day.actualMinutes)}
                              </span>
                              <div
                                className={cn(
                                  'w-full max-w-[78px] rounded-t-xl transition-all duration-300 group-hover:brightness-105',
                                  day.isBestDay
                                    ? 'bg-gradient-to-t from-[#ea580c] to-[#ff7d36] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)]'
                                    : 'bg-gradient-to-t from-[#ffa76e] to-[#ffbe94]'
                                )}
                                style={{ height: `${heightPct}%` }}
                              />
                            </>
                          ) : (
                            <span className="arc-mono text-[10.5px] text-[var(--arc-text-muted)] mb-1.5">
                              {day.isFuture ? '—' : '0h'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* X-Axis Labels */}
                  <div className="grid grid-cols-7 gap-2 sm:gap-3 pt-2 px-1 text-center">
                    {focus.dailySeries.map((day) => (
                      <div key={day.date} className="leading-tight">
                        <div
                          className={cn(
                            'text-[10.5px] font-medium',
                            day.isToday
                              ? 'text-[var(--arc-accent-text)] font-bold'
                              : 'text-[var(--arc-text-secondary)]'
                          )}
                        >
                          {day.shortDay}
                        </div>
                        <div className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                          {day.dayNum}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Scalable Recharts BarChart for 30d / 90d / Custom */
            <div className="h-[236px] w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={focus.dailySeries}
                  onClick={(state) => {
                    const idx =
                      typeof state?.activeTooltipIndex === 'number'
                        ? state.activeTooltipIndex
                        : -1;
                    const pt = idx >= 0 ? focus.dailySeries[idx] : undefined;
                    if (pt) {
                      onDrillDown({
                        title: `${pt.shortDay}, ${pt.label}`,
                        subtitle: `${pt.sessionsCount} completed session(s)`,
                        sessions: pt.sessions,
                      });
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10.5, fill: 'var(--arc-text-muted)' }}
                    interval={focus.bounds.days > 45 ? 10 : focus.bounds.days > 14 ? 4 : 0}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: 'var(--arc-text-muted)' }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 60)}h`}
                    width={34}
                  />
                  <Tooltip
                    formatter={(value, name) => [
                      formatDurationCompact(Number(value || 0)),
                      name === 'actualMinutes' ? 'Logged' : 'Daily Goal',
                    ]}
                    contentStyle={{
                      backgroundColor: 'var(--arc-surface-elevated)',
                      border: '1px solid var(--arc-border-strong)',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: 'var(--arc-text)',
                    }}
                  />
                  {chartMode === 'planned' && (
                    <Bar
                      dataKey="plannedMinutes"
                      name="Daily Goal"
                      fill="var(--arc-border-strong)"
                      fillOpacity={0.35}
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                  <Bar
                    dataKey="actualMinutes"
                    name="actualMinutes"
                    radius={[5, 5, 0, 0]}
                    className="cursor-pointer"
                  >
                    {focus.dailySeries.map((pt) => (
                      <Cell
                        key={pt.date}
                        fill={pt.isBestDay ? '#FF6D1F' : '#FFA870'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* ARC INSIGHTS (4 cols) */}
        <section className="arc-bento-card lg:col-span-4 p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-accent-text)]">
              <Sparkles className="h-4 w-4" />
              ARC Insights
            </h2>
            <button
              type="button"
              onClick={() => onSwitchTab('focus')}
              className="text-[11px] font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
            >
              Deep dive →
            </button>
          </div>

          <div className="flex items-center justify-center gap-3 my-auto py-2">
            <div className="relative shrink-0 flex flex-col items-center">
              <div className="arc-roam-float">
                <ArcCompanion
                  state={insight.mood}
                  followCursor
                  className="h-24 w-24 sm:h-[108px] sm:w-[108px] drop-shadow-[0_12px_20px_rgba(238,89,81,0.32)]"
                />
              </div>
              <div aria-hidden="true" className="arc-roam-shadow arc-roam-shadow-float h-2 w-16 rounded-full -mt-1" />
            </div>

            <div className="arc-speech-in relative rounded-2xl border border-[var(--arc-border-strong)]/60 bg-[var(--arc-bg)]/85 px-3.5 py-3 shadow-sm max-w-[210px]">
              <p className="font-editorial italic text-[14.5px] leading-snug text-[var(--arc-text)]">
                {insight.headline}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--arc-border)]/70 pt-3">
            <div className="min-w-0">
              <div className="arc-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--arc-text-muted)]">
                Next action
              </div>
              <div className="text-xs font-semibold text-[var(--arc-text)] truncate">
                {insight.nextActionLabel}
              </div>
            </div>
            {insight.actionType === 'start_focus' ? (
              <Link
                href={insight.href}
                className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3.5 py-2 text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] whitespace-nowrap"
              >
                Open Focus <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleInsightCta}
                disabled={checkingIn}
                className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3.5 py-2 text-xs font-bold text-[#222222] shadow-[0_8px_18px_-8px_rgba(255,109,31,0.75)] whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {insight.actionType === 'checkin_habit' ? 'Check in' : insight.actionType === 'create_goal' ? 'Create goal' : 'Write'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* ==================== ROW 3: ROUTINE CONSISTENCY / GOAL PROGRESS / REVIEW & REFLECTION ==================== */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Routine Consistency */}
        <section className="arc-bento-card p-4 sm:p-5 flex flex-col justify-between gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              <Flame className="h-4 w-4 text-[var(--arc-accent-text)]" />
              Routine Consistency
            </h2>
            <button
              type="button"
              onClick={() => onSwitchTab('habits')}
              className="text-[11px] font-medium text-[var(--arc-accent-text)] hover:underline cursor-pointer"
            >
              Details
            </button>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-editorial text-3xl font-semibold leading-none tabular-nums">
                {habits.weeklyAdherenceAvg}%
                <span className="ml-1.5 text-sm font-sans font-normal text-[var(--arc-text-muted)]">
                  adherence
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[var(--arc-text-muted)]">
                {habits.thisWeekCompleted} of {habits.thisWeekTarget || 0} this week
              </p>
            </div>

            {uncheckedHabit ? (
              <button
                type="button"
                disabled={checkingIn}
                onClick={() => void handleQuickCheckIn()}
                className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer shrink-0 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                Check in
              </button>
            ) : habits.totalActive > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--arc-success-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--arc-success)] shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5" /> All done
              </span>
            ) : (
              <Link
                href="/personal"
                className="arc-spring-btn inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-3 py-1.5 text-xs font-medium text-[var(--arc-text)]"
              >
                Add routine
              </Link>
            )}
          </div>

          <HatchedBar percent={habits.weeklyAdherenceAvg} color="accent" heightClass="h-2.5" />
        </section>

        {/* Card 2: Goal Progress */}
        <section className="arc-bento-card p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              <Flag className="h-4 w-4 text-[var(--arc-accent-text)]" />
              Goal Progress
            </h2>
            {goals.activeGoals.length > 0 && (
              <button
                type="button"
                onClick={() => onSwitchTab('goals')}
                className="text-[11px] font-medium text-[var(--arc-accent-text)] hover:underline cursor-pointer"
              >
                View all
              </button>
            )}
          </div>

          {goals.activeGoals.length === 0 ? (
            <div className="flex items-center gap-3.5 my-auto">
              <GoalMountainIllustration />
              <div className="min-w-0 space-y-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--arc-text)]">No active goals</h3>
                  <p className="text-[11.5px] leading-snug text-[var(--arc-text-muted)]">
                    Define goals with milestones in <strong className="text-[var(--arc-text-secondary)]">Plan</strong> to visualize velocity.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenCreateGoal}
                  className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
                >
                  <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" /> Create goal
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 my-auto">
              {goals.activeGoals.slice(0, 3).map((item) => (
                <div key={item.goal.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium truncate">{item.goal.title}</span>
                    <span className="arc-mono font-semibold text-[var(--arc-accent-text)]">
                      {item.progress}%
                    </span>
                  </div>
                  <HatchedBar
                    percent={item.progress}
                    color={item.progress >= 70 ? 'green' : 'accent'}
                    heightClass="h-2"
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Card 3: Review & Reflection */}
        <section className="arc-bento-card p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              <FileText className="h-4 w-4 text-[var(--arc-accent-text)]" />
              Review &amp; Reflection
            </h2>
            {journalEntries.length > 0 && (
              <button
                type="button"
                onClick={() => onSwitchTab('reviews')}
                className="text-[11px] font-medium text-[var(--arc-accent-text)] hover:underline cursor-pointer"
              >
                Timeline
              </button>
            )}
          </div>

          {!latestJournal ? (
            <div className="flex items-center gap-3.5 my-auto">
              <JournalBookIllustration />
              <div className="min-w-0 space-y-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--arc-text)]">No reviews recorded yet</h3>
                  <p className="text-[11.5px] leading-snug text-[var(--arc-text-muted)]">
                    Log daily check-ins, weekly reviews, or reflections to track growth.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenWriteReview}
                  className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3.5 py-1.5 text-xs font-bold text-[#222222] shadow-[0_8px_16px_-8px_rgba(255,109,31,0.7)] cursor-pointer"
                >
                  <PenLine className="h-3.5 w-3.5" /> Write reflection
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 my-auto">
              <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">
                    {latestJournal.title || `${latestJournal.entry_type.replace(/_/g, ' ')} check-in`}
                  </span>
                  <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                    {latestJournal.entry_date}
                  </span>
                </div>
                {latestJournal.content && (
                  <p className="mt-1 text-[11.5px] text-[var(--arc-text-secondary)] line-clamp-2">
                    {latestJournal.content}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onOpenWriteReview}
                className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3.5 py-1.5 text-xs font-bold text-[#222222] cursor-pointer"
              >
                <PenLine className="h-3.5 w-3.5" /> Write reflection
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Preserved Operating Principle Quote Card */}
      {favoriteQuote && (
        <section className="arc-bento-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="arc-mono inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--arc-accent-text)]">
              <QuoteIcon className="h-3.5 w-3.5" /> Operating Principle
            </div>
            <blockquote className="font-editorial text-base sm:text-lg">
              &ldquo;{favoriteQuote.quote_text}&rdquo;
            </blockquote>
            <div className="text-xs text-[var(--arc-text-muted)]">
              — <strong className="text-[var(--arc-text)]">{favoriteQuote.author}</strong>
              {favoriteQuote.source ? ` · ${favoriteQuote.source}` : ''}
            </div>
          </div>
          <CornerActionLink href="/quotes" label="Open Quote Library" />
        </section>
      )}
    </div>
  );
}
