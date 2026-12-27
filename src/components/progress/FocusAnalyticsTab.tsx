'use client';

import React, { useState } from 'react';
import { Award, Clock, Flame, Layers, SunMedium, Target } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AnimatedNumber } from '@/components/motion/MotionPrimitives';
import type { SessionDrillDownPayload } from '@/components/progress/ProgressModals';
import { HatchedBar, cn } from '@/components/ui/Primitives';
import {
  formatDurationCompact,
  type FocusAnalytics,
} from '@/lib/domain/growth-analytics';

export function FocusAnalyticsTab({
  focus,
  onDrillDown,
}: {
  focus: FocusAnalytics;
  onDrillDown: (payload: SessionDrillDownPayload) => void;
}) {
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>('day');
  const [heatSpan, setHeatSpan] = useState<30 | 90>(90);

  const seriesData: Array<{
    label: string;
    actualMinutes: number;
    plannedMinutes: number;
    sessionsCount: number;
    sessions: FocusAnalytics['dailySeries'][number]['sessions'];
  }> =
    granularity === 'week'
      ? focus.weeklySeries
      : granularity === 'month'
        ? focus.monthlySeries
        : focus.dailySeries.map((d) => ({
            label: d.label,
            actualMinutes: d.actualMinutes,
            plannedMinutes: d.plannedMinutes,
            sessionsCount: d.sessionsCount,
            sessions: d.sessions,
          }));

  const heatSlice = heatSpan === 30 ? focus.heatmap90.slice(-30) : focus.heatmap90;

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="arc-bento-card p-4">
          <div className="arc-mono flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            <Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Completed Sessions
          </div>
          <div className="mt-1.5 font-editorial text-3xl font-semibold tabular-nums">
            <AnimatedNumber value={focus.completedSessionsCount} />
          </div>
          <div className="text-[11px] text-[var(--arc-text-muted)]">
            Avg {formatDurationCompact(focus.avgSessionMinutes)} / session
          </div>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            <Flame className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Active-Day Avg
          </div>
          <div className="mt-1.5 font-editorial text-3xl font-semibold tabular-nums">
            {formatDurationCompact(focus.avgPerActiveDayMinutes)}
          </div>
          <div className="text-[11px] text-[var(--arc-text-muted)]">
            {focus.activeDaysCount} active of {focus.elapsedDaysCount} elapsed
          </div>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            <Target className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Goal Hit Rate
          </div>
          <div className="mt-1.5 font-editorial text-3xl font-semibold tabular-nums">
            {focus.goalAchievementRate !== null ? `${focus.goalAchievementRate}%` : '—'}
          </div>
          <div className="text-[11px] text-[var(--arc-text-muted)]">
            {focus.goalAchievementRate !== null ? 'Days meeting daily goal' : 'Insufficient data'}
          </div>
        </div>

        <div className="arc-bento-card p-4">
          <div className="arc-mono flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            <Award className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Best Study Day
          </div>
          <div className="mt-1.5 font-editorial text-2xl sm:text-3xl font-semibold truncate">
            {focus.bestDay ? formatDurationCompact(focus.bestDay.actualMinutes) : '—'}
          </div>
          <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
            {focus.bestDay ? `${focus.bestDay.shortDay}, ${focus.bestDay.label}` : 'No sessions yet'}
          </div>
        </div>

        <div className="arc-bento-card p-4 col-span-2 lg:col-span-1">
          <div className="arc-mono flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            <SunMedium className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
            Peak Time
          </div>
          <div className="mt-1.5 font-editorial text-2xl sm:text-3xl font-semibold truncate">
            {focus.peakTimeOfDay ? focus.peakTimeOfDay.label : '—'}
          </div>
          <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
            {focus.peakTimeOfDay ? focus.peakTimeOfDay.rangeLabel : 'Log sessions to detect'}
          </div>
        </div>
      </div>

      {/* Planned vs Logged by Day / Week / Month */}
      <section className="arc-bento-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              Logged vs Planned Focus
            </h2>
            <p className="text-[11.5px] text-[var(--arc-text-muted)]">
              Click any bar to inspect the underlying completed sessions
            </p>
          </div>
          <div role="tablist" aria-label="Time granularity" className="inline-flex rounded-full p-0.5 border border-[var(--arc-border)]">
            {(['day', 'week', 'month'] as const).map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={granularity === g}
                onClick={() => setGranularity(g)}
                className={cn(
                  'rounded-full px-3 py-1 text-[11px] font-medium capitalize cursor-pointer transition-colors',
                  granularity === g
                    ? 'bg-[var(--arc-accent)] text-[#222222] font-semibold'
                    : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                )}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={seriesData}
              onClick={(state) => {
                const idx =
                  typeof state?.activeTooltipIndex === 'number'
                    ? state.activeTooltipIndex
                    : -1;
                const item = idx >= 0 ? seriesData[idx] : undefined;
                if (item) {
                  onDrillDown({
                    title: item.label,
                    subtitle: `${item.sessionsCount} completed session(s)`,
                    sessions: item.sessions,
                  });
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10.5, fill: 'var(--arc-text-muted)' }} />
              <YAxis
                tick={{ fontSize: 10.5, fill: 'var(--arc-text-muted)' }}
                tickFormatter={(v) => `${Math.round(Number(v) / 60)}h`}
                width={36}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatDurationCompact(Number(value || 0)),
                  name === 'actualMinutes' ? 'Logged' : 'Planned',
                ]}
                contentStyle={{
                  backgroundColor: 'var(--arc-surface-elevated)',
                  border: '1px solid var(--arc-border-strong)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--arc-text)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar
                dataKey="plannedMinutes"
                name="Planned"
                fill="var(--arc-border-strong)"
                fillOpacity={0.4}
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="actualMinutes"
                name="actualMinutes"
                fill="#FF6D1F"
                radius={[5, 5, 0, 0]}
                className="cursor-pointer"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Subject Distribution + Time of Day */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="arc-bento-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              Subject Distribution
            </h2>
          </div>

          {focus.subjectBreakdown.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--arc-border)] py-10 text-center text-xs text-[var(--arc-text-muted)]">
              No subject-tagged completed sessions in this date range.
            </div>
          ) : (
            <div className="space-y-2.5">
              {focus.subjectBreakdown.map((subj) => (
                <button
                  key={subj.subjectId}
                  type="button"
                  onClick={() =>
                    onDrillDown({
                      title: `${subj.subjectName} Sessions`,
                      subtitle: `${subj.sessionsCount} session(s) · ${subj.sharePercent}% of focus time`,
                      sessions: subj.sessions,
                    })
                  }
                  className="w-full text-left rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 hover:border-[var(--arc-accent)] transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-semibold truncate">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: subj.color }}
                      />
                      {subj.subjectName}
                    </span>
                    <span className="arc-mono text-[var(--arc-text-secondary)] shrink-0">
                      {formatDurationCompact(subj.minutes)} · {subj.sharePercent}%
                    </span>
                  </div>
                  <HatchedBar percent={subj.sharePercent} color="accent" heightClass="h-1.5" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="arc-bento-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <SunMedium className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              Most Productive Time of Day
            </h2>
          </div>

          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={focus.timeOfDayBuckets}
                onClick={(state) => {
                  const idx =
                    typeof state?.activeTooltipIndex === 'number'
                      ? state.activeTooltipIndex
                      : -1;
                  const b = idx >= 0 ? focus.timeOfDayBuckets[idx] : undefined;
                  if (b) {
                    onDrillDown({
                      title: `${b.label} (${b.rangeLabel})`,
                      subtitle: `${b.sessionsCount} completed session(s)`,
                      sessions: b.sessions,
                    });
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                <YAxis
                  tick={{ fontSize: 10.5, fill: 'var(--arc-text-muted)' }}
                  tickFormatter={(v) => `${Math.round(Number(v) / 60)}h`}
                  width={34}
                />
                <Tooltip
                  formatter={(v) => [formatDurationCompact(Number(v || 0)), 'Focus time']}
                  contentStyle={{
                    backgroundColor: 'var(--arc-surface-elevated)',
                    border: '1px solid var(--arc-border-strong)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: 'var(--arc-text)',
                  }}
                />
                <Bar dataKey="minutes" radius={[6, 6, 0, 0]} className="cursor-pointer">
                  {focus.timeOfDayBuckets.map((b) => (
                    <Cell
                      key={b.id}
                      fill={
                        focus.peakTimeOfDay?.id === b.id ? '#FF6D1F' : '#FFA870'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* 30 / 90-Day Focus Heatmap + Task Completion Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="arc-bento-card lg:col-span-7 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
                Focus Heatmap
              </h2>
              <p className="text-[11px] text-[var(--arc-text-muted)]">
                Click any square to reveal that day&apos;s sessions
              </p>
            </div>
            <div className="inline-flex rounded-full p-0.5 border border-[var(--arc-border)]">
              {([30, 90] as const).map((span) => (
                <button
                  key={span}
                  type="button"
                  onClick={() => setHeatSpan(span)}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[10.5px] font-medium cursor-pointer',
                    heatSpan === span
                      ? 'bg-[var(--arc-accent)] text-[#222222] font-semibold'
                      : 'text-[var(--arc-text-muted)]'
                  )}
                >
                  {span}D
                </button>
              ))}
            </div>
          </div>

          <div
            className={cn(
              'grid gap-1.5',
              heatSpan === 30 ? 'grid-cols-10 sm:grid-cols-15' : 'grid-cols-10 sm:grid-cols-15 md:grid-cols-18'
            )}
          >
            {heatSlice.map((cell, idx) => (
              <button
                key={cell.date}
                type="button"
                onClick={() =>
                  onDrillDown({
                    title: cell.label,
                    subtitle: `${cell.sessions.length} session(s) · ${formatDurationCompact(cell.minutes)}`,
                    sessions: cell.sessions,
                  })
                }
                title={`${cell.label}: ${formatDurationCompact(cell.minutes)}`}
                style={{ animationDelay: `${Math.min(idx * 6, 260)}ms` }}
                className={cn(
                  'arc-heat-cell aspect-square rounded-[5px] border transition-transform hover:scale-110 cursor-pointer',
                  cell.isToday && 'ring-1 ring-[var(--arc-accent)] ring-offset-1 ring-offset-[var(--arc-surface-elevated)]',
                  cell.level === 0 && 'bg-[var(--arc-bg)] border-[var(--arc-border)]/70',
                  cell.level === 1 && 'bg-[#ffd7be] dark:bg-[#ff6d1f]/25 border-transparent',
                  cell.level === 2 && 'bg-[#ffb280] dark:bg-[#ff6d1f]/48 border-transparent',
                  cell.level === 3 && 'bg-[#ff8d47] dark:bg-[#ff6d1f]/75 border-transparent',
                  cell.level === 4 && 'bg-[#ff6d1f] border-transparent'
                )}
              />
            ))}
          </div>

          <div className="flex items-center justify-end gap-1.5 text-[10px] text-[var(--arc-text-muted)]">
            <span>Less</span>
            <span className="h-2.5 w-2.5 rounded-[3px] border border-[var(--arc-border)] bg-[var(--arc-bg)]" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ffd7be] dark:bg-[#ff6d1f]/25" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ffb280] dark:bg-[#ff6d1f]/48" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ff8d47] dark:bg-[#ff6d1f]/75" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ff6d1f]" />
            <span>More</span>
          </div>
        </section>

        <section className="arc-bento-card lg:col-span-5 p-4 sm:p-5 space-y-3">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              Task Completion &amp; Overdue
            </h2>
            <p className="text-[11px] text-[var(--arc-text-muted)]">
              {focus.taskTrend.completedInRange} completed · {focus.taskTrend.overdueOpen} open overdue
            </p>
          </div>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={focus.taskTrend.daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: 'var(--arc-text-muted)' }}
                  interval={focus.bounds.days > 20 ? 5 : 0}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--arc-text-muted)' }} width={24} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--arc-surface-elevated)',
                    border: '1px solid var(--arc-border-strong)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: 'var(--arc-text)',
                  }}
                />
                <Bar dataKey="completed" name="Completed" fill="#52AD76" radius={[3, 3, 0, 0]} />
                <Bar dataKey="overdue" name="Overdue" fill="#E0A73B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
    </div>
  );
}
