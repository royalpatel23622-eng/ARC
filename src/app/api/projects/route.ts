import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import { PROJECT_WORKSPACE_STARTERS } from '@/lib/domain/presets';
import { buildFounderCommandSummary } from '@/lib/domain/project-intelligence';

const createProjectSchema = z.object({
  action: z.enum(['create', 'load_starters']).optional().default('create'),
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional().default(''),
  category: z.string().max(80).optional().default('Venture'),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'archived']).optional().default('active'),
  deadline: z.string().nullable().optional().default(null),
  color: z.string().max(20).optional().default('#FF6D1F'),
  risks_blockers: z.string().max(2000).optional().default(''),
  decisions_log: z.string().max(4000).optional().default(''),
});

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get('limit');
  const offsetRaw = url.searchParams.get('offset');
  const overrideTaskId = url.searchParams.get('overrideTaskId') || null;
  const limit = limitRaw ? Math.min(200, Math.max(1, Number.parseInt(limitRaw, 10) || 50)) : null;
  const offset = offsetRaw ? Math.max(0, Number.parseInt(offsetRaw, 10) || 0) : 0;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone || 'Asia/Kolkata');

  const [projects, milestones, tasks, documents, transactions, studySessions] = await Promise.all([
    repo.list('projects', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('milestones', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('tasks', auth.user.id),
    repo.list('project_documents', auth.user.id),
    repo.list('transactions', auth.user.id),
    repo.list('study_sessions', auth.user.id),
  ]);

  const { enrichedProjects, summary } = buildFounderCommandSummary({
    projects,
    milestones,
    tasks,
    transactions,
    studySessions,
    todayStr,
    overrideTaskId,
  });

  // Index milestones & documents once in O(N)
  const milestonesByProject = new Map<string, typeof milestones>();
  for (const m of milestones) {
    if (!m.project_id) continue;
    const list = milestonesByProject.get(m.project_id);
    if (list) list.push(m);
    else milestonesByProject.set(m.project_id, [m]);
  }
  const docsByProject = new Map<string, typeof documents>();
  for (const d of documents) {
    const list = docsByProject.get(d.project_id);
    if (list) list.push(d);
    else docsByProject.set(d.project_id, [d]);
  }

  const allEnriched = enrichedProjects.map((ep) => ({
    ...ep.project,
    template: ep.template,
    templateLabel: ep.templateLabel,
    enabledSections: ep.enabledSections,
    health: ep.health,
    progress: ep.metrics.progress,
    productivity: {
      recordedTaskMinutes: ep.metrics.recordedTaskMinutes,
      recordedSessionMinutes: ep.metrics.recordedSessionMinutes,
      totalRecordedMinutes: ep.metrics.totalRecordedMinutes,
      openTasksCount: ep.metrics.openTasksCount,
      lastActivityAt: ep.metrics.lastActivityAt,
    },
    milestones: milestonesByProject.get(ep.project.id) || [],
    documents: docsByProject.get(ep.project.id) || [],
    finance: {
      totalIncome: ep.metrics.totalIncome,
      totalExpense: ep.metrics.totalExpense,
      netCashflow: ep.metrics.netCashflow,
    },
  }));

  const paginated = limit !== null ? allEnriched.slice(offset, offset + limit) : allEnriched;

  return NextResponse.json({
    projects: paginated,
    total: allEnriched.length,
    limit,
    offset,
    hasMore: limit !== null ? offset + paginated.length < allEnriched.length : false,
    founderSummary: {
      totalActiveProjects: summary.totalActiveProjects,
      healthCounts: summary.healthCounts,
      attentionProjectIds: summary.attentionProjects.map((p) => p.project.id),
      upcomingMilestones: summary.upcomingMilestones,
      overdueDeliverables: summary.overdueDeliverables,
      pendingBlockers: summary.pendingBlockers,
      totalRecordedProjectMinutes: summary.totalRecordedProjectMinutes,
      totalProjectIncome: summary.totalProjectIncome,
      totalProjectExpense: summary.totalProjectExpense,
    },
    topNextTasks: summary.topRecommendations,
    todayStr,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid project input.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  if (parsed.data.action === 'load_starters') {
    const existing = await repo.list('projects', auth.user.id);
    const existingNames = new Set(existing.map((p) => p.name.toLowerCase()));
    const toCreate = PROJECT_WORKSPACE_STARTERS.filter(
      (s) => !existingNames.has(s.name.toLowerCase())
    );
    const created = await repo.insertMany(
      'projects',
      auth.user.id,
      toCreate.map((s) => ({
        name: s.name,
        description: s.description,
        category: s.category,
        status: 'active',
        deadline: null,
        color: s.color,
        risks_blockers: '',
        decisions_log: '',
      }))
    );
    return NextResponse.json({ created }, { status: 201 });
  }

  if (!parsed.data.name?.trim()) {
    return NextResponse.json({ error: 'Project name is required.' }, { status: 400 });
  }

  const created = await repo.insert('projects', auth.user.id, {
    name: parsed.data.name.trim(),
    description: parsed.data.description,
    category: parsed.data.category,
    status: parsed.data.status,
    deadline: parsed.data.deadline,
    color: parsed.data.color,
    risks_blockers: parsed.data.risks_blockers,
    decisions_log: parsed.data.decisions_log,
  });

  return NextResponse.json({ project: created }, { status: 201 });
}
