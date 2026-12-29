import { addDaysToDateOnly, formatLocalDate } from '@/lib/domain/calculations';
import { buildProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import { buildFounderCommandSummary } from '@/lib/domain/project-intelligence';
import type {
  ActivityEventRecord,
  ContentItem,
  Goal,
  GoogleCalendarEvent,
  Milestone,
  Project,
  StartupIdea,
  StudySession,
  Task,
  Transaction,
} from '@/lib/types';

export interface DailyPlanBlock {
  id: string;
  kind: 'fixed_calendar' | 'study_goal' | 'task' | 'content' | 'break';
  title: string;
  startMinute: number; // minutes from midnight (e.g. 540 = 09:00)
  endMinute: number;
  durationMinutes: number;
  projectId: string | null;
  projectName: string | null;
  taskId: string | null;
  rationale: string;
  fixed: boolean;
}

export interface DailyPlanPreview {
  date: string;
  availableMinutes: number;
  allocatedMinutes: number;
  fixedCalendarMinutes: number;
  remainingBufferMinutes: number;
  overCapacity: boolean;
  requiresApproval: true;
  blocks: DailyPlanBlock[];
  unscheduledTasks: Array<{ id: string; title: string; reason: string }>;
}

function fmtMin(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const min = m % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function formatPlanBlockTime(block: DailyPlanBlock): string {
  return `${fmtMin(block.startMinute)}–${fmtMin(block.endMinute)}`;
}

/**
 * Generates a realistic, capacity-bounded daily schedule preview.
 * Preserves fixed calendar commitments and NEVER allocates more time than available.
 */
function localMinutesFromMidnight(isoStr: string, timeZone: string): number {
  const dt = new Date(isoStr);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    return dt.getUTCHours() * 60 + dt.getUTCMinutes();
  }
}

export function buildDailyPlanPreview(params: {
  date: string;
  timeZone?: string;
  projects: Project[];
  tasks: Task[];
  calendarEvents: GoogleCalendarEvent[];
  contentItems: ContentItem[];
  dailyStudyGoalMinutes: number;
  workdayStartMinute?: number;
  workdayEndMinute?: number;
}): DailyPlanPreview {
  const tz = params.timeZone || 'UTC';
  const startDay = params.workdayStartMinute ?? 8 * 60; // 08:00
  const endDay = params.workdayEndMinute ?? 22 * 60; // 22:00
  const totalWindow = Math.max(60, endDay - startDay);
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));

  const blocks: DailyPlanBlock[] = [];
  const occupied: Array<[number, number]> = [];

  // 1. Preserve fixed calendar commitments first
  let fixedCalendarMinutes = 0;
  for (const ev of params.calendarEvents) {
    if (ev.is_all_day || !ev.start_at) continue;
    const evDate = formatLocalDate(new Date(ev.start_at), tz);
    if (evDate !== params.date) continue;
    const endIso = ev.end_at || new Date(Date.parse(ev.start_at) + 30 * 60_000).toISOString();
    const sMin = Math.max(startDay, localMinutesFromMidnight(ev.start_at, tz));
    const eMin = Math.min(endDay, localMinutesFromMidnight(endIso, tz));
    if (eMin <= sMin) continue;
    occupied.push([sMin, eMin]);
    fixedCalendarMinutes += eMin - sMin;
    blocks.push({
      id: `plan-cal-${ev.id}`,
      kind: 'fixed_calendar',
      title: ev.summary || 'Calendar Event',
      startMinute: sMin,
      endMinute: eMin,
      durationMinutes: eMin - sMin,
      projectId: null,
      projectName: null,
      taskId: null,
      rationale: 'Fixed Google Calendar commitment (preserved automatically).',
      fixed: true,
    });
  }

  // Helper to place a duration in the first open slot
  const placeSlot = (duration: number): [number, number] | null => {
    occupied.sort((a, b) => a[0] - b[0]);
    let cursor = startDay;
    for (const [os, oe] of occupied) {
      if (os - cursor >= duration) {
        const slot: [number, number] = [cursor, cursor + duration];
        occupied.push(slot);
        return slot;
      }
      if (oe > cursor) cursor = oe;
    }
    if (endDay - cursor >= duration) {
      const slot: [number, number] = [cursor, cursor + duration];
      occupied.push(slot);
      return slot;
    }
    return null;
  };

  let allocatedMinutes = fixedCalendarMinutes;

  // 2. Study block (capped realistically at remaining capacity minus 10% buffer)
  const cap = Math.floor(totalWindow * 0.9);
  const studyTarget = Math.min(params.dailyStudyGoalMinutes || 0, Math.max(0, cap - allocatedMinutes));
  if (studyTarget >= 25) {
    const chunk = Math.min(90, studyTarget);
    const slot = placeSlot(chunk);
    if (slot) {
      allocatedMinutes += chunk;
      blocks.push({
        id: 'plan-study-primary',
        kind: 'study_goal',
        title: `Deep Study Block (${chunk}m)`,
        startMinute: slot[0],
        endMinute: slot[1],
        durationMinutes: chunk,
        projectId: null,
        projectName: null,
        taskId: null,
        rationale: `Protects daily study goal (${params.dailyStudyGoalMinutes}m).`,
        fixed: false,
      });
      // Insert 15m recovery break
      const brk = placeSlot(15);
      if (brk) {
        allocatedMinutes += 15;
        blocks.push({
          id: 'plan-break-1',
          kind: 'break',
          title: 'Short Break',
          startMinute: brk[0],
          endMinute: brk[1],
          durationMinutes: 15,
          projectId: null,
          projectName: null,
          taskId: null,
          rationale: 'Recovery buffer between deep focus blocks.',
          fixed: false,
        });
      }
    }
  }

  // 3. Prioritize open tasks deterministically
  const prioRank = { urgent: 0, high: 1, medium: 2, low: 3 };
  const candidateTasks = params.tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const aOver = a.due_date && a.due_date < params.date ? 0 : a.due_date === params.date ? 1 : 2;
      const bOver = b.due_date && b.due_date < params.date ? 0 : b.due_date === params.date ? 1 : 2;
      if (aOver !== bOver) return aOver - bOver;
      const pa = prioRank[a.priority] ?? 2;
      const pb = prioRank[b.priority] ?? 2;
      if (pa !== pb) return pa - pb;
      return (a.due_date || '9999').localeCompare(b.due_date || '9999');
    });

  const unscheduledTasks: DailyPlanPreview['unscheduledTasks'] = [];
  for (const t of candidateTasks) {
    const dur = Math.min(90, Math.max(25, t.estimated_minutes || 45));
    if (allocatedMinutes + dur > cap) {
      unscheduledTasks.push({
        id: t.id,
        title: t.title,
        reason: 'Deferred to protect daily workload capacity and avoid overbooking.',
      });
      continue;
    }
    const slot = placeSlot(dur);
    if (!slot) {
      unscheduledTasks.push({
        id: t.id,
        title: t.title,
        reason: 'No contiguous open window left between commitments.',
      });
      continue;
    }
    allocatedMinutes += dur;
    const pName = t.project_id ? projectMap.get(t.project_id)?.name || null : null;
    blocks.push({
      id: `plan-task-${t.id}`,
      kind: 'task',
      title: t.title,
      startMinute: slot[0],
      endMinute: slot[1],
      durationMinutes: dur,
      projectId: t.project_id,
      projectName: pName,
      taskId: t.id,
      rationale:
        t.due_date && t.due_date < params.date
          ? `Overdue (${t.due_date}) · ${t.priority} priority.`
          : `${t.priority} priority${t.due_date === params.date ? ' · due today' : ''}${pName ? ` · ${pName}` : ''}.`,
      fixed: false,
    });
  }

  blocks.sort((a, b) => a.startMinute - b.startMinute);

  return {
    date: params.date,
    availableMinutes: totalWindow,
    allocatedMinutes,
    fixedCalendarMinutes,
    remainingBufferMinutes: Math.max(0, totalWindow - allocatedMinutes),
    overCapacity: allocatedMinutes > totalWindow,
    requiresApproval: true,
    blocks,
    unscheduledTasks: unscheduledTasks.slice(0, 10),
  };
}

export interface FounderIntelligenceReport {
  period: 'weekly' | 'monthly';
  from: string;
  to: string;
  generatedAt: string;
  dataSources: string[];
  missingInformation: string[];
  projectsSummary: {
    totalActive: number;
    needsAttention: number;
    atRisk: number;
    topProjects: Array<{ name: string; health: string; progressPercent: number; openTasks: number }>;
  };
  productivitySummary: {
    activeMinutes: number;
    focusedMinutes: number;
    completedTasks: number;
    contextSwitches: number;
  };
  ideasSummary: {
    total: number;
    validating: number;
    converted: number;
  };
  contentSummary: {
    inPipeline: number;
    publishedInPeriod: number;
  };
  studySummary: {
    completedMinutes: number;
    sessionsCount: number;
  };
  financeSummary: {
    income: number;
    expense: number;
    net: number;
  };
  majorRisks: string[];
  recommendations: string[];
  csv: string;
  markdown: string;
}

export function buildFounderIntelligenceReport(params: {
  period: 'weekly' | 'monthly';
  todayStr: string;
  timeZone: string;
  dailyStudyGoalMinutes: number;
  projects: Project[];
  tasks: Task[];
  milestones: Milestone[];
  goals: Goal[];
  studySessions: StudySession[];
  transactions: Transaction[];
  contentItems: ContentItem[];
  startupIdeas: StartupIdea[];
  activityEvents?: ActivityEventRecord[];
  leadSenseConfigured: boolean;
  nowIso?: string;
}): FounderIntelligenceReport {
  const daysBack = params.period === 'monthly' ? 29 : 6;
  const from = addDaysToDateOnly(params.todayStr, -daysBack);
  const to = params.todayStr;
  const nowIso = params.nowIso || new Date().toISOString();

  const founder = buildFounderCommandSummary({
    projects: params.projects,
    tasks: params.tasks,
    milestones: params.milestones,
    studySessions: params.studySessions,
    transactions: params.transactions,
    todayStr: params.todayStr,
  });

  const prod = buildProductivityCommandSnapshot({
    activityEvents: params.activityEvents || [],
    studySessions: params.studySessions,
    tasks: params.tasks,
    projects: params.projects,
    goals: params.goals,
    milestones: params.milestones,
    calendarEvents: [],
    dailyStudyGoalMinutes: params.dailyStudyGoalMinutes,
    timeZone: params.timeZone,
    todayStr: params.todayStr,
    fromDate: from,
    toDate: to,
  });

  const periodSessions = params.studySessions.filter((s) => {
    if (s.status !== 'completed') return false;
    const d = formatLocalDate(new Date(s.started_at), params.timeZone);
    return d >= from && d <= to;
  });
  const studyMinutes = periodSessions.reduce((s, x) => s + (x.actual_minutes || 0), 0);

  const periodTx = params.transactions.filter(
    (t) => t.transaction_date && t.transaction_date >= from && t.transaction_date <= to
  );
  const income = periodTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const expense = periodTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);

  const publishedInPeriod = params.contentItems.filter((c) => {
    if (c.stage !== 'published') return false;
    const d = formatLocalDate(new Date(c.updated_at), params.timeZone);
    return d >= from && d <= to;
  }).length;

  const missingInformation: string[] = [];
  if (!params.leadSenseConfigured) missingInformation.push('LeadSense API unconfigured (pipeline metrics unavailable).');
  if (params.studySessions.length === 0) missingInformation.push('No logged study/focus sessions recorded.');
  if (periodTx.length === 0) missingInformation.push(`No financial transactions recorded in ${from}..${to}.`);

  const majorRisks: string[] = [];
  for (const p of founder.enrichedProjects) {
    if (p.health.status === 'needs_attention' || p.health.status === 'at_risk') {
      majorRisks.push(`${p.project.name} (${p.health.status}): ${p.health.nextAction}`);
    }
  }
  if (prod.neglectedProjects.length > 0) {
    majorRisks.push(`${prod.neglectedProjects.length} active project(s) inactive for 7+ days.`);
  }

  const activeProjectsCount = founder.summary.totalActiveProjects;
  const needsAttentionCount = founder.summary.healthCounts.needs_attention;
  const recommendations = [
    ...founder.summary.topRecommendations.slice(0, 2).map((nt) => `Priority task: ${nt.task.title} (${nt.explanation})`),
    ...prod.scheduleRecommendations.slice(0, 2).map((r) => `Suggested block: ${r.title} (${r.durationMinutes}m)`),
  ];

  const dataSources = [
    'projects',
    'tasks',
    'milestones',
    'study_sessions',
    'transactions',
    'content_items',
    'startup_ideas',
    ...(params.leadSenseConfigured ? ['leadsense'] : []),
  ];

  const csvRows = [
    ['Section', 'Metric', 'Value'].join(','),
    ['Projects', 'Active', String(activeProjectsCount)].join(','),
    ['Projects', 'Needs Attention', String(needsAttentionCount)].join(','),
    ['Productivity', 'Active Minutes', String(prod.kpis.activeMinutes)].join(','),
    ['Productivity', 'Focused Minutes', String(prod.kpis.focusedMinutes)].join(','),
    ['Productivity', 'Completed Tasks', String(prod.kpis.completedTasksCount)].join(','),
    ['Study', 'Completed Minutes', String(studyMinutes)].join(','),
    ['Finance', 'Income', income.toFixed(2)].join(','),
    ['Finance', 'Expense', expense.toFixed(2)].join(','),
    ['Ideas', 'Total', String(params.startupIdeas.length)].join(','),
    ['Content', 'Published In Period', String(publishedInPeriod)].join(','),
  ];

  const markdown = [
    `# ARC Founder Intelligence Report (${params.period.toUpperCase()})`,
    `**Period:** ${from} to ${to}  `,
    `**Generated:** ${nowIso}`,
    '',
    '## Executive Summary',
    `- Active projects: **${activeProjectsCount}** (${needsAttentionCount} needing attention)`,
    `- Productivity: **${prod.kpis.activeMinutes}m** active · **${prod.kpis.focusedMinutes}m** focused · **${prod.kpis.completedTasksCount}** tasks done`,
    `- Study Center: **${studyMinutes}m** across ${periodSessions.length} completed session(s)`,
    `- Content Studio: **${publishedInPeriod}** published · ${params.contentItems.filter((c) => c.stage !== 'published').length} in pipeline`,
    `- Idea Incubator: **${params.startupIdeas.length}** ideas (${params.startupIdeas.filter((i) => i.stage === 'validation').length} validating)`,
    `- Finance recorded: Income **${income.toFixed(2)}** · Expense **${expense.toFixed(2)}** · Net **${(income - expense).toFixed(2)}**`,
    '',
    '## Major Risks',
    ...(majorRisks.length > 0 ? majorRisks.map((r) => `- ${r}`) : ['- No critical project risks recorded.']),
    '',
    '## Strategic Recommendations',
    ...(recommendations.length > 0 ? recommendations.map((r) => `- ${r}`) : ['- Keep executing your current priorities.']),
    '',
    '## Data Sources & Missing Information',
    `- Sources: ${dataSources.join(', ')}`,
    ...(missingInformation.length > 0 ? missingInformation.map((m) => `- Missing: ${m}`) : ['- All core modules returned records.']),
  ].join('\n');

  return {
    period: params.period,
    from,
    to,
    generatedAt: nowIso,
    dataSources,
    missingInformation,
    projectsSummary: {
      totalActive: activeProjectsCount,
      needsAttention: needsAttentionCount,
      atRisk: founder.summary.healthCounts.at_risk,
      topProjects: founder.enrichedProjects.slice(0, 6).map((p) => ({
        name: p.project.name,
        health: p.health.status,
        progressPercent: p.metrics.progress.percent,
        openTasks: p.metrics.openTasksCount,
      })),
    },
    productivitySummary: {
      activeMinutes: prod.kpis.activeMinutes,
      focusedMinutes: prod.kpis.focusedMinutes,
      completedTasks: prod.kpis.completedTasksCount,
      contextSwitches: prod.kpis.contextSwitches.totalSwitches,
    },
    ideasSummary: {
      total: params.startupIdeas.length,
      validating: params.startupIdeas.filter((i) => i.stage === 'validation').length,
      converted: params.startupIdeas.filter((i) => i.stage === 'converted').length,
    },
    contentSummary: {
      inPipeline: params.contentItems.filter((c) => c.stage !== 'published').length,
      publishedInPeriod,
    },
    studySummary: {
      completedMinutes: studyMinutes,
      sessionsCount: periodSessions.length,
    },
    financeSummary: {
      income,
      expense,
      net: income - expense,
    },
    majorRisks,
    recommendations,
    csv: csvRows.join('\n'),
    markdown,
  };
}
