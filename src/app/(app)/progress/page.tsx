'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Calendar, Target, TrendingUp } from 'lucide-react';
import { WinkCharacter } from '@/components/brand/ArcCharacters';
import { FocusAnalyticsTab } from '@/components/progress/FocusAnalyticsTab';
import { GoalsAnalyticsTab } from '@/components/progress/GoalsAnalyticsTab';
import { HabitsAnalyticsTab } from '@/components/progress/HabitsAnalyticsTab';
import { OverviewTab } from '@/components/progress/OverviewTab';
import { ProductivityCommandTab } from '@/components/productivity/ProductivityCommandTab';
import {
  CreateGoalModal,
  SessionDrillDownModal,
  WriteReflectionModal,
  type SessionDrillDownPayload,
} from '@/components/progress/ProgressModals';
import { ReviewsAnalyticsTab } from '@/components/progress/ReviewsAnalyticsTab';
import { Button, Input, LoadingCards, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import {
  computeArcInsight,
  computeExecutionConsistencyIndex,
  computeFocusAnalytics,
  computeGoalAnalytics,
  computeHabitAnalytics,
  resolveDateRangeBounds,
  type DateRangePreset,
  type EnrichedGoalInput,
} from '@/lib/domain/growth-analytics';
import type {
  Habit,
  HabitLog,
  JournalEntry,
  Quote,
  StudySession,
  Subject,
  Task,
} from '@/lib/types';

type ProgressTab = 'overview' | 'focus' | 'activity' | 'habits' | 'goals' | 'reviews';

export default function ProgressCommandPage() {
  const { showToast } = useToast();

  const [tab, setTab] = useState<ProgressTab>('overview');
  const [rangePreset, setRangePreset] = useState<DateRangePreset>('7d');
  const [customOpen, setCustomOpen] = useState(false);
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const [loading, setLoading] = useState(true);
  const [todayStr, setTodayStr] = useState('');
  const [timeZone, setTimeZone] = useState('Asia/Kolkata');
  const [dailyStudyGoalMinutes, setDailyStudyGoalMinutes] = useState(180);

  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [goals, setGoals] = useState<EnrichedGoalInput[]>([]);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);

  const [createGoalOpen, setCreateGoalOpen] = useState(false);
  const [writeReviewOpen, setWriteReviewOpen] = useState(false);
  const [drillDown, setDrillDown] = useState<SessionDrillDownPayload | null>(null);

  const loadProgress = useCallback(async () => {
    try {
      const [personalRes, goalsRes, quotesRes, studyRes, tasksRes] = await Promise.all([
        fetch('/api/personal'),
        fetch('/api/goals'),
        fetch('/api/quotes'),
        fetch('/api/study'),
        fetch('/api/tasks'),
      ]);

      if (personalRes.ok) {
        const j = (await personalRes.json()) as {
          todayStr: string;
          habits: Habit[];
          habitLogs?: HabitLog[];
          journalEntries: JournalEntry[];
        };
        setTodayStr(j.todayStr);
        setHabits(j.habits || []);
        setHabitLogs(j.habitLogs || []);
        setJournalEntries(j.journalEntries || []);
      }
      if (goalsRes.ok) {
        const j = (await goalsRes.json()) as { goals: EnrichedGoalInput[] };
        setGoals(j.goals || []);
      }
      if (quotesRes.ok) {
        const j = (await quotesRes.json()) as { quotes: Quote[] };
        setQuotes(j.quotes || []);
      }
      if (studyRes.ok) {
        const j = (await studyRes.json()) as {
          todayStr?: string;
          profile?: { timezone?: string; daily_study_goal_minutes?: number };
          sessions?: StudySession[];
          subjects?: Subject[];
        };
        if (j.todayStr) setTodayStr((prev) => prev || j.todayStr!);
        if (j.profile?.timezone) setTimeZone(j.profile.timezone);
        if (j.profile?.daily_study_goal_minutes) {
          setDailyStudyGoalMinutes(j.profile.daily_study_goal_minutes);
        }
        setSessions(j.sessions || []);
        setSubjects(j.subjects || []);
      }
      if (tasksRes.ok) {
        const j = (await tasksRes.json()) as { tasks?: Task[] };
        setTasks(j.tasks || []);
      }
      setTodayStr((prev) => prev || new Date().toISOString().slice(0, 10));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadProgress(), 0);
    return () => window.clearTimeout(timer);
  }, [loadProgress]);

  // Avoid calling new Date() during Next.js 16 prerender; real date loads from API profile
  const safeTodayStr = todayStr || '2026-01-01';

  const bounds = useMemo(
    () => resolveDateRangeBounds(rangePreset, safeTodayStr, customStart, customEnd),
    [customEnd, customStart, rangePreset, safeTodayStr]
  );

  const focusAnalytics = useMemo(
    () =>
      computeFocusAnalytics({
        sessions,
        subjects,
        tasks,
        bounds,
        dailyGoalMinutes: dailyStudyGoalMinutes,
        todayStr: safeTodayStr,
        timeZone,
      }),
    [bounds, dailyStudyGoalMinutes, safeTodayStr, sessions, subjects, tasks, timeZone]
  );

  const habitAnalytics = useMemo(
    () =>
      computeHabitAnalytics({
        habits,
        habitLogs,
        bounds,
        todayStr: safeTodayStr,
      }),
    [bounds, habitLogs, habits, safeTodayStr]
  );

  const goalAnalytics = useMemo(
    () =>
      computeGoalAnalytics({
        goals,
        tasks,
        todayStr: safeTodayStr,
      }),
    [goals, safeTodayStr, tasks]
  );

  const consistencyIndex = useMemo(
    () =>
      computeExecutionConsistencyIndex({
        activeHabitsCount: habitAnalytics.totalActive,
        weeklyAdherenceAvg: habitAnalytics.weeklyAdherenceAvg,
        activeGoalsCount: goalAnalytics.activeGoals.length,
        avgGoalProgress: goalAnalytics.avgProgress,
      }),
    [goalAnalytics.activeGoals.length, goalAnalytics.avgProgress, habitAnalytics.totalActive, habitAnalytics.weeklyAdherenceAvg]
  );

  const arcInsight = useMemo(
    () =>
      computeArcInsight({
        focus: focusAnalytics,
        habits: habitAnalytics,
        goals: goalAnalytics,
        journalCount: journalEntries.length,
      }),
    [focusAnalytics, goalAnalytics, habitAnalytics, journalEntries.length]
  );

  const toggleHabitToday = async (habitId: string, name: string, wasCompleted: boolean) => {
    const res = await fetch('/api/personal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle_habit_log',
        habit_id: habitId,
        log_date: safeTodayStr,
      }),
    });
    if (res.ok) {
      showToast({
        title: wasCompleted ? 'Habit unchecked' : 'Routine logged',
        description: name,
        tone: wasCompleted ? 'neutral' : 'green',
        durationMs: 2000,
      });
    } else {
      showToast({ title: 'Could not update habit', tone: 'red' });
    }
    await loadProgress();
  };

  const checkInNextHabit = async () => {
    const next = habitAnalytics.activeHabits.find((h) => !h.summary.completedToday);
    if (!next) return;
    await toggleHabitToday(next.habit.id, next.habit.name, false);
  };

  if (loading) return <LoadingCards count={6} />;

  const favoriteQuote = quotes.find((q) => q.is_favorite) || quotes[0] || null;

  return (
    <div className="space-y-4 pb-8">
      {/* ==================== COMPACT PERFORMANCE LEDGER HEADER ==================== */}
      <header className="space-y-3 border-b border-[var(--arc-border)] pb-3">
        <div className="flex flex-col xl:flex-row xl:items-end xl:justify-between gap-3">
          <div className="min-w-0">
            <div className="arc-mono flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--arc-accent-text)]">
              <TrendingUp className="h-3.5 w-3.5" />
              Performance Ledger
            </div>
            <h1 className="font-editorial mt-0.5 text-3xl sm:text-[36px] font-medium tracking-tight leading-tight flex flex-wrap items-center gap-2">
              <span>Execution &amp; Growth</span>
              <WinkCharacter
                mood={consistencyIndex >= 70 ? 'happy' : consistencyIndex > 0 ? 'wink' : 'focus'}
                size={34}
              />
            </h1>
            <p className="text-xs text-[var(--arc-text-secondary)]">
              Habit consistency, long-range goals, weekly study output, and written reviews.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Date Range Display / Custom Toggle */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCustomOpen((v) => !v)}
                className="arc-spring-btn inline-flex h-9 items-center gap-2 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-3.5 text-xs font-medium text-[var(--arc-text)] hover:border-[var(--arc-accent)] cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
                <span>{bounds.label}</span>
              </button>
              {customOpen && (
                <div className="absolute right-0 mt-2 z-40 w-64 rounded-2xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] p-3.5 shadow-xl space-y-2.5">
                  <div className="arc-mono text-[10px] font-bold uppercase tracking-wider text-[var(--arc-text-muted)]">
                    Custom Date Range
                  </div>
                  <div className="space-y-1.5">
                    <Input
                      type="date"
                      value={customStart || bounds.from}
                      onChange={(e) => setCustomStart(e.target.value)}
                      className="min-h-[34px] text-xs"
                    />
                    <Input
                      type="date"
                      value={customEnd || bounds.to}
                      onChange={(e) => setCustomEnd(e.target.value)}
                      className="min-h-[34px] text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setCustomOpen(false)}>
                      Close
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setRangePreset('custom');
                        setCustomOpen(false);
                      }}
                    >
                      Apply
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* 7D / 30D / 90D Segmented Pills */}
            <div
              role="tablist"
              aria-label="Date range preset"
              className="inline-flex h-9 items-center rounded-full border border-[var(--arc-border)] p-0.5"
            >
              {(
                [
                  { id: '7d', label: '7D' },
                  { id: '30d', label: '30D' },
                  { id: '90d', label: '90D' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={rangePreset === p.id}
                  onClick={() => setRangePreset(p.id)}
                  className={cn(
                    'h-full rounded-full px-3 text-[11px] font-bold transition-colors cursor-pointer',
                    rangePreset === p.id
                      ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                      : 'text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <Link href="/personal">
              <Button size="sm">
                <BookOpen className="h-3.5 w-3.5" /> Journal &amp; Habits
              </Button>
            </Link>
            <Link href="/plan?tab=goals">
              <Button size="sm" variant="secondary">
                <Target className="h-3.5 w-3.5" /> Manage goals
              </Button>
            </Link>
          </div>
        </div>

        {/* Dedicated Analytics Tabs */}
        <nav aria-label="Analytics sections" className="flex flex-wrap items-center gap-1 pt-0.5">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'focus', label: 'Focus' },
              { id: 'activity', label: 'Activity & Privacy' },
              { id: 'habits', label: 'Habits' },
              { id: 'goals', label: 'Goals' },
              { id: 'reviews', label: 'Reviews' },
            ] as const
          ).map((item, idx) => (
            <React.Fragment key={item.id}>
              {idx > 0 && (
                <span aria-hidden="true" className="h-3.5 w-px bg-[var(--arc-border)] mx-0.5" />
              )}
              <button
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  'arc-spring-btn rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                  tab === item.id
                    ? 'border border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                    : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)]'
                )}
              >
                {item.label}
              </button>
            </React.Fragment>
          ))}
        </nav>
      </header>

      {/* Active Tab View */}
      <div key={`${tab}-${rangePreset}-${bounds.from}`} className="arc-progress-range-fade">
        {tab === 'overview' && (
          <OverviewTab
            focus={focusAnalytics}
            habits={habitAnalytics}
            goals={goalAnalytics}
            journalEntries={journalEntries}
            consistencyIndex={consistencyIndex}
            insight={arcInsight}
            favoriteQuote={favoriteQuote}
            onDrillDown={setDrillDown}
            onCheckInNextHabit={checkInNextHabit}
            onOpenCreateGoal={() => setCreateGoalOpen(true)}
            onOpenWriteReview={() => setWriteReviewOpen(true)}
            onSwitchTab={setTab}
          />
        )}

        {tab === 'focus' && (
          <FocusAnalyticsTab focus={focusAnalytics} onDrillDown={setDrillDown} />
        )}

        {tab === 'activity' && (
          <ProductivityCommandTab rangePreset={rangePreset} />
        )}

        {tab === 'habits' && (
          <HabitsAnalyticsTab habits={habitAnalytics} onToggleHabitToday={toggleHabitToday} />
        )}

        {tab === 'goals' && (
          <GoalsAnalyticsTab goals={goalAnalytics} onOpenCreateGoal={() => setCreateGoalOpen(true)} />
        )}

        {tab === 'reviews' && (
          <ReviewsAnalyticsTab
            journalEntries={journalEntries}
            focus={focusAnalytics}
            habits={habitAnalytics}
            goals={goalAnalytics}
            onOpenWriteReview={() => setWriteReviewOpen(true)}
          />
        )}
      </div>

      {/* Inline Modals */}
      <CreateGoalModal
        open={createGoalOpen}
        onClose={() => setCreateGoalOpen(false)}
        onCreated={async () => {
          showToast({ title: 'Goal created', tone: 'green', durationMs: 2000 });
          await loadProgress();
        }}
      />
      <WriteReflectionModal
        open={writeReviewOpen}
        todayStr={safeTodayStr}
        onClose={() => setWriteReviewOpen(false)}
        onCreated={async () => {
          showToast({ title: 'Reflection saved', tone: 'green', durationMs: 2000 });
          await loadProgress();
        }}
      />
      <SessionDrillDownModal
        payload={drillDown}
        subjects={subjects}
        timeZone={timeZone}
        onClose={() => setDrillDown(null)}
      />
    </div>
  );
}
