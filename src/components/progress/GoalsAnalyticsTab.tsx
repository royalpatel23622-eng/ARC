'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, Calendar, CheckCircle2, Flag, Target, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, HatchedBar } from '@/components/ui/Primitives';
import type { GoalAnalyticsBundle } from '@/lib/domain/growth-analytics';

export function GoalsAnalyticsTab({
  goals,
  onOpenCreateGoal,
}: {
  goals: GoalAnalyticsBundle;
  onOpenCreateGoal: () => void;
}) {
  if (goals.activeGoals.length === 0) {
    return (
      <div className="arc-bento-card p-10 text-center space-y-3.5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]">
          <Flag className="h-7 w-7" />
        </div>
        <h2 className="font-editorial text-2xl font-medium">No active goals yet</h2>
        <p className="text-xs sm:text-sm text-[var(--arc-text-muted)] max-w-md mx-auto">
          Create your first goal with milestones or linked tasks to unlock velocity tracking, timelines, and deadline alerts.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={onOpenCreateGoal}
            className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-5 py-2.5 text-xs font-bold text-[#222222] shadow-[0_8px_20px_-8px_rgba(255,109,31,0.75)] cursor-pointer"
          >
            <Target className="h-4 w-4" /> Create goal
          </button>
          <Link
            href="/plan?tab=goals"
            className="arc-spring-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-5 py-2.5 text-xs font-semibold text-[var(--arc-text)]"
          >
            Open Plan &amp; Goals
          </Link>
        </div>
      </div>
    );
  }

  const chartData = goals.activeGoals.map((item) => ({
    name: item.goal.title.length > 16 ? `${item.goal.title.slice(0, 15)}…` : item.goal.title,
    progress: item.progress,
  }));

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Active Goals
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {goals.activeGoals.length}
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            {goals.completedGoalsCount} completed all-time
          </p>
        </div>
        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Avg Progress
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {goals.avgProgress}%
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Across active targets
          </p>
        </div>
        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Upcoming Milestones
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums">
            {goals.upcomingMilestonesCount}
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Scheduled ahead
          </p>
        </div>
        <div className="arc-bento-card p-4">
          <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Overdue Milestones
          </div>
          <div className="mt-1 font-editorial text-3xl font-semibold tabular-nums text-[var(--arc-warning)]">
            {goals.overdueMilestonesCount}
          </div>
          <p className="text-[11px] text-[var(--arc-text-muted)]">
            Needs review or reschedule
          </p>
        </div>
      </div>

      {/* Progress Distribution Bar Chart */}
      <section className="arc-bento-card p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-[0.11em] text-[var(--arc-text)]">
              Progress by Goal
            </h2>
            <p className="text-[11px] text-[var(--arc-text-muted)]">
              Exact calculation basis shown on each goal card below
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCreateGoal}
            className="text-xs font-semibold text-[var(--arc-accent-text)] hover:underline cursor-pointer"
          >
            + Create goal
          </button>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} width={34} />
              <Tooltip
                formatter={(val) => [`${val}%`, 'Completion']}
                contentStyle={{
                  backgroundColor: 'var(--arc-surface-elevated)',
                  border: '1px solid var(--arc-border-strong)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--arc-text)',
                }}
              />
              <Bar dataKey="progress" fill="#FF6D1F" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Detailed Goal Cards + Milestone Timelines */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {goals.activeGoals.map((item) => (
          <section key={item.goal.id} className="arc-bento-card p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold truncate">{item.goal.title}</h3>
                  <Badge tone="neutral">{item.goal.category}</Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--arc-text-muted)]">
                  {item.basisLabel}
                </p>
              </div>
              <span className="arc-mono text-lg font-bold text-[var(--arc-accent-text)] shrink-0">
                {item.progress}%
              </span>
            </div>

            <HatchedBar
              percent={item.progress}
              color={item.progress >= 70 ? 'green' : 'accent'}
              heightClass="h-2"
            />

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--arc-text-secondary)]">
              {item.goal.target_date && (
                <span className="inline-flex items-center gap-1 arc-mono">
                  <Calendar className="h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
                  Due {item.goal.target_date}
                </span>
              )}
              <span className="inline-flex items-center gap-1 arc-mono">
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--arc-success)]" />
                {item.completedTasksCount}/{item.linkedTasksCount} tasks
              </span>
              {item.velocityPerWeek !== null && (
                <span className="inline-flex items-center gap-1 arc-mono text-[var(--arc-accent-text)]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  ~{item.velocityPerWeek}% / wk
                </span>
              )}
            </div>

            {item.milestones.length > 0 && (
              <div className="space-y-1.5 border-t border-[var(--arc-border)]/70 pt-2.5">
                {item.overdueMilestones.length > 0 && (
                  <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--arc-warning)]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {item.overdueMilestones.length} overdue milestone(s)
                  </div>
                )}
                <ul className="space-y-1">
                  {item.milestones.slice(0, 4).map((m) => {
                    const isOverdue = !m.completed && item.overdueMilestones.some((o) => o.id === m.id);
                    return (
                      <li
                        key={m.id}
                        className="flex items-center justify-between gap-2 text-xs rounded-lg bg-[var(--arc-bg)]/60 px-2.5 py-1.5"
                      >
                        <span className={m.completed ? 'line-through text-[var(--arc-text-muted)] truncate' : 'truncate'}>
                          {m.title}
                        </span>
                        <span
                          className={`arc-mono text-[10px] shrink-0 ${
                            m.completed
                              ? 'text-[var(--arc-success)]'
                              : isOverdue
                                ? 'text-[var(--arc-warning)] font-semibold'
                                : 'text-[var(--arc-text-muted)]'
                          }`}
                        >
                          {m.completed ? 'Done' : m.due_date || 'Undated'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
