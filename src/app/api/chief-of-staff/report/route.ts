import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { buildFounderIntelligenceReport } from '@/lib/chief-of-staff/planning-and-reports';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const period: 'weekly' | 'monthly' =
    url.searchParams.get('period') === 'monthly' ? 'monthly' : 'weekly';
  const format = url.searchParams.get('format') || 'json';

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);

  const [projects, tasks, milestones, goals, studySessions, transactions, contentItems, startupIdeas, activityEvents] =
    await Promise.all([
      repo.list('projects', auth.user.id),
      repo.list('tasks', auth.user.id),
      repo.list('milestones', auth.user.id),
      repo.list('goals', auth.user.id),
      repo.list('study_sessions', auth.user.id),
      repo.list('transactions', auth.user.id),
      repo.list('content_items', auth.user.id).catch(() => []),
      repo.list('startup_ideas', auth.user.id).catch(() => []),
      repo.list('activity_events', auth.user.id).catch(() => []),
    ]);

  const report = buildFounderIntelligenceReport({
    period,
    todayStr,
    timeZone: profile.timezone,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
    projects,
    tasks,
    milestones,
    goals,
    studySessions,
    transactions,
    contentItems,
    startupIdeas,
    activityEvents,
    leadSenseConfigured: Boolean(process.env.LEADSENSE_API_URL?.trim()),
  });

  if (format === 'csv') {
    return new NextResponse(report.csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="arc-founder-report-${period}-${todayStr}.csv"`,
      },
    });
  }
  if (format === 'markdown' || format === 'md') {
    return new NextResponse(report.markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="arc-founder-report-${period}-${todayStr}.md"`,
      },
    });
  }

  return NextResponse.json({ report });
}
