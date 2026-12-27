import { describe, expect, it } from 'vitest';
import {
  buildGroundedRecap,
  computeExecutionConsistencyIndex,
  computeFocusAnalytics,
  computeGoalAnalytics,
  computeHabitAnalytics,
  resolveDateRangeBounds,
} from '@/lib/domain/growth-analytics';
import type { Habit, HabitLog, JournalEntry, StudySession, Subject } from '@/lib/types';

const BASE_SUBJECTS: Subject[] = [
  {
    id: 'sub-phy',
    user_id: 'u1',
    exam_id: null,
    name: 'Physics',
    code: 'PHY',
    color: '#FF6D1F',
    target_hours: 10,
    sort_order: 0,
    created_at: '2026-12-01T00:00:00Z',
  },
];

function makeSession(overrides: Partial<StudySession>): StudySession {
  return {
    id: overrides.id || 's-1',
    user_id: 'u1',
    subject_id: overrides.subject_id ?? 'sub-phy',
    chapter_id: null,
    topic_id: null,
    task_id: null,
    mode: 'focus',
    planned_minutes: overrides.planned_minutes ?? 60,
    actual_minutes: overrides.actual_minutes ?? 60,
    started_at: overrides.started_at || '2026-12-26T09:00:00+05:30',
    ended_at: overrides.ended_at ?? null,
    status: overrides.status || 'completed',
    notes: '',
    created_at: overrides.created_at || '2026-12-26T09:00:00+05:30',
  };
}

describe('growth-analytics domain engine', () => {
  it('resolves 7d Mon-Sun bounds and swaps reversed custom dates', () => {
    const week = resolveDateRangeBounds('7d', '2026-12-27');
    expect(week.from).toBe('2026-12-21');
    expect(week.to).toBe('2026-12-27');
    expect(week.days).toBe(7);

    const custom = resolveDateRangeBounds('custom', '2026-12-27', '2026-12-20', '2026-12-10');
    expect(custom.from).toBe('2026-12-10');
    expect(custom.to).toBe('2026-12-20');
    expect(custom.days).toBe(11);
  });

  it('computes best day, subject distribution, peak time, and omits prev delta when empty', () => {
    const bounds = resolveDateRangeBounds('7d', '2026-12-27');
    const sessions: StudySession[] = [
      makeSession({ id: 's1', actual_minutes: 240, started_at: '2026-12-24T09:00:00+05:30' }),
      makeSession({ id: 's2', actual_minutes: 180, started_at: '2026-12-25T10:00:00+05:30' }),
      makeSession({ id: 's3', actual_minutes: 360, started_at: '2026-12-26T18:00:00+05:30' }),
      // Abandoned session must be ignored
      makeSession({ id: 's4', actual_minutes: 120, status: 'abandoned', started_at: '2026-12-27T09:00:00+05:30' }),
    ];

    const res = computeFocusAnalytics({
      sessions,
      subjects: BASE_SUBJECTS,
      tasks: [],
      bounds,
      dailyGoalMinutes: 240,
      todayStr: '2026-12-27',
      timeZone: 'Asia/Kolkata',
    });

    expect(res.totalMinutes).toBe(780);
    expect(res.activeDaysCount).toBe(3);
    expect(res.prevTotalMinutes).toBeNull();
    expect(res.deltaPercent).toBeNull();
    expect(res.bestDay?.date).toBe('2026-12-26');
    expect(res.bestDay?.isBestDay).toBe(true);
    expect(res.subjectBreakdown[0].subjectName).toBe('Physics');
    expect(res.subjectBreakdown[0].sharePercent).toBe(100);
    expect(res.peakTimeOfDay?.id).toBe('morning');
  });

  it('marks incomplete today as in_progress (never missed) and computes streaks', () => {
    const bounds = resolveDateRangeBounds('7d', '2026-12-27');
    const habit: Habit = {
      id: 'h1',
      user_id: 'u1',
      name: 'Morning Revision',
      description: '',
      frequency: 'daily',
      target_per_week: 7,
      category: 'Study',
      is_active: true,
      created_at: '2026-12-20T00:00:00Z',
    };
    const logs: HabitLog[] = [
      { id: 'l1', user_id: 'u1', habit_id: 'h1', log_date: '2026-12-24', completed: true, notes: '', created_at: '' },
      { id: 'l2', user_id: 'u1', habit_id: 'h1', log_date: '2026-12-25', completed: true, notes: '', created_at: '' },
      { id: 'l3', user_id: 'u1', habit_id: 'h1', log_date: '2026-12-26', completed: true, notes: '', created_at: '' },
    ];

    const res = computeHabitAnalytics({
      habits: [habit],
      habitLogs: logs,
      bounds,
      todayStr: '2026-12-27',
    });

    const enriched = res.activeHabits[0];
    expect(enriched.currentStreak).toBe(3);
    expect(enriched.longestStreak).toBe(3);
    const todayCell = enriched.heatmapDays.find((d) => d.date === '2026-12-27');
    expect(todayCell?.status).toBe('in_progress');
  });

  it('preserves consistency index formula and excludes private journal from recap by default', () => {
    expect(
      computeExecutionConsistencyIndex({
        activeHabitsCount: 1,
        weeklyAdherenceAvg: 50,
        activeGoalsCount: 0,
        avgGoalProgress: 0,
      })
    ).toBe(50);

    expect(
      computeExecutionConsistencyIndex({
        activeHabitsCount: 1,
        weeklyAdherenceAvg: 80,
        activeGoalsCount: 1,
        avgGoalProgress: 40,
      })
    ).toBe(60);

    const bounds = resolveDateRangeBounds('7d', '2026-12-27');
    const focus = computeFocusAnalytics({
      sessions: [],
      subjects: [],
      tasks: [],
      bounds,
      dailyGoalMinutes: 180,
      todayStr: '2026-12-27',
      timeZone: 'Asia/Kolkata',
    });
    const habits = computeHabitAnalytics({ habits: [], habitLogs: [], bounds, todayStr: '2026-12-27' });
    const goals = computeGoalAnalytics({ goals: [], tasks: [], todayStr: '2026-12-27' });
    const journal: JournalEntry[] = [
      {
        id: 'j1',
        user_id: 'u1',
        entry_type: 'daily',
        entry_date: '2026-12-26',
        title: 'Private thoughts',
        content: 'Secret reflection text',
        mood: '',
        energy: null,
        planned_summary: '',
        completed_summary: '',
        missed_summary: '',
        learned_summary: '',
        biggest_achievement: '',
        biggest_obstacle: '',
        next_week_priorities: [],
        skills_practiced: [],
        created_at: '',
        updated_at: '',
      },
    ];

    const recapExcluded = buildGroundedRecap({
      focus,
      habits,
      goals,
      journalEntries: journal,
      includePrivateJournal: false,
    });
    expect(recapExcluded.journalSnippets).toHaveLength(0);

    const recapIncluded = buildGroundedRecap({
      focus,
      habits,
      goals,
      journalEntries: journal,
      includePrivateJournal: true,
    });
    expect(recapIncluded.journalSnippets).toHaveLength(1);
    expect(recapIncluded.journalSnippets[0].snippet).toContain('Secret reflection text');
  });
});
