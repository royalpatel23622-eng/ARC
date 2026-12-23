import type {
  Chapter,
  FinanceBudget,
  Habit,
  HabitLog,
  Milestone,
  Mistake,
  MistakeReason,
  MockTest,
  MockTestResult,
  Project,
  Revision,
  StudySession,
  Subject,
  Task,
  TaskRecurrence,
  Topic,
  Transaction,
} from '@/lib/types';

// ============================================================================
// DATE & TIMEZONE HELPERS (Date-only values handled safely without UTC shift)
// ============================================================================

export function formatLocalDate(date: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // Fallback to local runtime date below
    }
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayDateStr(timeZone = 'Asia/Kolkata'): string {
  return formatLocalDate(new Date(), timeZone);
}

export function parseDateOnly(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function addDaysToDateOnly(dateStr: string, days: number): string {
  const dt = parseDateOnly(dateStr);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

export function daysBetweenDateOnly(fromDateStr: string, toDateStr: string): number {
  const from = parseDateOnly(fromDateStr);
  const to = parseDateOnly(toDateStr);
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((to.getTime() - from.getTime()) / msPerDay);
}

export function isDateOverdue(dateStr: string | null, todayStr: string): boolean {
  if (!dateStr) return false;
  return dateStr < todayStr;
}

export function getWeekBounds(dateStr: string): { start: string; end: string } {
  const d = parseDateOnly(dateStr);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    start: formatLocalDate(monday),
    end: formatLocalDate(sunday),
  };
}

export function getGreetingForHour(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function getCurrentHourInTimezone(timeZone = 'Asia/Kolkata'): number {
  try {
    const str = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    const n = Number(str);
    return Number.isFinite(n) ? n % 24 : new Date().getHours();
  } catch {
    return new Date().getHours();
  }
}

// ============================================================================
// STUDY CALCULATIONS
// ============================================================================

/**
 * Only counts sessions that reached status === 'completed'.
 * Active, paused, or abandoned sessions are never counted as completed study time.
 */
export function calculateCompletedStudyMinutes(
  sessions: StudySession[],
  filter?: { fromDate?: string; toDate?: string; subjectId?: string; timeZone?: string }
): number {
  const tz = filter?.timeZone || 'Asia/Kolkata';
  return sessions.reduce((total, session) => {
    if (session.status !== 'completed') return total;
    if (filter?.subjectId && session.subject_id !== filter.subjectId) return total;
    if (filter?.fromDate || filter?.toDate) {
      const sessionDate = formatLocalDate(new Date(session.started_at), tz);
      if (filter.fromDate && sessionDate < filter.fromDate) return total;
      if (filter.toDate && sessionDate > filter.toDate) return total;
    }
    return total + Math.max(0, Number(session.actual_minutes || 0));
  }, 0);
}

export interface SubjectProgressSummary {
  subjectId: string;
  subjectName: string;
  color: string;
  totalItems: number;
  completedItems: number;
  inProgressItems: number;
  needsRevisionItems: number;
  completionPercent: number;
}

export function calculateSyllabusProgress(
  subjects: Subject[],
  chapters: Chapter[],
  topics: Topic[]
): {
  overallPercent: number;
  totalCount: number;
  completedCount: number;
  bySubject: SubjectProgressSummary[];
} {
  const bySubject: SubjectProgressSummary[] = subjects.map((subject) => {
    const subjChapters = chapters.filter((c) => c.subject_id === subject.id);
    const subjTopics = topics.filter((t) => t.subject_id === subject.id);
    // Measure at topic granularity when topics exist for a chapter, else chapter granularity
    const items: Array<{ status: string }> = [];
    for (const ch of subjChapters) {
      const chTopics = subjTopics.filter((t) => t.chapter_id === ch.id);
      if (chTopics.length > 0) {
        items.push(...chTopics);
      } else {
        items.push(ch);
      }
    }
    const totalItems = items.filter((i) => i.status !== 'skipped').length;
    const completedItems = items.filter((i) => i.status === 'completed').length;
    const inProgressItems = items.filter((i) => i.status === 'in_progress').length;
    const needsRevisionItems = items.filter((i) => i.status === 'needs_revision').length;
    const completionPercent =
      totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;

    return {
      subjectId: subject.id,
      subjectName: subject.name,
      color: subject.color,
      totalItems,
      completedItems,
      inProgressItems,
      needsRevisionItems,
      completionPercent,
    };
  });

  const totalCount = bySubject.reduce((acc, s) => acc + s.totalItems, 0);
  const completedCount = bySubject.reduce((acc, s) => acc + s.completedItems, 0);
  const overallPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return { overallPercent, totalCount, completedCount, bySubject };
}

export function calculateNextRevisionSchedule(
  revisedOnDate: string,
  revisionCountCompleted: number,
  intervals: number[] = [1, 3, 7, 14, 30]
): { nextIntervalDays: number; nextDueDate: string } {
  const cleanIntervals =
    intervals.length > 0
      ? [...intervals].filter((n) => Number.isFinite(n) && n >= 1).sort((a, b) => a - b)
      : [1, 3, 7, 14, 30];
  const idx = Math.min(Math.max(0, revisionCountCompleted), cleanIntervals.length - 1);
  const nextIntervalDays = cleanIntervals[idx];
  return {
    nextIntervalDays,
    nextDueDate: addDaysToDateOnly(revisedOnDate, nextIntervalDays),
  };
}

export function partitionRevisions(revisions: Revision[], todayStr: string) {
  const overdue = revisions.filter((r) => r.status !== 'completed' && r.due_date < todayStr);
  const dueToday = revisions.filter((r) => r.status !== 'completed' && r.due_date === todayStr);
  const upcoming = revisions.filter((r) => r.status !== 'completed' && r.due_date > todayStr);
  const completed = revisions.filter((r) => r.status === 'completed');
  return { overdue, dueToday, upcoming, completed };
}

export interface MockTestCalculatedMetrics {
  testId: string;
  name: string;
  testDate: string;
  totalMarks: number;
  maxMarks: number;
  scorePercent: number;
  accuracyPercent: number | null;
}

export function calculateMockTestMetrics(test: MockTest): MockTestCalculatedMetrics {
  const scorePercent =
    test.max_marks > 0 ? Math.round((test.total_marks / test.max_marks) * 1000) / 10 : 0;
  let accuracyPercent: number | null = null;
  if (
    test.attempted_questions !== null &&
    test.attempted_questions > 0 &&
    test.correct_answers !== null
  ) {
    accuracyPercent =
      Math.round((test.correct_answers / test.attempted_questions) * 1000) / 10;
  }
  return {
    testId: test.id,
    name: test.name,
    testDate: test.test_date,
    totalMarks: test.total_marks,
    maxMarks: test.max_marks,
    scorePercent,
    accuracyPercent,
  };
}

export function calculateMockTestAnalytics(
  mockTests: MockTest[],
  results: MockTestResult[]
) {
  const ordered = [...mockTests].sort((a, b) => a.test_date.localeCompare(b.test_date));
  const progression = ordered.map(calculateMockTestMetrics);

  const avgScorePercent =
    progression.length > 0
      ? Math.round(
          (progression.reduce((sum, p) => sum + p.scorePercent, 0) / progression.length) * 10
        ) / 10
      : null;

  const withAccuracy = progression.filter((p) => p.accuracyPercent !== null);
  const avgAccuracyPercent =
    withAccuracy.length > 0
      ? Math.round(
          (withAccuracy.reduce((sum, p) => sum + (p.accuracyPercent || 0), 0) /
            withAccuracy.length) *
            10
        ) / 10
      : null;

  const subjectMap = new Map<
    string,
    { obtained: number; max: number; attempted: number; correct: number; weakTopics: Map<string, number> }
  >();

  for (const r of results) {
    const entry = subjectMap.get(r.subject_name) || {
      obtained: 0,
      max: 0,
      attempted: 0,
      correct: 0,
      weakTopics: new Map<string, number>(),
    };
    entry.obtained += r.marks_obtained;
    entry.max += r.max_marks;
    if (r.attempted && r.attempted > 0 && r.correct !== null) {
      entry.attempted += r.attempted;
      entry.correct += r.correct;
    }
    for (const wt of r.weak_topics) {
      const clean = wt.trim();
      if (clean) {
        entry.weakTopics.set(clean, (entry.weakTopics.get(clean) || 0) + 1);
      }
    }
    subjectMap.set(r.subject_name, entry);
  }

  const subjectPerformance = Array.from(subjectMap.entries()).map(([subjectName, s]) => ({
    subjectName,
    scorePercent: s.max > 0 ? Math.round((s.obtained / s.max) * 1000) / 10 : 0,
    accuracyPercent:
      s.attempted > 0 ? Math.round((s.correct / s.attempted) * 1000) / 10 : null,
    weakTopics: Array.from(s.weakTopics.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([topic]) => topic),
  }));

  return {
    progression,
    avgScorePercent,
    avgAccuracyPercent,
    subjectPerformance,
  };
}

export function calculateMistakePatterns(mistakes: Mistake[]) {
  const counts: Record<MistakeReason, number> = {
    conceptual_gap: 0,
    calculation_error: 0,
    misread_question: 0,
    silly_mistake: 0,
    time_management: 0,
  };
  let retested = 0;
  let retestPassed = 0;

  for (const m of mistakes) {
    counts[m.reason] = (counts[m.reason] || 0) + 1;
    if (m.retested) {
      retested += 1;
      if (m.retest_passed) retestPassed += 1;
    }
  }

  const orderedReasons = (Object.entries(counts) as Array<[MistakeReason, number]>)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);

  return {
    total: mistakes.length,
    byReason: counts,
    topReason: orderedReasons[0]?.[0] || null,
    retested,
    retestPassed,
    retestPassRate: retested > 0 ? Math.round((retestPassed / retested) * 100) : null,
  };
}

// ============================================================================
// PROJECTS, GOALS & TASKS CALCULATIONS
// ============================================================================

export function calculateProjectProgress(
  project: Project,
  milestones: Milestone[],
  tasks: Task[]
): {
  percent: number;
  completedMilestones: number;
  totalMilestones: number;
  completedTasks: number;
  totalTasks: number;
} {
  const pMilestones = milestones.filter((m) => m.project_id === project.id);
  const pTasks = tasks.filter((t) => t.project_id === project.id);
  const completedMilestones = pMilestones.filter((m) => m.completed).length;
  const completedTasks = pTasks.filter((t) => t.status === 'done').length;

  const totalUnits = pMilestones.length + pTasks.length;
  const completedUnits = completedMilestones + completedTasks;
  const percent = totalUnits > 0 ? Math.round((completedUnits / totalUnits) * 100) : 0;

  return {
    percent,
    completedMilestones,
    totalMilestones: pMilestones.length,
    completedTasks,
    totalTasks: pTasks.length,
  };
}

export function calculateGoalProgress(
  goalId: string,
  progressOverride: number | null,
  milestones: Milestone[],
  tasks: Task[]
): number {
  if (progressOverride !== null && Number.isFinite(progressOverride)) {
    return Math.min(100, Math.max(0, Math.round(progressOverride)));
  }
  const gMilestones = milestones.filter((m) => m.goal_id === goalId);
  const gTasks = tasks.filter((t) => t.goal_id === goalId);
  const total = gMilestones.length + gTasks.length;
  if (total === 0) return 0;
  const done =
    gMilestones.filter((m) => m.completed).length +
    gTasks.filter((t) => t.status === 'done').length;
  return Math.round((done / total) * 100);
}

export function calculateNextRecurrenceDate(
  dueDate: string | null,
  recurrence: TaskRecurrence,
  fallbackToday: string
): string | null {
  if (recurrence === 'none') return null;
  const base = dueDate || fallbackToday;
  if (recurrence === 'daily') return addDaysToDateOnly(base, 1);
  if (recurrence === 'weekly') return addDaysToDateOnly(base, 7);
  if (recurrence === 'monthly') {
    const dt = parseDateOnly(base);
    dt.setMonth(dt.getMonth() + 1);
    return formatLocalDate(dt);
  }
  return null;
}

export function findDuplicateTask(
  existingTasks: Task[],
  title: string,
  dueDate: string | null
): Task | undefined {
  const normalized = title.trim().toLowerCase();
  if (!normalized) return undefined;
  return existingTasks.find(
    (t) =>
      t.status !== 'done' &&
      t.title.trim().toLowerCase() === normalized &&
      (t.due_date || null) === (dueDate || null)
  );
}

// ============================================================================
// FINANCE CALCULATIONS
// ============================================================================

export function roundCurrency(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(amount: number, currency = 'INR'): string {
  const safeCurrency = currency || 'INR';
  try {
    return new Intl.NumberFormat(safeCurrency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: safeCurrency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${safeCurrency} ${roundCurrency(amount).toFixed(2)}`;
  }
}

export function calculateFinanceSummary(
  transactions: Transaction[],
  budgets: FinanceBudget[],
  month: string // YYYY-MM
) {
  const monthTx = transactions.filter((t) => t.transaction_date.startsWith(month));

  let income = 0;
  let expense = 0;
  let savings = 0;
  let businessRevenue = 0;
  let businessExpense = 0;

  const byCategory = new Map<string, number>();
  const byProject = new Map<string, { income: number; expense: number }>();

  for (const t of monthTx) {
    const amt = roundCurrency(Number(t.amount || 0));
    if (t.type === 'income') {
      income = roundCurrency(income + amt);
      if (t.is_business) businessRevenue = roundCurrency(businessRevenue + amt);
    } else if (t.type === 'expense') {
      expense = roundCurrency(expense + amt);
      if (t.is_business) businessExpense = roundCurrency(businessExpense + amt);
      byCategory.set(t.category, roundCurrency((byCategory.get(t.category) || 0) + amt));
    } else if (t.type === 'savings') {
      savings = roundCurrency(savings + amt);
    }

    if (t.project_id) {
      const pEntry = byProject.get(t.project_id) || { income: 0, expense: 0 };
      if (t.type === 'income') pEntry.income = roundCurrency(pEntry.income + amt);
      if (t.type === 'expense') pEntry.expense = roundCurrency(pEntry.expense + amt);
      byProject.set(t.project_id, pEntry);
    }
  }

  const monthBudgets = budgets.filter((b) => b.month === month);
  const overallBudget = monthBudgets.find((b) => b.category === 'Overall')?.limit_amount ?? null;
  const budgetUtilizationPercent =
    overallBudget && overallBudget > 0
      ? Math.round((expense / overallBudget) * 1000) / 10
      : null;

  return {
    month,
    income,
    expense,
    savings,
    netCashflow: roundCurrency(income - expense),
    businessRevenue,
    businessExpense,
    overallBudget,
    budgetUtilizationPercent,
    categoryBreakdown: Array.from(byCategory.entries())
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total),
    projectBreakdown: Array.from(byProject.entries()).map(([projectId, totals]) => ({
      projectId,
      ...totals,
    })),
  };
}

// ============================================================================
// HABIT CONSISTENCY (Informative, non-manipulative)
// ============================================================================

export function calculateHabitSummary(
  habit: Habit,
  logs: HabitLog[],
  todayStr: string
) {
  const week = getWeekBounds(todayStr);
  const thirtyDaysAgo = addDaysToDateOnly(todayStr, -29);
  const habitLogs = logs.filter((l) => l.habit_id === habit.id && l.completed);

  const completedToday = habitLogs.some((l) => l.log_date === todayStr);
  const thisWeekCount = habitLogs.filter(
    (l) => l.log_date >= week.start && l.log_date <= week.end
  ).length;
  const last30DaysCount = habitLogs.filter(
    (l) => l.log_date >= thirtyDaysAgo && l.log_date <= todayStr
  ).length;

  const weeklyTarget = Math.max(1, habit.target_per_week || 7);
  const weeklyAdherencePercent = Math.min(100, Math.round((thisWeekCount / weeklyTarget) * 100));

  return {
    completedToday,
    thisWeekCount,
    weeklyTarget,
    weeklyAdherencePercent,
    last30DaysCount,
  };
}
