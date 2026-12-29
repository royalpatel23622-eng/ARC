import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import {
  buildProductivityCommandSnapshot,
  buildProductivityReport,
} from '@/lib/domain/productivity-intelligence';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const periodParam = url.searchParams.get('period');
  const period: 'daily' | 'weekly' | 'monthly' =
    periodParam === 'daily' || periodParam === 'monthly' ? periodParam : 'weekly';
  const format = url.searchParams.get('format') || 'json';

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);
  const daysBack = period === 'daily' ? 0 : period === 'monthly' ? 29 : 6;
  const fromDate = addDaysToDateOnly(todayStr, -daysBack);

  const [activityEvents, studySessions, tasks, projects, goals, milestones, calendarEvents] =
    await Promise.all([
      repo.list('activity_events', auth.user.id).catch(() => []),
      repo.list('study_sessions', auth.user.id),
      repo.list('tasks', auth.user.id),
      repo.list('projects', auth.user.id),
      repo.list('goals', auth.user.id),
      repo.list('milestones', auth.user.id),
      repo.list('google_calendar_events', auth.user.id).catch(() => []),
    ]);

  const snapshot = buildProductivityCommandSnapshot({
    activityEvents,
    studySessions,
    tasks,
    projects,
    goals,
    milestones,
    calendarEvents,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
    timeZone: profile.timezone,
    todayStr,
    fromDate,
    toDate: todayStr,
  });

  const report = buildProductivityReport({ period, snapshot, tasks });

  if (format === 'csv') {
    return new NextResponse(report.csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="arc-productivity-${period}-${todayStr}.csv"`,
      },
    });
  }

  return NextResponse.json({ report });
}
