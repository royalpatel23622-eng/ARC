import { sanitizeUntrustedExternalText } from '@/guard/policy-engine';
import type { ArcRepository } from '@/lib/db/repository';
import { addDaysToDateOnly, formatLocalDate, getTodayDateStr } from '@/lib/domain/calculations';
import { buildProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import { buildFounderCommandSummary } from '@/lib/domain/project-intelligence';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';
import type {
  AiContextCategory,
  ArcMemoryRecord,
  Project,
  StartupIdea,
  Task,
  Goal,
  Contact,
} from '@/lib/types';

export type ContextSourceId =
  | 'projects'
  | 'leadsense'
  | 'github'
  | 'deployments'
  | 'productivity'
  | 'ideas'
  | 'study'
  | 'calendar'
  | 'finance'
  | 'content'
  | 'crm'
  | 'vault'
  | 'tasks'
  | 'memory'
  | 'approvals';

export interface ContextSnippet {
  id: string;
  source: ContextSourceId;
  timestamp: string;
  projectId: string | null;
  freshness: 'live' | 'cached' | 'historical' | 'unconfigured';
  permissionScope: 'owner_read' | 'external_read';
  trustLevel: 'observed_fact' | 'external_untrusted' | 'ai_inference';
  evidenceRef: string;
  title: string;
  summary: string;
  injectionFlagged?: boolean;
}

export interface UnifiedContextBundle {
  generatedAt: string;
  todayStr: string;
  privacyMode: 'local_only' | 'hybrid' | 'cloud';
  tokenBudget: number;
  approxTokensUsed: number;
  truncated: boolean;
  sourcesChecked: ContextSourceId[];
  snippets: ContextSnippet[];
  missingSources: ContextSourceId[];
  memoryLinks: MemoryEntityLink[];
}

export interface MemoryEntityLink {
  memoryId: string;
  memoryTitle: string;
  trustLevel: 'observed_fact' | 'ai_inference';
  linkedType: 'project' | 'idea' | 'task' | 'contact' | 'goal' | 'routine';
  linkedId: string;
  linkedLabel: string;
  evidenceReason: string;
}

/**
 * Estimates tokens conservatively (~4 chars/token) to bound prompt size strictly.
 */
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Links ARC Memory entries to concrete workspace entities without treating external content
 * or AI inferences as trusted execution instructions.
 */
export function buildMemoryEntityLinks(params: {
  memories: ArcMemoryRecord[];
  projects: Project[];
  ideas: StartupIdea[];
  tasks: Task[];
  contacts: Contact[];
  goals: Goal[];
}): MemoryEntityLink[] {
  const links: MemoryEntityLink[] = [];
  for (const m of params.memories) {
    const haystack = `${m.title} ${m.content} ${(m.tags || []).join(' ')}`.toLowerCase();
    const trustLevel: 'observed_fact' | 'ai_inference' =
      m.provenance_type === 'manual' || m.provenance_type === 'task'
        ? 'observed_fact'
        : 'ai_inference';

    for (const p of params.projects) {
      if (p.name.length >= 3 && haystack.includes(p.name.toLowerCase())) {
        links.push({
          memoryId: m.id,
          memoryTitle: m.title,
          trustLevel,
          linkedType: 'project',
          linkedId: p.id,
          linkedLabel: p.name,
          evidenceReason: `Matched project name "${p.name}"`,
        });
      }
    }
    for (const idea of params.ideas) {
      if (idea.title.length >= 4 && haystack.includes(idea.title.toLowerCase())) {
        links.push({
          memoryId: m.id,
          memoryTitle: m.title,
          trustLevel,
          linkedType: 'idea',
          linkedId: idea.id,
          linkedLabel: idea.title,
          evidenceReason: `Matched idea "${idea.title}"`,
        });
      }
    }
    for (const g of params.goals) {
      if (g.title.length >= 4 && haystack.includes(g.title.toLowerCase())) {
        links.push({
          memoryId: m.id,
          memoryTitle: m.title,
          trustLevel,
          linkedType: 'goal',
          linkedId: g.id,
          linkedLabel: g.title,
          evidenceReason: `Matched goal "${g.title}"`,
        });
      }
    }
    for (const c of params.contacts) {
      if (c.name.length >= 4 && haystack.includes(c.name.toLowerCase())) {
        links.push({
          memoryId: m.id,
          memoryTitle: m.title,
          trustLevel,
          linkedType: 'contact',
          linkedId: c.id,
          linkedLabel: c.name,
          evidenceReason: `Matched contact "${c.name}"`,
        });
      }
    }
    if (m.provenance_type === 'task' && m.provenance_id) {
      const t = params.tasks.find((item) => item.id === m.provenance_id);
      if (t) {
        links.push({
          memoryId: m.id,
          memoryTitle: m.title,
          trustLevel: 'observed_fact',
          linkedType: 'task',
          linkedId: t.id,
          linkedLabel: t.title,
          evidenceReason: 'Direct task provenance link',
        });
      }
    }
  }
  return links.slice(0, 80);
}

/**
 * Unified, privacy-aware, token-budgeted context engine retrieving authorized evidence
 * from all 15 ARC modules without dumping the full database.
 */
export async function gatherUnifiedContext(
  repo: ArcRepository,
  params: {
    userId: string;
    timeZone: string;
    query?: string;
    projectId?: string | null;
    tokenBudget?: number;
    privacyMode?: 'local_only' | 'hybrid' | 'cloud';
    allowedSources?: ContextSourceId[];
    allowedCategories?: AiContextCategory[];
  }
): Promise<UnifiedContextBundle> {
  const tokenBudget = Math.min(16000, Math.max(500, params.tokenBudget ?? 3000));
  const privacyMode = params.privacyMode || 'hybrid';
  const todayStr = getTodayDateStr(params.timeZone);
  const weekAgo = addDaysToDateOnly(todayStr, -6);
  const nowIso = new Date().toISOString();
  const qLower = (params.query || '').toLowerCase();

  const sourceSet = new Set<ContextSourceId>(
    params.allowedSources && params.allowedSources.length > 0
      ? params.allowedSources
      : [
          'projects',
          'leadsense',
          'github',
          'deployments',
          'productivity',
          'ideas',
          'study',
          'calendar',
          'finance',
          'content',
          'crm',
          'vault',
          'tasks',
          'memory',
          'approvals',
        ]
  );

  // Enforce user AI Privacy category toggles strictly
  if (params.allowedCategories && params.allowedCategories.length > 0) {
    const allowedCats = new Set(params.allowedCategories);
    if (!allowedCats.has('tasks')) sourceSet.delete('tasks');
    if (!allowedCats.has('projects')) sourceSet.delete('projects');
    if (!allowedCats.has('study')) sourceSet.delete('study');
    if (!allowedCats.has('notes')) sourceSet.delete('vault');
    if (!allowedCats.has('content')) sourceSet.delete('content');
    if (!allowedCats.has('contacts')) sourceSet.delete('crm');
    if (!allowedCats.has('finance')) sourceSet.delete('finance');
  }

  const [
    projects,
    tasks,
    milestones,
    goals,
    studySessions,
    revisions,
    calendarEvents,
    transactions,
    contentItems,
    contacts,
    interactions,
    notes,
    startupIdeas,
    memories,
    approvals,
    activityEvents,
  ] = await Promise.all([
    repo.list('projects', params.userId),
    repo.list('tasks', params.userId),
    repo.list('milestones', params.userId),
    repo.list('goals', params.userId),
    repo.list('study_sessions', params.userId),
    repo.list('revisions', params.userId),
    repo.list('google_calendar_events', params.userId).catch(() => []),
    repo.list('transactions', params.userId),
    repo.list('content_items', params.userId).catch(() => []),
    repo.list('contacts', params.userId),
    repo.list('interactions', params.userId),
    repo.list('notes', params.userId),
    repo.list('startup_ideas', params.userId).catch(() => []),
    repo.list('arc_memories', params.userId).catch(() => []),
    repo.list('agent_approvals', params.userId).catch(() => []),
    repo.list('activity_events', params.userId).catch(() => []),
  ]);

  const rawSnippets: ContextSnippet[] = [];
  const missingSources: ContextSourceId[] = [];
  const addSafe = (s: Omit<ContextSnippet, 'injectionFlagged'>) => {
    const cleanTitle = sanitizeUntrustedExternalText(s.title, 120);
    const cleanSummary = sanitizeUntrustedExternalText(s.summary, 360);
    rawSnippets.push({
      ...s,
      title: cleanTitle.sanitized,
      summary: cleanSummary.sanitized,
      injectionFlagged: cleanTitle.injectionDetected || cleanSummary.injectionDetected,
    });
  };

  // 1. Projects & Tasks
  if (sourceSet.has('projects') || sourceSet.has('tasks')) {
    const filteredProjects = params.projectId
      ? projects.filter((p) => p.id === params.projectId)
      : projects;
    const summary = buildFounderCommandSummary({
      projects: filteredProjects,
      tasks,
      milestones,
      studySessions,
      transactions,
      todayStr,
    });
    if (sourceSet.has('projects')) {
      for (const ep of summary.enrichedProjects.slice(0, 8)) {
        addSafe({
          id: `ctx-proj-${ep.project.id}`,
          source: 'projects',
          timestamp: ep.project.updated_at || nowIso,
          projectId: ep.project.id,
          freshness: 'live',
          permissionScope: 'owner_read',
          trustLevel: 'observed_fact',
          evidenceRef: `projects:${ep.project.id}`,
          title: `Project: ${ep.project.name} (${ep.health.status})`,
          summary: `${ep.metrics.openTasksCount} open tasks, ${ep.metrics.progress.percent}% progress. Next: ${ep.health.nextAction}`,
        });
      }
    }
    if (sourceSet.has('tasks')) {
      const openTasks = tasks.filter(
        (t) => t.status !== 'done' && (!params.projectId || t.project_id === params.projectId)
      );
      const overdueCount = openTasks.filter((t) => t.due_date && t.due_date < todayStr).length;
      const topTasks = openTasks
        .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))
        .slice(0, 6);
      addSafe({
        id: 'ctx-tasks-summary',
        source: 'tasks',
        timestamp: nowIso,
        projectId: params.projectId || null,
        freshness: 'live',
        permissionScope: 'owner_read',
        trustLevel: 'observed_fact',
        evidenceRef: `tasks:open=${openTasks.length}`,
        title: `Tasks: ${openTasks.length} open (${overdueCount} overdue)`,
        summary: topTasks.map((t) => `${t.title}${t.due_date ? ` [due ${t.due_date}]` : ''}`).join('; ') || 'No open tasks.',
      });
    }
  }

  // 2. GitHub & Deployments (cached integration metadata only)
  if (sourceSet.has('github') || sourceSet.has('deployments')) {
    let foundGh = false;
    let foundDep = false;
    const integrationStore = new ProjectIntegrationStore();
    for (const p of (params.projectId ? projects.filter((x) => x.id === params.projectId) : projects).slice(0, 6)) {
      const conns = await integrationStore.listMasked(params.userId, p.id).catch(() => []);
      for (const c of conns) {
        if (c.provider === 'github_repo' && sourceSet.has('github')) {
          foundGh = true;
          const snap = (c.cachedSnapshot || {}) as Record<string, unknown>;
          const failed = Number(snap.failedRunsCount ?? 0);
          addSafe({
            id: `ctx-gh-${c.id}`,
            source: 'github',
            timestamp: c.lastSyncedAt || c.updatedAt || nowIso,
            projectId: p.id,
            freshness: c.stale ? 'cached' : 'live',
            permissionScope: 'external_read',
            trustLevel: 'external_untrusted',
            evidenceRef: `github:${p.id}:${c.label}`,
            title: `GitHub (${p.name}): ${c.label}`,
            summary: `Status=${c.lastStatus}. Failed workflow runs: ${failed}. Open issues: ${Number(snap.openIssuesCount ?? 0)}.`,
          });
        }
        if (['vercel', 'render', 'supabase'].includes(c.provider) && sourceSet.has('deployments')) {
          foundDep = true;
          addSafe({
            id: `ctx-dep-${c.id}`,
            source: 'deployments',
            timestamp: c.lastSyncedAt || c.updatedAt || nowIso,
            projectId: p.id,
            freshness: c.stale ? 'cached' : 'live',
            permissionScope: 'external_read',
            trustLevel: 'external_untrusted',
            evidenceRef: `deploy:${c.provider}:${p.id}`,
            title: `${c.provider.toUpperCase()} (${p.name})`,
            summary: `Status=${c.lastStatus}${c.lastError ? ` · error: ${c.lastError}` : ''}`,
          });
        }
      }
    }
    if (sourceSet.has('github') && !foundGh) missingSources.push('github');
    if (sourceSet.has('deployments') && !foundDep) missingSources.push('deployments');
  }

  // 3. LeadSense status (never expose fake 0 when unconfigured)
  if (sourceSet.has('leadsense')) {
    const configured = Boolean(process.env.LEADSENSE_API_URL?.trim());
    if (!configured) {
      missingSources.push('leadsense');
    } else {
      addSafe({
        id: 'ctx-leadsense',
        source: 'leadsense',
        timestamp: nowIso,
        projectId: null,
        freshness: 'cached',
        permissionScope: 'external_read',
        trustLevel: 'external_untrusted',
        evidenceRef: 'leadsense:env',
        title: 'LeadSense Integration Configured',
        summary: 'Read-only LeadSense endpoint is configured. Query /api/leadsense for live pipeline metrics.',
      });
    }
  }

  // 4. Productivity Intelligence (aggregate only; zero raw private desktop labels in cloud mode!)
  if (sourceSet.has('productivity')) {
    const prod = buildProductivityCommandSnapshot({
      activityEvents: privacyMode === 'local_only' ? activityEvents : [],
      studySessions,
      tasks,
      projects,
      goals,
      milestones,
      calendarEvents,
      dailyStudyGoalMinutes: 180,
      timeZone: params.timeZone,
      todayStr,
      fromDate: weekAgo,
      toDate: todayStr,
    });
    addSafe({
      id: 'ctx-prod-7d',
      source: 'productivity',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `productivity:${weekAgo}..${todayStr}`,
      title: `Productivity (7d): ${prod.kpis.activeMinutes}m active`,
      summary: `${prod.kpis.focusedMinutes}m focused, ${prod.kpis.completedTasksCount} tasks completed, ${prod.kpis.contextSwitches.totalSwitches} context switches.`,
    });
  }

  // 5. Idea Incubator
  if (sourceSet.has('ideas') && startupIdeas.length > 0) {
    for (const idea of startupIdeas.slice(0, 5)) {
      addSafe({
        id: `ctx-idea-${idea.id}`,
        source: 'ideas',
        timestamp: idea.updated_at || nowIso,
        projectId: idea.converted_project_id,
        freshness: 'live',
        permissionScope: 'owner_read',
        trustLevel: 'observed_fact',
        evidenceRef: `startup_ideas:${idea.id}`,
        title: `Idea: ${idea.title} (${idea.stage})`,
        summary: idea.summary || idea.original_idea,
      });
    }
  }

  // 6. Study Center
  if (sourceSet.has('study')) {
    const dueRevs = revisions.filter((r) => r.status !== 'completed' && r.due_date <= todayStr).length;
    const todayMins = studySessions
      .filter((s) => s.status === 'completed' && formatLocalDate(new Date(s.started_at), params.timeZone) === todayStr)
      .reduce((acc, s) => acc + (s.actual_minutes || 0), 0);
    addSafe({
      id: 'ctx-study',
      source: 'study',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `study:${todayStr}`,
      title: `Study Center: ${todayMins}m today`,
      summary: `${dueRevs} revision(s) due today or overdue.`,
    });
  }

  // 7. Calendar
  if (sourceSet.has('calendar')) {
    const todayEvents = calendarEvents.filter(
      (c) => c.start_at && formatLocalDate(new Date(c.start_at), params.timeZone) === todayStr
    );
    addSafe({
      id: 'ctx-calendar',
      source: 'calendar',
      timestamp: nowIso,
      projectId: null,
      freshness: 'cached',
      permissionScope: 'external_read',
      trustLevel: 'external_untrusted',
      evidenceRef: `calendar:${todayStr}`,
      title: `Calendar: ${todayEvents.length} event(s) today`,
      summary: todayEvents.slice(0, 5).map((e) => e.summary).join('; ') || 'No Google Calendar events recorded today.',
    });
  }

  // 8. Finance (aggregate only — never triggers autonomous actions)
  if (sourceSet.has('finance') && transactions.length > 0) {
    const monthPrefix = todayStr.slice(0, 7);
    const monthTx = transactions.filter((t) => t.transaction_date?.startsWith(monthPrefix));
    const income = monthTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const expense = monthTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    addSafe({
      id: 'ctx-finance',
      source: 'finance',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `finance:${monthPrefix}`,
      title: `Finance (${monthPrefix})`,
      summary: `Recorded income ${income.toFixed(2)}, expense ${expense.toFixed(2)}, net ${(income - expense).toFixed(2)}.`,
    });
  }

  // 9. Content Studio (Startup Diaries)
  if (sourceSet.has('content') && contentItems.length > 0) {
    const upcoming = contentItems.filter((c) => c.stage !== 'published').slice(0, 4);
    addSafe({
      id: 'ctx-content',
      source: 'content',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `content_items:${upcoming.length}`,
      title: `Content Studio: ${upcoming.length} active item(s)`,
      summary: upcoming.map((c) => `${c.title} (${c.stage})`).join('; '),
    });
  }

  // 10. CRM / Follow-ups
  if (sourceSet.has('crm')) {
    const overdueFollowUps = contacts.filter(
      (c) => c.next_follow_up_date && c.next_follow_up_date <= todayStr
    ).length;
    addSafe({
      id: 'ctx-crm',
      source: 'crm',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `contacts:${contacts.length}`,
      title: `Network CRM: ${contacts.length} contact(s)`,
      summary: `${overdueFollowUps} follow-up(s) due or overdue; ${interactions.length} recorded interaction(s).`,
    });
  }

  // 11. Vault notes (matched to query when provided)
  if (sourceSet.has('vault') && notes.length > 0) {
    const matching = qLower
      ? notes.filter((n) => `${n.title} ${n.content}`.toLowerCase().includes(qLower)).slice(0, 3)
      : notes.slice(0, 2);
    for (const n of matching) {
      addSafe({
        id: `ctx-note-${n.id}`,
        source: 'vault',
        timestamp: n.updated_at || nowIso,
        projectId: n.project_id,
        freshness: 'live',
        permissionScope: 'owner_read',
        trustLevel: 'observed_fact',
        evidenceRef: `notes:${n.id}`,
        title: `Note: ${n.title}`,
        summary: n.content.slice(0, 200),
      });
    }
  }

  // 12. ARC Memory (explicitly tagged fact vs inference & sanitized!)
  const nowMs = Date.now();
  const activeMemories = memories.filter((m) => !m.expires_at || Date.parse(m.expires_at) > nowMs);
  if (sourceSet.has('memory')) {
    const rankedMem = qLower
      ? activeMemories.filter((m) => `${m.title} ${m.content}`.toLowerCase().includes(qLower))
      : activeMemories.filter((m) => m.pinned);
    for (const m of rankedMem.slice(0, 4)) {
      addSafe({
        id: `ctx-mem-${m.id}`,
        source: 'memory',
        timestamp: m.updated_at || nowIso,
        projectId: null,
        freshness: 'historical',
        permissionScope: 'owner_read',
        trustLevel: m.provenance_type === 'manual' ? 'observed_fact' : 'ai_inference',
        evidenceRef: `arc_memories:${m.id}`,
        title: `Memory (${m.category}): ${m.title}`,
        summary: m.content.slice(0, 220),
      });
    }
  }

  // 13. Approval history
  if (sourceSet.has('approvals')) {
    const pending = approvals.filter((a) => a.status === 'pending').length;
    addSafe({
      id: 'ctx-approvals',
      source: 'approvals',
      timestamp: nowIso,
      projectId: null,
      freshness: 'live',
      permissionScope: 'owner_read',
      trustLevel: 'observed_fact',
      evidenceRef: `agent_approvals:pending=${pending}`,
      title: `ARC Guard Approvals: ${pending} pending`,
      summary: `${approvals.length} total recorded approval(s). Sensitive external actions remain gated.`,
    });
  }

  // Enforce strict token budget
  const bounded: ContextSnippet[] = [];
  let usedTokens = 0;
  let truncated = false;
  for (const snippet of rawSnippets) {
    const cost = approxTokens(`${snippet.title}\n${snippet.summary}\n${snippet.evidenceRef}`);
    if (usedTokens + cost > tokenBudget) {
      truncated = true;
      break;
    }
    usedTokens += cost;
    bounded.push(snippet);
  }

  const memoryLinks = buildMemoryEntityLinks({
    memories: activeMemories,
    projects,
    ideas: startupIdeas,
    tasks,
    contacts,
    goals,
  });

  return {
    generatedAt: nowIso,
    todayStr,
    privacyMode,
    tokenBudget,
    approxTokensUsed: usedTokens,
    truncated,
    sourcesChecked: Array.from(sourceSet),
    snippets: bounded,
    missingSources,
    memoryLinks,
  };
}
