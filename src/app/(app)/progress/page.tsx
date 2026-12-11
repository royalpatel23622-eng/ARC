'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Flame,
  Quote as QuoteIcon,
  TrendingUp,
} from 'lucide-react';
import { WinkCharacter } from '@/components/brand/ArcCharacters';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AnimatedNumber,
  ReadinessGauge,
  StaggerItem,
} from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  CornerActionLink,
  EmptyState,
  HatchedBar,
  LoadingCards,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { Goal, Habit, JournalEntry, Quote } from '@/lib/types';

type EnrichedHabit = Habit & {
  summary: {
    completedToday: boolean;
    thisWeekCount: number;
    weeklyTarget: number;
    last30DaysCount: number;
    weeklyAdherencePercent: number;
  };
};

type EnrichedGoal = Goal & {
  progress: number;
  linkedTasksCount: number;
};

interface StudySeriesPoint {
  date: string;
  label: string;
  actualMinutes: number;
  targetMinutes: number;
}

export default function ProgressCommandPage() {
  const { showToast } = useToast();
  const [todayStr, setTodayStr] = useState('');
  const [habits, setHabits] = useState<EnrichedHabit[]>([]);
  const [goals, setGoals] = useState<EnrichedGoal[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [studySeries, setStudySeries] = useState<StudySeriesPoint[]>([]);
  const [weekStudyMinutes, setWeekStudyMinutes] = useState(0);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [expandedJournalIds, setExpandedJournalIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  const loadProgress = useCallback(async () => {
    try {
      const [personalRes, goalsRes, quotesRes, studyRes] = await Promise.all([
        fetch('/api/personal'),
        fetch('/api/goals'),
        fetch('/api/quotes'),
        fetch('/api/study'),
      ]);
      if (personalRes.ok) {
        const j = (await personalRes.json()) as {
          todayStr: string;
          habits: EnrichedHabit[];
          journalEntries: JournalEntry[];
        };
        setTodayStr(j.todayStr);
        setHabits(j.habits || []);
        setJournalEntries(j.journalEntries || []);
      }
      if (goalsRes.ok) {
        const j = (await goalsRes.json()) as { goals: EnrichedGoal[] };
        setGoals(j.goals || []);
      }
      if (quotesRes.ok) {
        const j = (await quotesRes.json()) as { quotes: Quote[] };
        setQuotes(j.quotes || []);
      }
      if (studyRes.ok) {
        const j = (await studyRes.json()) as {
          analytics?: {
            weekStudyMinutes?: number;
            dailyStudySeries?: StudySeriesPoint[];
          };
        };
        setWeekStudyMinutes(j.analytics?.weekStudyMinutes || 0);
        setStudySeries(j.analytics?.dailyStudySeries || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadProgress(), 0);
    return () => window.clearTimeout(timer);
  }, [loadProgress]);

  const toggleHabitToday = async (habit: EnrichedHabit) => {
    const res = await fetch('/api/personal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle_habit_log',
        habit_id: habit.id,
        log_date: todayStr || new Date().toISOString().slice(0, 10),
      }),
    });
    if (res.ok) {
      showToast({
        title: habit.summary.completedToday ? 'Habit unchecked' : 'Routine logged',
        description: habit.name,
        tone: habit.summary.completedToday ? 'neutral' : 'green',
        durationMs: 2000,
      });
    }
    await loadProgress();
  };

  if (loading) return <LoadingCards count={6} />;

  const activeHabits = habits.filter((h) => h.is_active);
  const completedHabitsToday = activeHabits.filter((h) => h.summary.completedToday).length;
  const avgConsistency =
    activeHabits.length > 0
      ? Math.round(
          activeHabits.reduce((s, h) => s + h.summary.weeklyAdherencePercent, 0) /
            activeHabits.length
        )
      : 0;
  const activeGoals = goals.filter((g) => g.status === 'active');
  const avgGoalProgress =
    activeGoals.length > 0
      ? Math.round(activeGoals.reduce((s, g) => s + g.progress, 0) / activeGoals.length)
      : 0;

  const executionIndex =
    activeHabits.length > 0 || activeGoals.length > 0
      ? Math.round(
          (avgConsistency * (activeHabits.length > 0 ? 1 : 0) +
            avgGoalProgress * (activeGoals.length > 0 ? 1 : 0)) /
            ((activeHabits.length > 0 ? 1 : 0) + (activeGoals.length > 0 ? 1 : 0))
        )
      : 0;

  const hasStudyPoints = studySeries.some((d) => d.actualMinutes > 0);
  const goalChartData = activeGoals.slice(0, 6).map((g) => ({
    name: g.title.length > 14 ? `${g.title.slice(0, 13)}…` : g.title,
    progress: g.progress,
  }));
  const favoriteQuote = quotes.find((q) => q.is_favorite) || quotes[0] || null;

  return (
    <div className="space-y-5">
      {/* Performance Ledger Masthead */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
        <div>
          <div className="arc-mono flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
            <TrendingUp className="h-3.5 w-3.5" />
            Performance Ledger
          </div>
          <h1 className="font-editorial mt-1 text-3xl sm:text-4xl font-medium tracking-tight flex flex-wrap items-center gap-2.5">
            <span>Execution &amp; Growth</span>
            <WinkCharacter
              mood={executionIndex >= 70 ? 'happy' : executionIndex > 0 ? 'wink' : 'focus'}
              size={38}
            />
          </h1>
          <p className="text-xs sm:text-sm text-[var(--arc-text-secondary)]">
            Habit consistency, long-range goals, weekly study output, and written reviews.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/personal">
            <Button size="sm">Open Journal &amp; Habits</Button>
          </Link>
          <Link href="/plan?tab=goals">
            <Button size="sm" variant="secondary">
              Manage Goals
            </Button>
          </Link>
        </div>
      </div>

      {/* Editorial KPI Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StaggerItem index={0}>
          <Card interactive className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[11px] uppercase tracking-wider text-[var(--arc-text-muted)]">
                Consistency Index
              </span>
              <CornerActionLink href="/personal" label="Open habits and reviews" />
            </div>
            <div className="my-2 flex items-center justify-between gap-4">
              <div>
                <div className="font-editorial text-4xl font-medium">
                  <AnimatedNumber value={executionIndex} />
                  <span className="text-sm font-sans text-[var(--arc-text-muted)]"> / 100</span>
                </div>
                <p className="mt-1 text-xs text-[var(--arc-text-secondary)]">
                  Combined habit &amp; goal velocity
                </p>
              </div>
              <ReadinessGauge
                value={executionIndex}
                label={executionIndex === 0 ? 'No logs yet' : '30d pace'}
                tone={
                  executionIndex >= 70 ? 'green' : executionIndex >= 40 ? 'amber' : 'accent'
                }
              />
            </div>
          </Card>
        </StaggerItem>

        <StaggerItem index={1}>
          <Card accent className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[11px] font-semibold uppercase tracking-wider text-[#222222]/85">
                Routines Today
              </span>
              <CornerActionLink href="/personal" label="Log habits" onAccent />
            </div>
            <div className="mt-3 font-editorial text-4xl font-semibold text-[#222222]">
              <AnimatedNumber value={completedHabitsToday} />
              <span className="text-lg font-sans font-medium text-[#222222]/75">
                {' '}
                / {activeHabits.length}
              </span>
            </div>
            <div className="mt-3 border-t border-[#222222]/20 pt-2.5 flex items-center justify-between text-xs font-medium text-[#222222]/85">
              <span>Weekly adherence: {avgConsistency}%</span>
              <span className="arc-mono">{(weekStudyMinutes / 60).toFixed(1)}h study</span>
            </div>
          </Card>
        </StaggerItem>

        <StaggerItem index={2}>
          <Card interactive className="flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="arc-mono text-[11px] uppercase tracking-wider text-[var(--arc-text-muted)]">
                Active Goals
              </span>
              <CornerActionLink href="/plan?tab=goals" label="Open goals" />
            </div>
            <div className="mt-2 font-editorial text-4xl font-medium">
              <AnimatedNumber value={activeGoals.length} />
            </div>
            <div className="mt-3 space-y-1.5">
              <div className="flex justify-between text-xs text-[var(--arc-text-secondary)]">
                <span>Average Goal Completion</span>
                <span className="arc-mono font-semibold">{avgGoalProgress}%</span>
              </div>
              <HatchedBar
                percent={avgGoalProgress}
                color={avgGoalProgress >= 65 ? 'green' : 'amber'}
                heightClass="h-2.5"
              />
            </div>
          </Card>
        </StaggerItem>
      </div>

      {/* Data-Driven Visualizations Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-lg font-medium">7-Day Focus Output</h2>
              <p className="text-xs text-[var(--arc-text-muted)]">
                Completed study minutes logged per day vs. daily goal
              </p>
            </div>
            <Badge tone={hasStudyPoints ? 'accent' : 'neutral'}>
              {(weekStudyMinutes / 60).toFixed(1)}h total
            </Badge>
          </div>

          {!hasStudyPoints ? (
            <EmptyState
              icon={<WinkCharacter mood="focus" size={38} />}
              title="No focus sessions completed this week"
              description="Complete a focus timer session in Study to populate your real 7-day curve."
              action={
                <Link href="/study">
                  <Button size="sm" variant="secondary">
                    Open Focus Lab
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={studySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }}
                  />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--arc-surface)',
                      border: '1px solid var(--arc-border-strong)',
                      borderRadius: '4px',
                      color: 'var(--arc-text)',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="actualMinutes"
                    name="Actual Mins"
                    stroke="#FF6D1F"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#FF6D1F' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-lg font-medium">Goal Progress Distribution</h2>
              <p className="text-xs text-[var(--arc-text-muted)]">
                Calculated from linked milestones and tasks
              </p>
            </div>
            <CornerActionLink href="/plan?tab=goals" label="Manage goals" />
          </div>

          {goalChartData.length === 0 ? (
            <EmptyState
              icon={<WinkCharacter mood="chill" size={38} />}
              title="No active goals charted"
              description="Define goals with milestones in Plan to visualize milestone velocity."
            />
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={goalChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }}
                  />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--arc-surface)',
                      border: '1px solid var(--arc-border-strong)',
                      borderRadius: '4px',
                      color: 'var(--arc-text)',
                    }}
                  />
                  <Bar
                    dataKey="progress"
                    name="Completion %"
                    fill="#52AD76"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Main Content Split: Daily Habit Check-ins & Expandable Journal Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-[var(--arc-accent-text)]" />
              <h2 className="font-editorial text-lg font-medium">Daily Routine Check-in</h2>
            </div>
            <CornerActionLink href="/personal" label="Open routine manager" />
          </div>
          {activeHabits.length === 0 ? (
            <EmptyState
              icon={<WinkCharacter mood="happy" size={38} />}
              title="No active habits tracked"
              description="Create daily or weekly routines in Personal Dev with informative adherence."
            />
          ) : (
            <div className="space-y-2.5">
              {activeHabits.map((h) => (
                <div
                  key={h.id}
                  className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => void toggleHabitToday(h)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <CheckCircle2
                        className={`h-5 w-5 shrink-0 transition-colors ${
                          h.summary.completedToday
                            ? 'text-[var(--arc-success)]'
                            : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-accent-text)]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{h.name}</div>
                        <div className="arc-mono text-[11px] text-[var(--arc-text-muted)]">
                          {h.summary.thisWeekCount}/{h.summary.weeklyTarget} this week ·{' '}
                          {h.summary.last30DaysCount} in 30d
                        </div>
                      </div>
                    </button>
                    <Badge
                      withStatusIcon={h.summary.completedToday}
                      tone={h.summary.completedToday ? 'green' : 'neutral'}
                    >
                      {h.summary.weeklyAdherencePercent}%
                    </Badge>
                  </div>
                  <div className="mt-2.5">
                    <HatchedBar
                      percent={h.summary.weeklyAdherencePercent}
                      color={h.summary.completedToday ? 'green' : 'accent'}
                      heightClass="h-1.5"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Vertical Performance & Reflection Timeline */}
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-editorial text-lg font-medium">Review &amp; Reflection Timeline</h2>
            <CornerActionLink href="/personal" label="Write reflection" />
          </div>
          {journalEntries.length === 0 ? (
            <EmptyState
              icon={<Compass className="h-5 w-5" />}
              title="No reflections recorded"
              description="Log daily check-ins, weekly wins, and monthly retrospectives."
            />
          ) : (
            <ol className="relative ml-2 border-l border-[var(--arc-border-strong)] pl-5 space-y-3">
              {journalEntries.slice(0, 6).map((j) => {
                const isOpen = Boolean(expandedJournalIds[j.id]);
                return (
                  <li key={j.id} className="relative">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[25px] top-2 h-2.5 w-2.5 rounded-full border-2 border-[var(--arc-accent)] bg-[var(--arc-surface)]"
                    />
                    <div className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">
                            {j.title || `${j.entry_type.replace(/_/g, ' ')} reflection`}
                          </div>
                          <div className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                            {j.entry_date} · {j.entry_type.replace(/_/g, ' ')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedJournalIds((prev) => ({ ...prev, [j.id]: !isOpen }))
                          }
                          aria-label="Toggle reflection text"
                          className="flex h-7 w-7 items-center justify-center rounded border border-[var(--arc-border)] bg-[var(--arc-surface)] cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      {j.content && (
                        <p
                          className={`mt-1.5 text-xs text-[var(--arc-text-secondary)] whitespace-pre-wrap ${
                            isOpen ? '' : 'line-clamp-2'
                          }`}
                        >
                          {j.content}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>

      {favoriteQuote && (
        <Card className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
        </Card>
      )}
    </div>
  );
}
