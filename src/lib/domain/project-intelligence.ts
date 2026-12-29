import type {
  Milestone,
  Project,
  ProjectStatus,
  StudySession,
  Task,
  Transaction,
} from '@/lib/types';
import {
  calculateProjectProgress,
  daysBetweenDateOnly,
  roundCurrency,
} from '@/lib/domain/calculations';

// ============================================================================
// WORKSPACE TEMPLATES & CONFIGURABLE SECTIONS
// ============================================================================

export type ProjectTemplateId =
  | 'saas_startup'
  | 'software_dev'
  | 'content_creation'
  | 'research'
  | 'personal'
  | 'custom';

export type ProjectWorkspaceSectionId =
  | 'overview'
  | 'roadmap'
  | 'engineering'
  | 'tasks'
  | 'milestones'
  | 'analytics'
  | 'business_metrics'
  | 'finance'
  | 'documents'
  | 'decisions'
  | 'activity'
  | 'ai_analyst'
  | 'integrations'
  | 'settings';

export interface ProjectTemplateDefinition {
  id: ProjectTemplateId;
  label: string;
  description: string;
  defaultSections: ProjectWorkspaceSectionId[];
}

export const PROJECT_WORKSPACE_TEMPLATES: Record<ProjectTemplateId, ProjectTemplateDefinition> = {
  saas_startup: {
    id: 'saas_startup',
    label: 'SaaS Startup',
    description: 'Full product, engineering, customer pipeline, finance, and AI analyst workspace.',
    defaultSections: [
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
    ],
  },
  software_dev: {
    id: 'software_dev',
    label: 'Software Dev',
    description: 'Engineering-focused workspace for codebases, milestones, tasks, and decisions.',
    defaultSections: [
      'overview',
      'roadmap',
      'engineering',
      'tasks',
      'milestones',
      'analytics',
      'documents',
      'decisions',
      'activity',
      'ai_analyst',
      'integrations',
      'settings',
    ],
  },
  content_creation: {
    id: 'content_creation',
    label: 'Content Creation',
    description: 'Editorial workflow for series, shoots, publishing milestones, and assets.',
    defaultSections: [
      'overview',
      'roadmap',
      'tasks',
      'milestones',
      'analytics',
      'documents',
      'decisions',
      'activity',
      'ai_analyst',
      'settings',
    ],
  },
  research: {
    id: 'research',
    label: 'Research',
    description: 'Structured exploration, experiments, notes, citations, and milestone review.',
    defaultSections: [
      'overview',
      'roadmap',
      'tasks',
      'milestones',
      'documents',
      'decisions',
      'activity',
      'ai_analyst',
      'settings',
    ],
  },
  personal: {
    id: 'personal',
    label: 'Personal Project',
    description: 'Lightweight tracker for personal initiatives, tasks, budgets, and goals.',
    defaultSections: [
      'overview',
      'tasks',
      'milestones',
      'finance',
      'documents',
      'activity',
      'settings',
    ],
  },
  custom: {
    id: 'custom',
    label: 'Custom Workspace',
    description: 'Configurable sections adapted to any project type.',
    defaultSections: [
      'overview',
      'roadmap',
      'tasks',
      'milestones',
      'documents',
      'decisions',
      'activity',
      'settings',
    ],
  },
};

export function inferProjectTemplate(project: Pick<Project, 'name' | 'category' | 'description'>): ProjectTemplateId {
  const hay = `${project.category} ${project.name} ${project.description}`.toLowerCase();
  if (/\b(content|podcast|youtube|video|diaries|creator|newsletter|media)\b/.test(hay)) {
    return 'content_creation';
  }
  if (/\b(leadsense|saas|startup|venture|b2b|crm|platform|marketplace)\b/.test(hay)) {
    return 'saas_startup';
  }
  if (/\b(software|app|api|agent|os|engineering|cli|dev|repo)\b/.test(hay)) {
    return 'software_dev';
  }
  if (/\b(research|paper|study|experiment|analysis|thesis)\b/.test(hay)) {
    return 'research';
  }
  if (/\b(personal|health|fitness|home|travel|life)\b/.test(hay)) {
    return 'personal';
  }
  return 'custom';
}

export const ALL_PROJECT_WORKSPACE_SECTIONS: Array<{
  id: ProjectWorkspaceSectionId;
  label: string;
  description: string;
}> = [
  { id: 'overview', label: 'Overview', description: 'Health, progress, deadline, and next task' },
  { id: 'roadmap', label: 'Roadmap', description: 'Grouped milestone timeline & due dates' },
  { id: 'engineering', label: 'Engineering', description: 'Repo link, CI/CD status, and technical blockers' },
  { id: 'tasks', label: 'Tasks', description: 'Project-scoped tasks & prioritization scores' },
  { id: 'milestones', label: 'Milestones', description: 'Milestone checklist & completion tracking' },
  { id: 'analytics', label: 'Analytics', description: 'Real task & recorded time charts' },
  { id: 'business_metrics', label: 'Business Metrics', description: 'LeadSense pipeline & linked CRM contacts' },
  { id: 'finance', label: 'Finance', description: 'Income, spend, net cashflow, and ledger' },
  { id: 'documents', label: 'Knowledge & Docs', description: 'Project documents, links, and Vault notes' },
  { id: 'decisions', label: 'Decision History', description: 'Timestamped decision log' },
  { id: 'activity', label: 'Activity Timeline', description: 'Chronological audit feed from real timestamps' },
  { id: 'ai_analyst', label: 'AI Analyst', description: 'Grounded Q&A backed by project records' },
  { id: 'integrations', label: 'Integrations', description: 'Connected and unconfigured data sources' },
  { id: 'settings', label: 'Settings', description: 'Template, section toggles, metadata, and delete' },
];

const VALID_TEMPLATE_IDS = new Set<string>(Object.keys(PROJECT_WORKSPACE_TEMPLATES));
const VALID_SECTION_IDS = new Set<string>(ALL_PROJECT_WORKSPACE_SECTIONS.map((s) => s.id));

export function resolveProjectTemplate(project: Pick<Project, 'name' | 'category' | 'description' | 'workspace_template'>): ProjectTemplateId {
  if (project.workspace_template && VALID_TEMPLATE_IDS.has(project.workspace_template)) {
    return project.workspace_template as ProjectTemplateId;
  }
  return inferProjectTemplate(project);
}

export function resolveProjectEnabledSections(
  project: Pick<Project, 'name' | 'category' | 'description' | 'workspace_template' | 'enabled_sections'>,
  templateId?: ProjectTemplateId
): ProjectWorkspaceSectionId[] {
  if (Array.isArray(project.enabled_sections) && project.enabled_sections.length > 0) {
    const valid = project.enabled_sections.filter((s): s is ProjectWorkspaceSectionId =>
      VALID_SECTION_IDS.has(s)
    );
    if (valid.length > 0) {
      // Ensure overview and settings remain reachable
      const set = new Set<ProjectWorkspaceSectionId>(valid);
      set.add('overview');
      set.add('settings');
      return ALL_PROJECT_WORKSPACE_SECTIONS.map((s) => s.id).filter((id) => set.has(id));
    }
  }
  return getEnabledSectionsForTemplate(templateId || resolveProjectTemplate(project));
}

export function getEnabledSectionsForTemplate(templateId: ProjectTemplateId): ProjectWorkspaceSectionId[] {
  return [...PROJECT_WORKSPACE_TEMPLATES[templateId].defaultSections];
}

// ============================================================================
// EXPLAINABLE PROJECT HEALTH ENGINE
// ============================================================================

export type ProjectHealthStatus =
  | 'needs_attention'
  | 'at_risk'
  | 'no_alerts'
  | 'insufficient_data'
  | 'on_hold'
  | 'completed';

export interface ProjectHealthEvidence {
  signal: string;
  detail: string;
  severity: 'critical' | 'warning' | 'info';
  sourceType: 'task' | 'milestone' | 'deadline' | 'blocker' | 'activity' | 'status';
  count?: number;
}

export interface ProjectHealthReport {
  status: ProjectHealthStatus;
  label: string;
  evidence: ProjectHealthEvidence[];
  nextAction: string;
  overdueTasksCount: number;
  overdueMilestonesCount: number;
  upcomingMilestonesCount: number;
  daysUntilDeadline: number | null;
  hasBlockerNote: boolean;
}

export const PROJECT_HEALTH_LABELS: Record<ProjectHealthStatus, string> = {
  needs_attention: 'Needs immediate attention',
  at_risk: 'At risk',
  no_alerts: 'No recorded alerts',
  insufficient_data: 'Insufficient data',
  on_hold: 'On hold',
  completed: 'Completed',
};

export function calculateProjectHealth(params: {
  project: Project;
  tasks: Task[];
  milestones: Milestone[];
  todayStr: string;
}): ProjectHealthReport {
  const { project, todayStr } = params;
  const projectTasks = params.tasks.filter((t) => t.project_id === project.id);
  const projectMilestones = params.milestones.filter((m) => m.project_id === project.id);
  const openTasks = projectTasks.filter((t) => t.status !== 'done');
  const overdueTasks = openTasks.filter((t) => Boolean(t.due_date && t.due_date < todayStr));
  const urgentOpenTasks = openTasks.filter((t) => t.priority === 'urgent');
  const openMilestones = projectMilestones.filter((m) => !m.completed);
  const overdueMilestones = openMilestones.filter((m) => Boolean(m.due_date && m.due_date < todayStr));
  const upcomingMilestones = openMilestones.filter((m) => {
    if (!m.due_date || m.due_date < todayStr) return false;
    return daysBetweenDateOnly(todayStr, m.due_date) <= 14;
  });
  const daysUntilDeadline = project.deadline ? daysBetweenDateOnly(todayStr, project.deadline) : null;
  const blockerText = (project.risks_blockers || '').trim();
  const hasBlockerNote = blockerText.length > 0;

  if (project.status === 'completed') {
    return {
      status: 'completed',
      label: PROJECT_HEALTH_LABELS.completed,
      evidence: [
        {
          signal: 'Status is completed',
          detail: `${projectTasks.filter((t) => t.status === 'done').length}/${projectTasks.length} tasks and ${projectMilestones.filter((m) => m.completed).length}/${projectMilestones.length} milestones completed.`,
          severity: 'info',
          sourceType: 'status',
        },
      ],
      nextAction: 'Archive completed workspace or capture retrospective learnings.',
      overdueTasksCount: overdueTasks.length,
      overdueMilestonesCount: overdueMilestones.length,
      upcomingMilestonesCount: upcomingMilestones.length,
      daysUntilDeadline,
      hasBlockerNote,
    };
  }

  if (project.status === 'on_hold' || project.status === 'archived') {
    return {
      status: 'on_hold',
      label: PROJECT_HEALTH_LABELS.on_hold,
      evidence: [
        {
          signal: `Project marked ${project.status.replace(/_/g, ' ')}`,
          detail: hasBlockerNote
            ? `Recorded note: ${blockerText.slice(0, 140)}`
            : `${openTasks.length} open task(s) remain paused.`,
          severity: 'info',
          sourceType: 'status',
        },
      ],
      nextAction: hasBlockerNote
        ? 'Review recorded blocker note before resuming.'
        : 'Confirm whether this workspace should resume or stay paused.',
      overdueTasksCount: overdueTasks.length,
      overdueMilestonesCount: overdueMilestones.length,
      upcomingMilestonesCount: upcomingMilestones.length,
      daysUntilDeadline,
      hasBlockerNote,
    };
  }

  const evidence: ProjectHealthEvidence[] = [];
  let hasCritical = false;
  let hasWarning = false;

  if (daysUntilDeadline !== null && daysUntilDeadline < 0) {
    hasCritical = true;
    evidence.push({
      signal: 'Project deadline passed',
      detail: `Target deadline ${project.deadline} is ${Math.abs(daysUntilDeadline)} day(s) overdue.`,
      severity: 'critical',
      sourceType: 'deadline',
    });
  } else if (daysUntilDeadline !== null && daysUntilDeadline <= 7 && (openTasks.length > 0 || openMilestones.length > 0)) {
    hasWarning = true;
    evidence.push({
      signal: 'Project deadline approaching',
      detail: `Due in ${daysUntilDeadline} day(s) (${project.deadline}) with ${openTasks.length} open task(s) and ${openMilestones.length} open milestone(s).`,
      severity: 'warning',
      sourceType: 'deadline',
    });
  }

  if (overdueMilestones.length > 0) {
    hasCritical = true;
    evidence.push({
      signal: 'Overdue milestone(s)',
      detail: `${overdueMilestones.length} incomplete milestone(s) past due date: ${overdueMilestones
        .slice(0, 2)
        .map((m) => m.title)
        .join(', ')}.`,
      severity: 'critical',
      sourceType: 'milestone',
      count: overdueMilestones.length,
    });
  }

  if (overdueTasks.length >= 2) {
    hasCritical = true;
    evidence.push({
      signal: 'Multiple overdue tasks',
      detail: `${overdueTasks.length} overdue tasks recorded (${overdueTasks
        .slice(0, 2)
        .map((t) => t.title)
        .join(', ')}).`,
      severity: 'critical',
      sourceType: 'task',
      count: overdueTasks.length,
    });
  } else if (overdueTasks.length === 1) {
    hasWarning = true;
    evidence.push({
      signal: 'Overdue task',
      detail: `"${overdueTasks[0].title}" was due ${overdueTasks[0].due_date}.`,
      severity: 'warning',
      sourceType: 'task',
      count: 1,
    });
  }

  if (hasBlockerNote) {
    hasWarning = true;
    evidence.push({
      signal: 'Recorded blocker',
      detail: blockerText.slice(0, 160),
      severity: 'warning',
      sourceType: 'blocker',
    });
  }

  if (urgentOpenTasks.length > 0) {
    hasWarning = true;
    evidence.push({
      signal: 'Urgent open work',
      detail: `${urgentOpenTasks.length} urgent task(s) awaiting completion.`,
      severity: 'warning',
      sourceType: 'task',
      count: urgentOpenTasks.length,
    });
  }

  // Inactivity signal when tasks/milestones exist and project hasn't updated in 14+ days
  const updatedDate = project.updated_at ? project.updated_at.slice(0, 10) : '';
  const daysSinceUpdate = updatedDate && /^\d{4}-\d{2}-\d{2}$/.test(updatedDate)
    ? daysBetweenDateOnly(updatedDate, todayStr)
    : null;
  if (daysSinceUpdate !== null && daysSinceUpdate >= 14 && openTasks.length > 0) {
    hasWarning = true;
    evidence.push({
      signal: 'Stale workspace activity',
      detail: `No project update recorded in ${daysSinceUpdate} day(s) while ${openTasks.length} task(s) remain open.`,
      severity: 'warning',
      sourceType: 'activity',
    });
  }

  // Determine explainable status
  if (hasCritical) {
    const nextAction = overdueMilestones[0]
      ? `Resolve or reschedule overdue milestone "${overdueMilestones[0].title}".`
      : overdueTasks[0]
        ? `Complete or reschedule overdue task "${overdueTasks[0].title}".`
        : `Review passed deadline (${project.deadline}) and re-baseline scope.`;
    return {
      status: 'needs_attention',
      label: PROJECT_HEALTH_LABELS.needs_attention,
      evidence,
      nextAction,
      overdueTasksCount: overdueTasks.length,
      overdueMilestonesCount: overdueMilestones.length,
      upcomingMilestonesCount: upcomingMilestones.length,
      daysUntilDeadline,
      hasBlockerNote,
    };
  }

  if (hasWarning) {
    const nextAction = overdueTasks[0]
      ? `Clear overdue task "${overdueTasks[0].title}".`
      : urgentOpenTasks[0]
        ? `Start urgent task "${urgentOpenTasks[0].title}".`
        : hasBlockerNote
          ? 'Document an unblocking step or clear the recorded blocker.'
          : upcomingMilestones[0]
            ? `Check progress toward upcoming milestone "${upcomingMilestones[0].title}".`
            : 'Log a progress update to keep this workspace active.';
    return {
      status: 'at_risk',
      label: PROJECT_HEALTH_LABELS.at_risk,
      evidence,
      nextAction,
      overdueTasksCount: overdueTasks.length,
      overdueMilestonesCount: overdueMilestones.length,
      upcomingMilestonesCount: upcomingMilestones.length,
      daysUntilDeadline,
      hasBlockerNote,
    };
  }

  // If no tasks, no milestones, and no deadline exist, honestly report insufficient data
  if (projectTasks.length === 0 && projectMilestones.length === 0 && !project.deadline) {
    return {
      status: 'insufficient_data',
      label: PROJECT_HEALTH_LABELS.insufficient_data,
      evidence: [
        {
          signal: 'No tracked deliverables yet',
          detail: 'Add at least one task, milestone, or target deadline to calculate health signals.',
          severity: 'info',
          sourceType: 'activity',
        },
      ],
      nextAction: 'Add a first milestone or link an active task to this workspace.',
      overdueTasksCount: 0,
      overdueMilestonesCount: 0,
      upcomingMilestonesCount: 0,
      daysUntilDeadline: null,
      hasBlockerNote,
    };
  }

  return {
    status: 'no_alerts',
    label: PROJECT_HEALTH_LABELS.no_alerts,
    evidence: [
      {
        signal: 'On track from recorded data',
        detail: `${openTasks.length} open task(s), ${openMilestones.length} open milestone(s), 0 overdue items, and no recorded blockers.`,
        severity: 'info',
        sourceType: 'status',
      },
    ],
    nextAction: openTasks[0]
      ? `Continue next open task "${openTasks[0].title}".`
      : upcomingMilestones[0]
        ? `Prepare for milestone "${upcomingMilestones[0].title}".`
        : 'Maintain steady review cadence.',
    overdueTasksCount: 0,
    overdueMilestonesCount: 0,
    upcomingMilestonesCount: upcomingMilestones.length,
    daysUntilDeadline,
    hasBlockerNote: false,
  };
}

// ============================================================================
// DETERMINISTIC NEXT-TASK PRIORITIZATION ENGINE
// ============================================================================

export interface PrioritizedTaskRecommendation {
  task: Task;
  projectName: string | null;
  score: number;
  isOverride: boolean;
  factors: {
    urgency: number;
    importance: number;
    impact: number;
    readiness: number;
    objectiveAlignment: number;
  };
  reasons: string[];
  explanation: string;
}

const BLOCKER_HINT_PATTERN = /\b(blocked|waiting on|awaiting|pending reply|dependent on|stuck on)\b/i;

export function prioritizeNextTasks(params: {
  tasks: Task[];
  projects: Project[];
  milestones: Milestone[];
  todayStr: string;
  availableMinutes?: number | null;
  overrideTaskId?: string | null;
  limit?: number;
}): PrioritizedTaskRecommendation[] {
  const { todayStr, availableMinutes = null, overrideTaskId = null, limit = 5 } = params;
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));
  const openMilestonesByProject = new Map<string, number>();
  for (const m of params.milestones) {
    if (!m.completed && m.project_id) {
      openMilestonesByProject.set(m.project_id, (openMilestonesByProject.get(m.project_id) || 0) + 1);
    }
  }

  const openTasks = params.tasks.filter((t) => t.status !== 'done');
  const scored: PrioritizedTaskRecommendation[] = openTasks.map((task) => {
    const reasons: string[] = [];
    const project = task.project_id ? projectMap.get(task.project_id) ?? null : null;

    // 1. Urgency (0..35)
    let urgency = 5;
    if (task.due_date) {
      const days = daysBetweenDateOnly(todayStr, task.due_date);
      if (days < 0) {
        urgency = 35;
        reasons.push(`Overdue by ${Math.abs(days)} day(s)`);
      } else if (days === 0) {
        urgency = 28;
        reasons.push('Due today');
      } else if (days <= 2) {
        urgency = 20;
        reasons.push(`Due in ${days} day(s)`);
      } else if (days <= 7) {
        urgency = 12;
      }
    }

    // 2. Importance (0..25)
    let importance = 8;
    if (task.priority === 'urgent') {
      importance = 25;
      reasons.push('Urgent priority');
    } else if (task.priority === 'high') {
      importance = 18;
      reasons.push('High priority');
    } else if (task.priority === 'medium') {
      importance = 10;
    } else {
      importance = 4;
    }
    if (task.is_top_three) {
      importance = Math.min(25, importance + 6);
      reasons.push('Pinned in Top 3');
    }

    // 3. Impact (0..20)
    let impact = 4;
    if (task.goal_id) {
      impact += 8;
      reasons.push('Linked to active goal');
    }
    if (project) {
      impact += 6;
      if ((openMilestonesByProject.get(project.id) || 0) > 0) {
        impact += 4;
        reasons.push(`Advances ${project.name} milestones`);
      }
      if (project.deadline) {
        const pDays = daysBetweenDateOnly(todayStr, project.deadline);
        if (pDays <= 7) {
          impact += 4;
          reasons.push(pDays < 0 ? `${project.name} deadline passed` : `${project.name} due in ${pDays}d`);
        }
      }
    }
    impact = Math.min(20, impact);

    // 4. Readiness & available time fit (-15..12)
    let readiness = 6;
    const isBlockedHint = BLOCKER_HINT_PATTERN.test(`${task.title} ${task.description || ''}`);
    if (isBlockedHint) {
      readiness -= 15;
      reasons.push('Flagged as waiting/blocked in description');
    }
    if (availableMinutes !== null && availableMinutes > 0 && task.estimated_minutes) {
      if (task.estimated_minutes <= availableMinutes) {
        readiness += 6;
        reasons.push(`Fits within ${availableMinutes}m available`);
      } else {
        readiness -= 8;
        reasons.push(`Needs ~${task.estimated_minutes}m (> ${availableMinutes}m available)`);
      }
    }

    // 5. Objective alignment (-12..10)
    let objectiveAlignment = 4;
    if (project) {
      if (project.status === 'active') {
        objectiveAlignment = 10;
      } else if (project.status === 'planning') {
        objectiveAlignment = 5;
      } else if (project.status === 'on_hold' || project.status === 'archived') {
        objectiveAlignment = -12;
        reasons.push(`Project is ${project.status.replace(/_/g, ' ')}`);
      }
    }
    if (task.status === 'in_progress') {
      objectiveAlignment += 4;
      reasons.push('Already in progress');
    }

    const total = Math.max(0, urgency + importance + impact + readiness + objectiveAlignment);
    const explanation =
      reasons.length > 0
        ? reasons.slice(0, 3).join(' · ')
        : 'Open task ordered by creation and readiness.';

    return {
      task,
      projectName: project?.name ?? null,
      score: total,
      isOverride: Boolean(overrideTaskId && task.id === overrideTaskId),
      factors: {
        urgency,
        importance,
        impact,
        readiness,
        objectiveAlignment,
      },
      reasons,
      explanation,
    };
  });

  scored.sort((a, b) => {
    if (a.isOverride !== b.isOverride) return a.isOverride ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return (a.task.due_date || '9999-99-99').localeCompare(b.task.due_date || '9999-99-99');
  });

  return scored.slice(0, limit);
}

// ============================================================================
// PROJECT-WISE RECORDED PRODUCTIVITY & FINANCE METRICS
// ============================================================================

export interface ProjectIntelligenceMetrics {
  progress: ReturnType<typeof calculateProjectProgress>;
  recordedTaskMinutes: number;
  recordedSessionMinutes: number;
  totalRecordedMinutes: number;
  totalIncome: number;
  totalExpense: number;
  netCashflow: number;
  openTasksCount: number;
  lastActivityAt: string | null;
}

export function calculateProjectMetrics(params: {
  project: Project;
  milestones: Milestone[];
  tasks: Task[];
  transactions: Transaction[];
  studySessions?: StudySession[];
}): ProjectIntelligenceMetrics {
  const { project } = params;
  const projectTasks = params.tasks.filter((t) => t.project_id === project.id);
  const projectTaskIds = new Set(projectTasks.map((t) => t.id));
  const projectTx = params.transactions.filter((t) => t.project_id === project.id);

  let totalIncome = 0;
  let totalExpense = 0;
  for (const tx of projectTx) {
    const amt = roundCurrency(Number(tx.amount || 0));
    if (tx.type === 'income') totalIncome = roundCurrency(totalIncome + amt);
    if (tx.type === 'expense') totalExpense = roundCurrency(totalExpense + amt);
  }

  const recordedTaskMinutes = projectTasks.reduce(
    (sum, t) => sum + Math.max(0, Number(t.actual_minutes || 0)),
    0
  );
  const recordedSessionMinutes = (params.studySessions || [])
    .filter((s) => s.status === 'completed' && s.task_id && projectTaskIds.has(s.task_id))
    .reduce((sum, s) => sum + Math.max(0, Number(s.actual_minutes || 0)), 0);

  const timestamps = [
    project.updated_at,
    ...projectTasks.map((t) => t.updated_at),
    ...params.milestones
      .filter((m) => m.project_id === project.id && m.completed_at)
      .map((m) => m.completed_at!),
  ].filter(Boolean);
  timestamps.sort((a, b) => b.localeCompare(a));

  return {
    progress: calculateProjectProgress(project, params.milestones, params.tasks),
    recordedTaskMinutes,
    recordedSessionMinutes,
    totalRecordedMinutes: recordedTaskMinutes + recordedSessionMinutes,
    totalIncome,
    totalExpense,
    netCashflow: roundCurrency(totalIncome - totalExpense),
    openTasksCount: projectTasks.filter((t) => t.status !== 'done').length,
    lastActivityAt: timestamps[0] || null,
  };
}

// ============================================================================
// FOUNDER COMMAND SUMMARY (O(N) Indexed Aggregation)
// ============================================================================

export interface EnrichedProjectIntelligence {
  project: Project;
  template: ProjectTemplateId;
  templateLabel: string;
  enabledSections: ProjectWorkspaceSectionId[];
  health: ProjectHealthReport;
  metrics: ProjectIntelligenceMetrics;
}

export interface FounderCommandSummary {
  totalActiveProjects: number;
  healthCounts: Record<ProjectHealthStatus, number>;
  attentionProjects: EnrichedProjectIntelligence[];
  upcomingMilestones: Array<{
    id: string;
    title: string;
    projectId: string | null;
    projectName: string | null;
    dueDate: string;
    daysRemaining: number;
    overdue: boolean;
  }>;
  overdueDeliverables: Array<{
    id: string;
    title: string;
    projectId: string | null;
    projectName: string | null;
    dueDate: string;
    priority: Task['priority'];
  }>;
  pendingBlockers: Array<{
    projectId: string;
    projectName: string;
    blocker: string;
  }>;
  totalRecordedProjectMinutes: number;
  totalProjectIncome: number;
  totalProjectExpense: number;
  topRecommendations: PrioritizedTaskRecommendation[];
}

export function buildFounderCommandSummary(params: {
  projects: Project[];
  milestones: Milestone[];
  tasks: Task[];
  transactions: Transaction[];
  studySessions?: StudySession[];
  todayStr: string;
  overrideTaskId?: string | null;
}): {
  enrichedProjects: EnrichedProjectIntelligence[];
  summary: FounderCommandSummary;
} {
  const { projects, milestones, tasks, transactions, studySessions = [], todayStr, overrideTaskId } = params;

  // Single-pass indexing to prevent repeated O(P * N) scanning
  const tasksByProject = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.project_id) continue;
    const arr = tasksByProject.get(t.project_id);
    if (arr) arr.push(t);
    else tasksByProject.set(t.project_id, [t]);
  }
  const milestonesByProject = new Map<string, Milestone[]>();
  for (const m of milestones) {
    if (!m.project_id) continue;
    const arr = milestonesByProject.get(m.project_id);
    if (arr) arr.push(m);
    else milestonesByProject.set(m.project_id, [m]);
  }
  const txByProject = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (!tx.project_id) continue;
    const arr = txByProject.get(tx.project_id);
    if (arr) arr.push(tx);
    else txByProject.set(tx.project_id, [tx]);
  }

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const healthCounts: Record<ProjectHealthStatus, number> = {
    needs_attention: 0,
    at_risk: 0,
    no_alerts: 0,
    insufficient_data: 0,
    on_hold: 0,
    completed: 0,
  };

  const enrichedProjects: EnrichedProjectIntelligence[] = projects.map((project) => {
    const pTasks = tasksByProject.get(project.id) || [];
    const pMilestones = milestonesByProject.get(project.id) || [];
    const pTx = txByProject.get(project.id) || [];
    const template = resolveProjectTemplate(project);
    const health = calculateProjectHealth({
      project,
      tasks: pTasks,
      milestones: pMilestones,
      todayStr,
    });
    const metrics = calculateProjectMetrics({
      project,
      milestones: pMilestones,
      tasks: pTasks,
      transactions: pTx,
      studySessions,
    });
    healthCounts[health.status] += 1;

    return {
      project,
      template,
      templateLabel: PROJECT_WORKSPACE_TEMPLATES[template].label,
      enabledSections: resolveProjectEnabledSections(project, template),
      health,
      metrics,
    };
  });

  const activeProjects = enrichedProjects.filter((e) => e.project.status !== 'archived' && e.project.status !== 'completed');
  const attentionProjects = activeProjects
    .filter((e) => e.health.status === 'needs_attention' || e.health.status === 'at_risk')
    .sort((a, b) => {
      const rank = (s: ProjectHealthStatus) => (s === 'needs_attention' ? 0 : 1);
      return rank(a.health.status) - rank(b.health.status);
    });

  const upcomingMilestones = milestones
    .filter((m) => !m.completed && Boolean(m.due_date))
    .map((m) => {
      const daysRemaining = daysBetweenDateOnly(todayStr, m.due_date!);
      return {
        id: m.id,
        title: m.title,
        projectId: m.project_id,
        projectName: m.project_id ? projectMap.get(m.project_id)?.name ?? null : null,
        dueDate: m.due_date!,
        daysRemaining,
        overdue: daysRemaining < 0,
      };
    })
    .filter((m) => m.daysRemaining <= 14)
    .sort((a, b) => a.daysRemaining - b.daysRemaining)
    .slice(0, 8);

  const overdueDeliverables = tasks
    .filter((t) => t.status !== 'done' && Boolean(t.due_date && t.due_date < todayStr))
    .map((t) => ({
      id: t.id,
      title: t.title,
      projectId: t.project_id,
      projectName: t.project_id ? projectMap.get(t.project_id)?.name ?? null : null,
      dueDate: t.due_date!,
      priority: t.priority,
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 8);

  const pendingBlockers = activeProjects
    .filter((e) => e.project.risks_blockers.trim().length > 0)
    .map((e) => ({
      projectId: e.project.id,
      projectName: e.project.name,
      blocker: e.project.risks_blockers.trim(),
    }));

  const totalRecordedProjectMinutes = enrichedProjects.reduce(
    (sum, e) => sum + e.metrics.totalRecordedMinutes,
    0
  );
  const totalProjectIncome = roundCurrency(
    enrichedProjects.reduce((sum, e) => sum + e.metrics.totalIncome, 0)
  );
  const totalProjectExpense = roundCurrency(
    enrichedProjects.reduce((sum, e) => sum + e.metrics.totalExpense, 0)
  );

  const topRecommendations = prioritizeNextTasks({
    tasks,
    projects,
    milestones,
    todayStr,
    overrideTaskId,
    limit: 5,
  });

  return {
    enrichedProjects,
    summary: {
      totalActiveProjects: activeProjects.length,
      healthCounts,
      attentionProjects,
      upcomingMilestones,
      overdueDeliverables,
      pendingBlockers,
      totalRecordedProjectMinutes,
      totalProjectIncome,
      totalProjectExpense,
      topRecommendations,
    },
  };
}

export function getAllowedProjectStatusLabel(status: ProjectStatus): string {
  return status.replace(/_/g, ' ');
}
