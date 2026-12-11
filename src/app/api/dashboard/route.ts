import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  addDaysToDateOnly,
  calculateCompletedStudyMinutes,
  calculateProjectProgress,
  getCurrentHourInTimezone,
  getGreetingForHour,
  getTodayDateStr,
  partitionRevisions,
} from '@/lib/domain/calculations';
import { ensureQuotesSeeded } from '@/lib/domain/quotes';
import { partitionStudyTasks } from '@/lib/domain/study-tasks';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const nextWeekStr = addDaysToDateOnly(todayStr, 7);
  const hour = getCurrentHourInTimezone(profile.timezone);

  const [
    tasks,
    projects,
    milestones,
    sessions,
    revisions,
    contacts,
    notes,
    quotes,
    exams,
  ] = await Promise.all([
    repo.list('tasks', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('projects', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('milestones', auth.user.id),
    repo.list('study_sessions', auth.user.id),
    repo.list('revisions', auth.user.id),
    repo.list('contacts', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('notes', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    ensureQuotesSeeded(repo, auth.user.id),
    repo.list('exams', auth.user.id),
  ]);

  const topThreeTasks = tasks
    .filter((t) => t.is_top_three && t.status !== 'done')
    .slice(0, 3);

  const todayTasks = tasks.filter(
    (t) =>
      t.status !== 'done' &&
      (t.due_date === todayStr || (t.due_date && t.due_date < todayStr))
  );

  const completedTodayCount = tasks.filter(
    (t) => t.status === 'done' && t.completed_at?.startsWith(todayStr)
  ).length;

  const upcomingDeadlines = [
    ...tasks
      .filter((t) => t.status !== 'done' && t.due_date && t.due_date >= todayStr && t.due_date <= nextWeekStr)
      .map((t) => ({ id: t.id, title: t.title, date: t.due_date!, kind: 'Task', href: '/plan' })),
    ...projects
      .filter((p) => p.status !== 'completed' && p.deadline && p.deadline >= todayStr && p.deadline <= nextWeekStr)
      .map((p) => ({ id: p.id, title: p.name, date: p.deadline!, kind: 'Project', href: '/plan?tab=projects' })),
    ...exams
      .filter((e) => e.is_active && e.exam_date && e.exam_date >= todayStr)
      .map((e) => ({ id: e.id, title: e.name, date: e.exam_date!, kind: 'Exam', href: '/study' })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const studyMinutesToday = calculateCompletedStudyMinutes(sessions, {
    fromDate: todayStr,
    toDate: todayStr,
    timeZone: profile.timezone,
  });

  const revParts = partitionRevisions(revisions, todayStr);
  const studyTodoParts = partitionStudyTasks(tasks);

  const projectSummaries = projects
    .filter((p) => p.status !== 'archived')
    .slice(0, 4)
    .map((p) => ({
      ...p,
      progress: calculateProjectProgress(p, milestones, tasks),
    }));

  const followUpsDue = contacts
    .filter((c) => c.next_follow_up_date && c.next_follow_up_date <= nextWeekStr)
    .sort((a, b) => (a.next_follow_up_date || '').localeCompare(b.next_follow_up_date || ''))
    .slice(0, 5);

  const recentContacts = contacts.slice(0, 5);
  const recentNotes = notes.slice(0, 5);

  // Deterministic daily quote selection from user's saved verified quotes
  let dailyQuote = null;
  if (quotes.length > 0) {
    const favorites = quotes.filter((q) => q.is_favorite);
    const pool = favorites.length > 0 ? favorites : quotes;
    const daySeed = Number(todayStr.replace(/-/g, '')) || 1;
    dailyQuote = pool[daySeed % pool.length];
  }

  // Real progress: tasks due today + study target ratio
  const totalTodayTaskPool = todayTasks.length + completedTodayCount;
  const taskRatio = totalTodayTaskPool > 0 ? completedTodayCount / totalTodayTaskPool : 0;
  const studyRatio =
    profile.daily_study_goal_minutes > 0
      ? Math.min(1, studyMinutesToday / profile.daily_study_goal_minutes)
      : 0;
  const dailyProgressPercent =
    totalTodayTaskPool > 0 || studyMinutesToday > 0
      ? Math.round(((taskRatio + studyRatio) / (totalTodayTaskPool > 0 ? 2 : 1)) * 100)
      : 0;

  return NextResponse.json({
    greeting: getGreetingForHour(hour),
    todayStr,
    profile,
    runtime: getRuntimeStatus(),
    metrics: {
      studyMinutesToday,
      studyTargetMinutes: profile.daily_study_goal_minutes,
      openTasksCount: tasks.filter((t) => t.status !== 'done').length,
      completedTodayCount,
      overdueTasksCount: tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < todayStr).length,
      revisionsDueCount: revParts.overdue.length + revParts.dueToday.length,
      dailyProgressPercent,
    },
    topThreeTasks,
    todayTasks,
    studyTodos: {
      pending: studyTodoParts.pending.slice(0, 6),
      pendingCount: studyTodoParts.pending.length,
      completedCount: studyTodoParts.completed.length,
    },
    upcomingDeadlines,
    projectSummaries,
    followUpsDue,
    recentContacts,
    recentNotes,
    dailyQuote,
  });
}
