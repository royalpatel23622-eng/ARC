import {
  addDaysToDateOnly,
  calculateGoalProgress,
  calculateHabitSummary,
  daysBetweenDateOnly,
  formatLocalDate,
  getWeekBounds,
  parseDateOnly,
} from '@/lib/domain/calculations';
import type {
  Goal,
  Habit,
  HabitLog,
  JournalEntry,
  Milestone,
  StudySession,
  Subject,
  Task,
} from '@/lib/types';

export type DateRangePreset = '7d' | '30d' | '90d' | 'custom';

export interface DateRangeBounds {
  preset: DateRangePreset;
  from: string;
  to: string;
  days: number;
  prevFrom: string;
  prevTo: string;
  label: string;
}

export interface EnrichedGoalInput extends Goal {
  progress?: number;
  milestones?: Milestone[];
  linkedTasksCount?: number;
}

export function formatShortMonthDay(dateStr: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(parseDateOnly(dateStr));
  } catch {
    return dateStr.slice(5);
  }
}

export function formatShortWeekday(dateStr: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(parseDateOnly(dateStr));
  } catch {
    return dateStr.slice(8);
  }
}

export function formatDurationCompact(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe === 0) return '0h';
  if (safe < 60) return `${safe}m`;
  const h = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function resolveDateRangeBounds(
  preset: DateRangePreset,
  todayStr: string,
  customStart?: string,
  customEnd?: string
): DateRangeBounds {
  let from: string;
  let to: string;

  if (preset === '7d') {
    // Current Monday–Sunday week matches the reference ledger ("Mon 21 .. Sun 27")
    const week = getWeekBounds(todayStr);
    from = week.start;
    to = week.end;
  } else if (preset === '30d') {
    from = addDaysToDateOnly(todayStr, -29);
    to = todayStr;
  } else if (preset === '90d') {
    from = addDaysToDateOnly(todayStr, -89);
    to = todayStr;
  } else {
    const validStart = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : addDaysToDateOnly(todayStr, -6);
    const validEnd = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : todayStr;
    if (validStart <= validEnd) {
      from = validStart;
      to = validEnd;
    } else {
      from = validEnd;
      to = validStart;
    }
  }

  const days = Math.max(1, daysBetweenDateOnly(from, to) + 1);
  const prevTo = addDaysToDateOnly(from, -1);
  const prevFrom = addDaysToDateOnly(prevTo, -(days - 1));

  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const startLabel = formatShortMonthDay(from);
  const endLabel = sameMonth ? String(Number(to.slice(8, 10))) : formatShortMonthDay(to);
  const label = from === to ? startLabel : `${startLabel}–${endLabel}`;

  return { preset, from, to, days, prevFrom, prevTo, label };
}

function getSessionLocalDate(session: StudySession, timeZone: string): string {
  return formatLocalDate(new Date(session.started_at), timeZone);
}

function getSessionLocalHour(session: StudySession, timeZone: string): number {
  try {
    const str = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hour12: false,
    }).format(new Date(session.started_at));
    const n = Number(str);
    return Number.isFinite(n) ? n % 24 : new Date(session.started_at).getHours();
  } catch {
    return new Date(session.started_at).getHours();
  }
}

export interface FocusDayPoint {
  date: string;
  shortDay: string;
  dayNum: string;
  label: string;
  actualMinutes: number;
  plannedMinutes: number;
  sessionsCount: number;
  isToday: boolean;
  isFuture: boolean;
  isBestDay: boolean;
  sessions: StudySession[];
}

export interface SubjectFocusStat {
  subjectId: string;
  subjectName: string;
  color: string;
  minutes: number;
  sessionsCount: number;
  sharePercent: number;
  sessions: StudySession[];
}

export interface TimeOfDayBucket {
  id: 'morning' | 'afternoon' | 'evening' | 'night';
  label: string;
  rangeLabel: string;
  minutes: number;
  sessionsCount: number;
  sessions: StudySession[];
}

export interface FocusAnalytics {
  bounds: DateRangeBounds;
  totalMinutes: number;
  prevTotalMinutes: number | null;
  deltaPercent: number | null;
  completedSessionsCount: number;
  avgSessionMinutes: number;
  activeDaysCount: number;
  elapsedDaysCount: number;
  avgPerActiveDayMinutes: number;
  goalAchievementRate: number | null;
  bestDay: FocusDayPoint | null;
  dailySeries: FocusDayPoint[];
  weeklySeries: Array<{
    key: string;
    label: string;
    actualMinutes: number;
    plannedMinutes: number;
    sessionsCount: number;
    sessions: StudySession[];
  }>;
  monthlySeries: Array<{
    key: string;
    label: string;
    actualMinutes: number;
    plannedMinutes: number;
    sessionsCount: number;
    sessions: StudySession[];
  }>;
  subjectBreakdown: SubjectFocusStat[];
  timeOfDayBuckets: TimeOfDayBucket[];
  peakTimeOfDay: TimeOfDayBucket | null;
  heatmap90: Array<{
    date: string;
    label: string;
    minutes: number;
    level: 0 | 1 | 2 | 3 | 4;
    isToday: boolean;
    sessions: StudySession[];
  }>;
  taskTrend: {
    completedInRange: number;
    dueInRange: number;
    overdueOpen: number;
    daily: Array<{
      date: string;
      label: string;
      completed: number;
      overdue: number;
    }>;
  };
}

const FALLBACK_SUBJECT_COLORS = ['#FF6D1F', '#52AD76', '#E0A73B', '#7B9CE4', '#B084CC', '#ADA38D'];

export function computeFocusAnalytics(params: {
  sessions: StudySession[];
  subjects: Subject[];
  tasks: Task[];
  bounds: DateRangeBounds;
  dailyGoalMinutes: number;
  todayStr: string;
  timeZone: string;
}): FocusAnalytics {
  const { sessions, subjects, tasks, bounds, dailyGoalMinutes, todayStr, timeZone } = params;
  const safeGoal = Math.max(15, dailyGoalMinutes || 180);

  const completedSessions = sessions.filter((s) => s.status === 'completed');
  const byDate = new Map<string, StudySession[]>();

  for (const s of completedSessions) {
    const d = getSessionLocalDate(s, timeZone);
    const list = byDate.get(d);
    if (list) list.push(s);
    else byDate.set(d, [s]);
  }

  const rangeSessions: StudySession[] = [];
  const dailySeries: FocusDayPoint[] = [];

  for (let i = 0; i < bounds.days; i += 1) {
    const date = addDaysToDateOnly(bounds.from, i);
    const daySessions = byDate.get(date) || [];
    rangeSessions.push(...daySessions);
    const actualMinutes = daySessions.reduce(
      (sum, s) => sum + Math.max(0, Number(s.actual_minutes || 0)),
      0
    );
    dailySeries.push({
      date,
      shortDay: formatShortWeekday(date),
      dayNum: String(Number(date.slice(8, 10))),
      label: formatShortMonthDay(date),
      actualMinutes,
      plannedMinutes: safeGoal,
      sessionsCount: daySessions.length,
      isToday: date === todayStr,
      isFuture: date > todayStr,
      isBestDay: false,
      sessions: daySessions,
    });
  }

  let bestDay: FocusDayPoint | null = null;
  for (const pt of dailySeries) {
    if (pt.actualMinutes > 0 && (!bestDay || pt.actualMinutes > bestDay.actualMinutes)) {
      bestDay = pt;
    }
  }
  if (bestDay) {
    bestDay.isBestDay = true;
  }

  const totalMinutes = rangeSessions.reduce(
    (sum, s) => sum + Math.max(0, Number(s.actual_minutes || 0)),
    0
  );

  // Previous-period comparison ONLY when previous period has genuine recorded data
  let prevTotal = 0;
  let hasPrevData = false;
  for (const s of completedSessions) {
    const d = getSessionLocalDate(s, timeZone);
    if (d >= bounds.prevFrom && d <= bounds.prevTo) {
      hasPrevData = true;
      prevTotal += Math.max(0, Number(s.actual_minutes || 0));
    }
  }
  const prevTotalMinutes = hasPrevData ? prevTotal : null;
  const deltaPercent =
    prevTotalMinutes !== null && prevTotalMinutes > 0
      ? Math.round(((totalMinutes - prevTotalMinutes) / prevTotalMinutes) * 100)
      : null;

  const activeDaysCount = dailySeries.filter((d) => d.actualMinutes > 0).length;
  const elapsedDays = dailySeries.filter((d) => !d.isFuture);
  const completedPastDays = dailySeries.filter((d) => !d.isFuture && !d.isToday);
  const goalHitDays = completedPastDays.filter((d) => d.actualMinutes >= safeGoal).length;
  const todayHit = dailySeries.some((d) => d.isToday && d.actualMinutes >= safeGoal);
  const goalEvalDenom = completedPastDays.length + (todayHit ? 1 : 0);
  const goalAchievementRate =
    goalEvalDenom > 0 && completedSessions.length > 0
      ? Math.round(((goalHitDays + (todayHit ? 1 : 0)) / goalEvalDenom) * 100)
      : null;

  const avgSessionMinutes =
    rangeSessions.length > 0 ? Math.round(totalMinutes / rangeSessions.length) : 0;
  const avgPerActiveDayMinutes =
    activeDaysCount > 0 ? Math.round(totalMinutes / activeDaysCount) : 0;

  // Weekly grouping
  const weekMap = new Map<
    string,
    { key: string; label: string; actualMinutes: number; plannedMinutes: number; sessionsCount: number; sessions: StudySession[] }
  >();
  for (const pt of dailySeries) {
    const w = getWeekBounds(pt.date);
    const existing = weekMap.get(w.start) || {
      key: w.start,
      label: formatShortMonthDay(w.start),
      actualMinutes: 0,
      plannedMinutes: 0,
      sessionsCount: 0,
      sessions: [],
    };
    existing.actualMinutes += pt.actualMinutes;
    if (!pt.isFuture) existing.plannedMinutes += pt.plannedMinutes;
    existing.sessionsCount += pt.sessionsCount;
    existing.sessions.push(...pt.sessions);
    weekMap.set(w.start, existing);
  }

  // Monthly grouping
  const monthMap = new Map<
    string,
    { key: string; label: string; actualMinutes: number; plannedMinutes: number; sessionsCount: number; sessions: StudySession[] }
  >();
  for (const pt of dailySeries) {
    const key = pt.date.slice(0, 7);
    const existing = monthMap.get(key) || {
      key,
      label: (() => {
        try {
          return new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit' }).format(
            parseDateOnly(`${key}-01`)
          );
        } catch {
          return key;
        }
      })(),
      actualMinutes: 0,
      plannedMinutes: 0,
      sessionsCount: 0,
      sessions: [],
    };
    existing.actualMinutes += pt.actualMinutes;
    if (!pt.isFuture) existing.plannedMinutes += pt.plannedMinutes;
    existing.sessionsCount += pt.sessionsCount;
    existing.sessions.push(...pt.sessions);
    monthMap.set(key, existing);
  }

  // Subject distribution
  const subjectLookup = new Map(subjects.map((s) => [s.id, s]));
  const subjMap = new Map<string, SubjectFocusStat>();
  for (const s of rangeSessions) {
    const key = s.subject_id || '__general__';
    const meta = s.subject_id ? subjectLookup.get(s.subject_id) : undefined;
    const existing = subjMap.get(key) || {
      subjectId: key,
      subjectName: meta?.name || 'General',
      color: meta?.color || FALLBACK_SUBJECT_COLORS[subjMap.size % FALLBACK_SUBJECT_COLORS.length],
      minutes: 0,
      sessionsCount: 0,
      sharePercent: 0,
      sessions: [],
    };
    existing.minutes += Math.max(0, Number(s.actual_minutes || 0));
    existing.sessionsCount += 1;
    existing.sessions.push(s);
    subjMap.set(key, existing);
  }
  const subjectBreakdown = Array.from(subjMap.values())
    .sort((a, b) => b.minutes - a.minutes)
    .map((entry) => ({
      ...entry,
      sharePercent: totalMinutes > 0 ? Math.round((entry.minutes / totalMinutes) * 100) : 0,
    }));

  // Time-of-day productivity from real timestamps
  const todBuckets: TimeOfDayBucket[] = [
    { id: 'morning', label: 'Morning', rangeLabel: '5 AM–12 PM', minutes: 0, sessionsCount: 0, sessions: [] },
    { id: 'afternoon', label: 'Afternoon', rangeLabel: '12 PM–5 PM', minutes: 0, sessionsCount: 0, sessions: [] },
    { id: 'evening', label: 'Evening', rangeLabel: '5 PM–9 PM', minutes: 0, sessionsCount: 0, sessions: [] },
    { id: 'night', label: 'Night', rangeLabel: '9 PM–5 AM', minutes: 0, sessionsCount: 0, sessions: [] },
  ];
  for (const s of rangeSessions) {
    const h = getSessionLocalHour(s, timeZone);
    const idx = h >= 5 && h < 12 ? 0 : h >= 12 && h < 17 ? 1 : h >= 17 && h < 21 ? 2 : 3;
    todBuckets[idx].minutes += Math.max(0, Number(s.actual_minutes || 0));
    todBuckets[idx].sessionsCount += 1;
    todBuckets[idx].sessions.push(s);
  }
  const peakTimeOfDay =
    todBuckets.reduce<TimeOfDayBucket | null>(
      (best, b) => (b.minutes > 0 && (!best || b.minutes > best.minutes) ? b : best),
      null
    );

  // 90-day focus heatmap ending today
  const heatmapStart = addDaysToDateOnly(todayStr, -89);
  const rawHeatmap: Array<{ date: string; minutes: number; sessions: StudySession[] }> = [];
  let maxHeatMins = 0;
  for (let i = 0; i < 90; i += 1) {
    const date = addDaysToDateOnly(heatmapStart, i);
    const ds = byDate.get(date) || [];
    const mins = ds.reduce((sum, s) => sum + Math.max(0, Number(s.actual_minutes || 0)), 0);
    if (mins > maxHeatMins) maxHeatMins = mins;
    rawHeatmap.push({ date, minutes: mins, sessions: ds });
  }
  const heatScale = Math.max(60, maxHeatMins);
  const heatmap90 = rawHeatmap.map((h) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (h.minutes > 0) {
      const ratio = h.minutes / heatScale;
      level = ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
    }
    return {
      date: h.date,
      label: formatShortMonthDay(h.date),
      minutes: h.minutes,
      level,
      isToday: h.date === todayStr,
      sessions: h.sessions,
    };
  });

  // Task completion & overdue trend
  let completedInRange = 0;
  let dueInRange = 0;
  const overdueOpen = tasks.filter(
    (t) => t.status !== 'done' && Boolean(t.due_date && t.due_date < todayStr)
  ).length;
  const completedByDate = new Map<string, number>();
  const overdueByDate = new Map<string, number>();
  for (const t of tasks) {
    if (t.completed_at) {
      const cDate = formatLocalDate(new Date(t.completed_at), timeZone);
      if (cDate >= bounds.from && cDate <= bounds.to) {
        completedInRange += 1;
        completedByDate.set(cDate, (completedByDate.get(cDate) || 0) + 1);
      }
    }
    if (t.due_date && t.due_date >= bounds.from && t.due_date <= bounds.to) {
      dueInRange += 1;
      if (t.status !== 'done' && t.due_date < todayStr) {
        overdueByDate.set(t.due_date, (overdueByDate.get(t.due_date) || 0) + 1);
      }
    }
  }
  const taskDaily = dailySeries.map((pt) => ({
    date: pt.date,
    label: bounds.days <= 14 ? `${pt.shortDay} ${pt.dayNum}` : pt.label,
    completed: completedByDate.get(pt.date) || 0,
    overdue: overdueByDate.get(pt.date) || 0,
  }));

  return {
    bounds,
    totalMinutes,
    prevTotalMinutes,
    deltaPercent,
    completedSessionsCount: rangeSessions.length,
    avgSessionMinutes,
    activeDaysCount,
    elapsedDaysCount: elapsedDays.length,
    avgPerActiveDayMinutes,
    goalAchievementRate,
    bestDay,
    dailySeries,
    weeklySeries: Array.from(weekMap.values()),
    monthlySeries: Array.from(monthMap.values()),
    subjectBreakdown,
    timeOfDayBuckets: todBuckets,
    peakTimeOfDay,
    heatmap90,
    taskTrend: {
      completedInRange,
      dueInRange,
      overdueOpen,
      daily: taskDaily,
    },
  };
}

export type HabitCellStatus = 'completed' | 'missed' | 'unscheduled' | 'in_progress' | 'future';

export interface EnrichedHabitAnalytics {
  habit: Habit;
  summary: ReturnType<typeof calculateHabitSummary>;
  currentStreak: number;
  longestStreak: number;
  monthlyAdherencePercent: number;
  completedInRange: number;
  scheduledInRange: number;
  heatmapDays: Array<{
    date: string;
    label: string;
    status: HabitCellStatus;
  }>;
}

function isHabitScheduledOnDate(habit: Habit, dateStr: string): boolean {
  const day = parseDateOnly(dateStr).getDay(); // 0=Sun..6=Sat
  if (habit.frequency === 'weekdays') return day >= 1 && day <= 5;
  return true;
}

export interface HabitAnalyticsBundle {
  activeHabits: EnrichedHabitAnalytics[];
  completedToday: number;
  totalActive: number;
  thisWeekCompleted: number;
  thisWeekTarget: number;
  weeklyAdherenceAvg: number;
  monthlyAdherenceAvg: number;
}

export function computeHabitAnalytics(params: {
  habits: Habit[];
  habitLogs: HabitLog[];
  bounds: DateRangeBounds;
  todayStr: string;
}): HabitAnalyticsBundle {
  const { habits, habitLogs, bounds, todayStr } = params;
  const active = habits.filter((h) => h.is_active);
  const heatStart = addDaysToDateOnly(todayStr, -29);

  const enriched: EnrichedHabitAnalytics[] = active.map((habit) => {
    const summary = calculateHabitSummary(habit, habitLogs, todayStr);
    const doneDates = new Set(
      habitLogs
        .filter((l) => l.habit_id === habit.id && l.completed)
        .map((l) => l.log_date)
    );

    // Current streak (counting back from today if done today, else yesterday so today isn't treated as failed)
    let currentStreak = 0;
    let cursor = doneDates.has(todayStr) ? todayStr : addDaysToDateOnly(todayStr, -1);
    for (let i = 0; i < 365; i += 1) {
      if (!isHabitScheduledOnDate(habit, cursor)) {
        cursor = addDaysToDateOnly(cursor, -1);
        continue;
      }
      if (doneDates.has(cursor)) {
        currentStreak += 1;
        cursor = addDaysToDateOnly(cursor, -1);
      } else {
        break;
      }
    }

    // Longest streak across all logged dates
    const sortedDates = Array.from(doneDates).sort();
    let longestStreak = 0;
    let run = 0;
    let prevDate: string | null = null;
    for (const d of sortedDates) {
      if (!prevDate) {
        run = 1;
      } else {
        const diff = daysBetweenDateOnly(prevDate, d);
        if (diff === 1) {
          run += 1;
        } else if (diff > 1) {
          // Allow unscheduled weekend gap for weekday habits
          let bridged = true;
          if (habit.frequency === 'weekdays') {
            for (let step = 1; step < diff; step += 1) {
              if (isHabitScheduledOnDate(habit, addDaysToDateOnly(prevDate, step))) {
                bridged = false;
                break;
              }
            }
          } else {
            bridged = false;
          }
          run = bridged ? run + 1 : 1;
        }
      }
      if (run > longestStreak) longestStreak = run;
      prevDate = d;
    }

    // Monthly (30d) adherence
    const monthlyTarget =
      habit.frequency === 'weekly'
        ? Math.max(1, Math.round((habit.target_per_week || 1) * (30 / 7)))
        : habit.frequency === 'weekdays'
          ? 22
          : 30;
    const monthlyAdherencePercent = Math.min(
      100,
      Math.round((summary.last30DaysCount / monthlyTarget) * 100)
    );

    // Range completed & scheduled
    let completedInRange = 0;
    let scheduledInRange = 0;
    for (let i = 0; i < bounds.days; i += 1) {
      const d = addDaysToDateOnly(bounds.from, i);
      if (doneDates.has(d)) completedInRange += 1;
      if (d <= todayStr && isHabitScheduledOnDate(habit, d)) {
        scheduledInRange += 1;
      }
    }

    // 30-day heatmap distinguishing completed / missed / unscheduled / in_progress (today)
    const createdDate = habit.created_at ? habit.created_at.slice(0, 10) : heatStart;
    const heatmapDays: EnrichedHabitAnalytics['heatmapDays'] = [];
    for (let i = 0; i < 30; i += 1) {
      const date = addDaysToDateOnly(heatStart, i);
      let status: HabitCellStatus;
      if (date > todayStr) {
        status = 'future';
      } else if (doneDates.has(date)) {
        status = 'completed';
      } else if (date === todayStr) {
        status = isHabitScheduledOnDate(habit, date) ? 'in_progress' : 'unscheduled';
      } else if (!isHabitScheduledOnDate(habit, date) || date < createdDate) {
        status = 'unscheduled';
      } else {
        status = 'missed';
      }
      heatmapDays.push({
        date,
        label: formatShortMonthDay(date),
        status,
      });
    }

    return {
      habit,
      summary,
      currentStreak,
      longestStreak,
      monthlyAdherencePercent,
      completedInRange,
      scheduledInRange,
      heatmapDays,
    };
  });

  const completedToday = enriched.filter((e) => e.summary.completedToday).length;
  const thisWeekCompleted = enriched.reduce((s, e) => s + e.summary.thisWeekCount, 0);
  const thisWeekTarget = enriched.reduce((s, e) => s + e.summary.weeklyTarget, 0);
  const weeklyAdherenceAvg =
    enriched.length > 0
      ? Math.round(
          enriched.reduce((s, e) => s + e.summary.weeklyAdherencePercent, 0) / enriched.length
        )
      : 0;
  const monthlyAdherenceAvg =
    enriched.length > 0
      ? Math.round(
          enriched.reduce((s, e) => s + e.monthlyAdherencePercent, 0) / enriched.length
        )
      : 0;

  return {
    activeHabits: enriched,
    completedToday,
    totalActive: enriched.length,
    thisWeekCompleted,
    thisWeekTarget,
    weeklyAdherenceAvg,
    monthlyAdherenceAvg,
  };
}

export interface GoalAnalyticsItem {
  goal: Goal;
  progress: number;
  basisLabel: string;
  milestones: Milestone[];
  completedMilestones: number;
  upcomingMilestones: Milestone[];
  overdueMilestones: Milestone[];
  linkedTasksCount: number;
  completedTasksCount: number;
  velocityPerWeek: number | null;
}

export interface GoalAnalyticsBundle {
  activeGoals: GoalAnalyticsItem[];
  completedGoalsCount: number;
  avgProgress: number;
  upcomingMilestonesCount: number;
  overdueMilestonesCount: number;
}

export function computeGoalAnalytics(params: {
  goals: EnrichedGoalInput[];
  tasks: Task[];
  todayStr: string;
}): GoalAnalyticsBundle {
  const { goals, tasks, todayStr } = params;
  const completedGoalsCount = goals.filter((g) => g.status === 'completed').length;

  const activeGoals: GoalAnalyticsItem[] = goals
    .filter((g) => g.status === 'active')
    .map((g) => {
      const milestones = g.milestones || [];
      const linkedTasks = tasks.filter((t) => t.goal_id === g.id);
      const progress =
        typeof g.progress === 'number'
          ? g.progress
          : calculateGoalProgress(g.id, g.progress_override, milestones, tasks);

      const completedMilestones = milestones.filter((m) => m.completed).length;
      const upcomingMilestones = milestones
        .filter((m) => !m.completed && Boolean(m.due_date && m.due_date >= todayStr))
        .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
      const overdueMilestones = milestones
        .filter((m) => !m.completed && Boolean(m.due_date && m.due_date < todayStr))
        .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
      const completedTasksCount = linkedTasks.filter((t) => t.status === 'done').length;

      let basisLabel: string;
      if (g.progress_override !== null && Number.isFinite(g.progress_override)) {
        basisLabel = 'Manual override';
      } else if (milestones.length === 0 && linkedTasks.length === 0) {
        basisLabel = 'No linked milestones or tasks yet';
      } else {
        const parts: string[] = [];
        if (milestones.length > 0) parts.push(`${completedMilestones}/${milestones.length} milestones`);
        if (linkedTasks.length > 0) parts.push(`${completedTasksCount}/${linkedTasks.length} tasks`);
        basisLabel = `From ${parts.join(' & ')}`;
      }

      // Compute velocity only when goal has real elapsed history & progress > 0
      const createdDate = g.created_at ? g.created_at.slice(0, 10) : todayStr;
      const elapsedDays = Math.max(0, daysBetweenDateOnly(createdDate, todayStr));
      const velocityPerWeek =
        elapsedDays >= 7 && progress > 0
          ? Math.round((progress / (elapsedDays / 7)) * 10) / 10
          : null;

      return {
        goal: g,
        progress,
        basisLabel,
        milestones,
        completedMilestones,
        upcomingMilestones,
        overdueMilestones,
        linkedTasksCount: linkedTasks.length || g.linkedTasksCount || 0,
        completedTasksCount,
        velocityPerWeek,
      };
    });

  const avgProgress =
    activeGoals.length > 0
      ? Math.round(activeGoals.reduce((s, a) => s + a.progress, 0) / activeGoals.length)
      : 0;

  return {
    activeGoals,
    completedGoalsCount,
    avgProgress,
    upcomingMilestonesCount: activeGoals.reduce((s, a) => s + a.upcomingMilestones.length, 0),
    overdueMilestonesCount: activeGoals.reduce((s, a) => s + a.overdueMilestones.length, 0),
  };
}

/**
 * Preserves the exact original Execution & Growth Consistency Index formula:
 * equal-weight average of active habit weekly adherence and active goal progress.
 */
export function computeExecutionConsistencyIndex(params: {
  activeHabitsCount: number;
  weeklyAdherenceAvg: number;
  activeGoalsCount: number;
  avgGoalProgress: number;
}): number {
  const { activeHabitsCount, weeklyAdherenceAvg, activeGoalsCount, avgGoalProgress } = params;
  const hWeight = activeHabitsCount > 0 ? 1 : 0;
  const gWeight = activeGoalsCount > 0 ? 1 : 0;
  if (hWeight + gWeight === 0) return 0;
  return Math.round((weeklyAdherenceAvg * hWeight + avgGoalProgress * gWeight) / (hWeight + gWeight));
}

export interface ArcInsightResult {
  headline: string;
  mood: 'idle' | 'wink' | 'excited' | 'focused' | 'curious' | 'success';
  nextActionLabel: string;
  actionType: 'checkin_habit' | 'start_focus' | 'create_goal' | 'write_review';
  href: string;
}

export function computeArcInsight(params: {
  focus: FocusAnalytics;
  habits: HabitAnalyticsBundle;
  goals: GoalAnalyticsBundle;
  journalCount: number;
}): ArcInsightResult {
  const { focus, habits, goals, journalCount } = params;

  const hasUncheckedHabit = habits.totalActive > 0 && habits.completedToday < habits.totalActive;

  if (focus.bestDay && focus.bestDay.actualMinutes > 0) {
    const dayName = (() => {
      try {
        return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(
          parseDateOnly(focus.bestDay.date)
        );
      } catch {
        return focus.bestDay.shortDay;
      }
    })();
    const dur = formatDurationCompact(focus.bestDay.actualMinutes);
    return {
      headline: `${dur} on ${dayName} — your strongest day ${focus.bounds.preset === '7d' ? 'this week' : 'in this range'}.`,
      mood: focus.bestDay.actualMinutes >= 180 ? 'success' : 'wink',
      nextActionLabel: hasUncheckedHabit
        ? "Complete today's routine"
        : goals.activeGoals.length === 0
          ? 'Create your first goal'
          : 'Start another focus session',
      actionType: hasUncheckedHabit
        ? 'checkin_habit'
        : goals.activeGoals.length === 0
          ? 'create_goal'
          : 'start_focus',
      href: hasUncheckedHabit ? '/personal' : goals.activeGoals.length === 0 ? '/plan?tab=goals' : '/study',
    };
  }

  if (hasUncheckedHabit) {
    return {
      headline: `${habits.completedToday}/${habits.totalActive} routines logged today — lock one in now.`,
      mood: 'focused',
      nextActionLabel: "Complete today's routine",
      actionType: 'checkin_habit',
      href: '/personal',
    };
  }

  if (goals.activeGoals.length === 0) {
    return {
      headline: 'No focus logs in this range yet. Start small with a clear target.',
      mood: 'curious',
      nextActionLabel: 'Create a goal',
      actionType: 'create_goal',
      href: '/plan?tab=goals',
    };
  }

  if (journalCount === 0) {
    return {
      headline: `${goals.activeGoals.length} active goal${goals.activeGoals.length === 1 ? '' : 's'} tracked — add a quick check-in review.`,
      mood: 'idle',
      nextActionLabel: 'Write reflection',
      actionType: 'write_review',
      href: '/personal',
    };
  }

  return {
    headline: 'Fresh slate ready. One focused block sets the tone for today.',
    mood: 'idle',
    nextActionLabel: 'Open Focus Dock',
    actionType: 'start_focus',
    href: '/study',
  };
}

export function buildGroundedRecap(params: {
  focus: FocusAnalytics;
  habits: HabitAnalyticsBundle;
  goals: GoalAnalyticsBundle;
  journalEntries: JournalEntry[];
  includePrivateJournal: boolean;
}) {
  const { focus, habits, goals, journalEntries, includePrivateJournal } = params;
  const achievements: string[] = [];
  const missedTargets: string[] = [];
  const nextSteps: string[] = [];

  if (focus.totalMinutes > 0) {
    achievements.push(
      `Logged ${formatDurationCompact(focus.totalMinutes)} across ${focus.completedSessionsCount} completed session${focus.completedSessionsCount === 1 ? '' : 's'}.`
    );
  }
  if (focus.bestDay) {
    achievements.push(`Peak output on ${focus.bestDay.label}: ${formatDurationCompact(focus.bestDay.actualMinutes)}.`);
  }
  if (focus.taskTrend.completedInRange > 0) {
    achievements.push(`Completed ${focus.taskTrend.completedInRange} task${focus.taskTrend.completedInRange === 1 ? '' : 's'} in this period.`);
  }
  const topHabit = [...habits.activeHabits].sort((a, b) => b.currentStreak - a.currentStreak)[0];
  if (topHabit && topHabit.currentStreak > 0) {
    achievements.push(`${topHabit.habit.name}: ${topHabit.currentStreak}-day active streak.`);
  }

  if (focus.totalMinutes === 0) {
    missedTargets.push('No completed focus sessions recorded in this range.');
  }
  const lowHabits = habits.activeHabits.filter((h) => h.summary.weeklyAdherencePercent < 60);
  if (lowHabits.length > 0) {
    missedTargets.push(
      `${lowHabits.length} routine${lowHabits.length === 1 ? '' : 's'} currently under 60% weekly adherence.`
    );
  }
  if (goals.overdueMilestonesCount > 0) {
    missedTargets.push(
      `${goals.overdueMilestonesCount} goal milestone${goals.overdueMilestonesCount === 1 ? '' : 's'} overdue.`
    );
  }
  if (focus.taskTrend.overdueOpen > 0) {
    missedTargets.push(
      `${focus.taskTrend.overdueOpen} open task${focus.taskTrend.overdueOpen === 1 ? '' : 's'} past due.`
    );
  }

  if (habits.completedToday < habits.totalActive) {
    nextSteps.push(`Finish ${habits.totalActive - habits.completedToday} remaining routine check-in${habits.totalActive - habits.completedToday === 1 ? '' : 's'} today.`);
  }
  if (goals.activeGoals.length === 0) {
    nextSteps.push('Create one active goal with dated milestones to unlock velocity tracking.');
  } else if (goals.overdueMilestonesCount > 0) {
    nextSteps.push('Reschedule or close overdue milestones in Goals.');
  }
  if (focus.activeDaysCount < Math.min(5, focus.elapsedDaysCount)) {
    nextSteps.push('Schedule at least one short focus block tomorrow to raise consistency.');
  }

  const journalSnippets = includePrivateJournal
    ? journalEntries
        .filter((j) => j.entry_date >= focus.bounds.from && j.entry_date <= focus.bounds.to && Boolean(j.content.trim()))
        .slice(0, 3)
        .map((j) => ({
          id: j.id,
          date: j.entry_date,
          title: j.title || `${j.entry_type.replace(/_/g, ' ')} note`,
          snippet: j.content.trim().slice(0, 140),
        }))
    : [];

  return { achievements, missedTargets, nextSteps, journalSnippets };
}
