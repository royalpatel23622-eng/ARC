import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import { buildWeeklyProjectReport } from '@/lib/domain/project-events';
import { calculateProjectMetrics } from '@/lib/domain/project-intelligence';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');
  const project = await repo.getById('projects', auth.user.id, id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const store = new ProjectIntegrationStore();
  const [tasks, milestones, transactions, sessions, integrations] = await Promise.all([
    repo.list('tasks', auth.user.id),
    repo.list('milestones', auth.user.id),
    repo.list('transactions', auth.user.id),
    repo.list('study_sessions', auth.user.id),
    store.listMasked(auth.user.id, id),
  ]);

  const metrics = calculateProjectMetrics({
    project,
    milestones,
    tasks,
    transactions,
    studySessions: sessions,
  });

  const report = buildWeeklyProjectReport({
    project,
    tasks: tasks.filter((t) => t.project_id === id),
    milestones: milestones.filter((m) => m.project_id === id),
    recordedMinutes: metrics.totalRecordedMinutes,
    integrations,
    todayStr,
  });

  return NextResponse.json({ report });
}
