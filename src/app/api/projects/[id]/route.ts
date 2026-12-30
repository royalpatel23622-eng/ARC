import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { getTodayDateStr } from '@/lib/domain/calculations';
import {
  PROJECT_WORKSPACE_TEMPLATES,
  calculateProjectHealth,
  calculateProjectMetrics,
  prioritizeNextTasks,
  resolveProjectEnabledSections,
  resolveProjectTemplate,
} from '@/lib/domain/project-intelligence';

const VALID_TEMPLATES = [
  'saas_startup',
  'software_dev',
  'content_creation',
  'research',
  'personal',
  'custom',
] as const;

const VALID_SECTIONS = [
  'overview',
  'roadmap',
  'engineering',
  'tasks',
  'milestones',
  'analytics',
  'business_metrics',
  'finance',
  'documents',
  'decisions',
  'activity',
  'ai_analyst',
  'integrations',
  'settings',
] as const;

const updateProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().max(80).optional(),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'archived']).optional(),
  deadline: z.string().nullable().optional(),
  color: z.string().max(20).optional(),
  risks_blockers: z.string().max(2000).optional(),
  decisions_log: z.string().max(8000).optional(),
  append_decision: z.string().min(1).max(600).optional(),
  workspace_template: z.enum(VALID_TEMPLATES).nullable().optional(),
  enabled_sections: z.array(z.enum(VALID_SECTIONS)).nullable().optional(),
  objectives: z.string().max(3000).optional(),
  repo_url: z.string().max(400).optional(),
  add_document: z
    .object({
      name: z.string().min(1).max(200),
      url: z.string().max(1000).optional().default(''),
      mime_type: z.string().max(120).optional().default('link'),
    })
    .optional(),
});

export interface ProjectActivityEvent {
  id: string;
  kind: 'project' | 'task' | 'milestone' | 'document' | 'finance';
  timestamp: string;
  title: string;
  detail: string;
}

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

  const [
    allTasks,
    allMilestones,
    allDocs,
    allTx,
    allSessions,
    allNotes,
    allContacts,
    allContent,
    prefs,
  ] = await Promise.all([
    repo.list('tasks', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('milestones', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('project_documents', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('transactions', auth.user.id, { orderBy: 'transaction_date', ascending: false }),
    repo.list('study_sessions', auth.user.id),
    repo.list('notes', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('contacts', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('content_items', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    getOrCreateAgentPreferences(repo, auth.user.id).catch(() => null),
  ]);

  const tasks = allTasks.filter((t) => t.project_id === id);
  const milestones = allMilestones.filter((m) => m.project_id === id);
  const documents = allDocs.filter((d) => d.project_id === id);
  const transactions = allTx.filter((t) => t.project_id === id);
  const notes = allNotes.filter((n) => n.project_id === id);
  const contacts = allContacts.filter((c) => c.project_id === id);
  const contentItems = allContent.filter((c) => c.project_id === id);

  const template = resolveProjectTemplate(project);
  const enabledSections = resolveProjectEnabledSections(project, template);
  const health = calculateProjectHealth({ project, tasks, milestones, todayStr });
  const metrics = calculateProjectMetrics({
    project,
    milestones,
    tasks,
    transactions,
    studySessions: allSessions,
  });
  const topNextTasks = prioritizeNextTasks({
    tasks,
    projects: [project],
    milestones,
    todayStr,
    limit: 5,
  });

  // Reconstruct real activity timeline strictly from stored timestamps
  const activityTimeline: ProjectActivityEvent[] = [];
  activityTimeline.push({
    id: `proj-created-${project.id}`,
    kind: 'project',
    timestamp: project.created_at,
    title: 'Workspace created',
    detail: `${project.name} (${project.category})`,
  });
  if (project.updated_at && project.updated_at !== project.created_at) {
    activityTimeline.push({
      id: `proj-updated-${project.id}`,
      kind: 'project',
      timestamp: project.updated_at,
      title: 'Workspace updated',
      detail: `Status: ${project.status.replace(/_/g, ' ')}`,
    });
  }
  for (const t of tasks.slice(0, 20)) {
    activityTimeline.push({
      id: `task-${t.id}`,
      kind: 'task',
      timestamp: t.completed_at || t.updated_at || t.created_at,
      title: t.status === 'done' ? `Completed: ${t.title}` : `Task: ${t.title}`,
      detail: `${t.priority} · ${t.status.replace(/_/g, ' ')}${t.due_date ? ` · due ${t.due_date}` : ''}`,
    });
  }
  for (const m of milestones.slice(0, 15)) {
    activityTimeline.push({
      id: `ms-${m.id}`,
      kind: 'milestone',
      timestamp: m.completed_at || m.created_at,
      title: m.completed ? `Milestone done: ${m.title}` : `Milestone added: ${m.title}`,
      detail: m.due_date ? `Target ${m.due_date}` : 'Undated milestone',
    });
  }
  for (const d of documents.slice(0, 10)) {
    activityTimeline.push({
      id: `doc-${d.id}`,
      kind: 'document',
      timestamp: d.created_at,
      title: `Document linked: ${d.name}`,
      detail: d.mime_type || 'link',
    });
  }
  for (const tx of transactions.slice(0, 10)) {
    activityTimeline.push({
      id: `tx-${tx.id}`,
      kind: 'finance',
      timestamp: tx.created_at || `${tx.transaction_date}T12:00:00.000Z`,
      title: `${tx.type === 'income' ? 'Income' : tx.type === 'expense' ? 'Expense' : 'Savings'}: ${tx.category}`,
      detail: `${tx.amount} ${tx.currency || profile.currency} · ${tx.transaction_date}`,
    });
  }
  activityTimeline.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  // Honest integration status check (never fake live metrics)
  const leadSenseAdapter = new LeadSenseAdapter({
    baseUrl: prefs?.leadsense_base_url || undefined,
    cacheScope: `${auth.user.id}:${id}`,
  });
  const isLeadSenseRelevant =
    template === 'saas_startup' || project.name.toLowerCase().includes('leadsense');
  const leadSenseHealth = isLeadSenseRelevant
    ? await leadSenseAdapter.checkHealth()
    : null;

  const integrations = [
    {
      id: 'leadsense',
      name: 'LeadSense API',
      status: leadSenseHealth ? leadSenseHealth.state : ('unconfigured' as const),
      note: leadSenseHealth
        ? leadSenseHealth.statusNote
        : 'Enable when connecting a LeadSense workspace via Agent Settings.',
    },
    {
      id: 'github',
      name: 'GitHub Repository',
      status: 'unconfigured' as const,
      note: project.repo_url
        ? `Repository URL saved (${project.repo_url}). Read-only GitHub API/webhook sync is planned for Phase 3.`
        : 'No repository URL or GitHub token configured. Commits, PRs, and CI metrics are not fabricated.',
    },
    {
      id: 'infrastructure',
      name: 'Deployments & DB Health',
      status: 'unconfigured' as const,
      note: 'Vercel deployment status and Supabase metrics require explicit provider integration (Phase 3).',
    },
  ];

  return NextResponse.json({
    project,
    template,
    templateLabel: PROJECT_WORKSPACE_TEMPLATES[template].label,
    enabledSections,
    health,
    progress: metrics.progress,
    productivity: {
      recordedTaskMinutes: metrics.recordedTaskMinutes,
      recordedSessionMinutes: metrics.recordedSessionMinutes,
      totalRecordedMinutes: metrics.totalRecordedMinutes,
      openTasksCount: metrics.openTasksCount,
      lastActivityAt: metrics.lastActivityAt,
    },
    finance: {
      totalIncome: metrics.totalIncome,
      totalExpense: metrics.totalExpense,
      netCashflow: metrics.netCashflow,
    },
    tasks,
    milestones,
    documents,
    transactions,
    notes,
    contacts,
    contentItems,
    topNextTasks,
    activityTimeline: activityTimeline.slice(0, 40),
    integrations,
    currency: profile.currency || 'INR',
    todayStr,
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid project update.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.getById('projects', auth.user.id, id);
  if (!existing) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const { add_document, append_decision, ...patch } = parsed.data;
  if (add_document) {
    await repo.insert('project_documents', auth.user.id, {
      project_id: id,
      name: add_document.name.trim(),
      url: add_document.url,
      mime_type: add_document.mime_type,
      file_path: '',
      size_bytes: 0,
    });
  }

  const finalPatch: Record<string, unknown> = { ...patch };
  if (append_decision) {
    const stamp = new Date().toISOString().slice(0, 10);
    const entry = `[${stamp}] ${append_decision.trim()}`;
    finalPatch.decisions_log = existing.decisions_log
      ? `${entry}\n${existing.decisions_log}`
      : entry;
  }

  // Handle unmigrated Supabase columns gracefully so older schemas keep working
  let updated;
  try {
    updated = await repo.update('projects', auth.user.id, id, finalPatch);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      /workspace_template|enabled_sections|objectives|repo_url/.test(msg) &&
      (finalPatch.workspace_template !== undefined ||
        finalPatch.enabled_sections !== undefined ||
        finalPatch.objectives !== undefined ||
        finalPatch.repo_url !== undefined)
    ) {
      return NextResponse.json(
        {
          error:
            'Apply supabase/migrations/0013_project_workspace_config.sql to persist workspace templates, custom sections, objectives, and repository URLs in Supabase.',
        },
        { status: 409 }
      );
    }
    throw err;
  }

  if (!updated) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  return NextResponse.json({ project: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const ok = await repo.remove('projects', auth.user.id, id);
  if (!ok) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
