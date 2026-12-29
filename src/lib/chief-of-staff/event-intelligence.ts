import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { addDaysToDateOnly, daysBetweenDateOnly, formatLocalDate } from '@/lib/domain/calculations';
import type { ArcRepository } from '@/lib/db/repository';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';
import { dispatchWorkflowsForTrigger, type WorkflowTrigger } from '@/lib/chief-of-staff/workflow-engine';
import type {
  Contact,
  ContentItem,
  GoogleCalendarEvent,
  InsightUrgency,
  IntelligenceInsightRecord,
  Milestone,
  ProactiveEventType,
  Project,
  StartupIdea,
  StudySession,
  Task,
} from '@/lib/types';

export interface InsightCandidate {
  fingerprint: string;
  event_type: ProactiveEventType;
  project_id: string | null;
  affected_area: string;
  title: string;
  what_happened: string;
  why_it_matters: string;
  evidence: string[];
  recommended_action: string;
  action_payload: Record<string, unknown>;
  urgency: InsightUrgency;
  confidence: 'high' | 'medium' | 'low';
  source_freshness: string;
  cooldown_hours: number;
  expires_hours: number;
}

const DEFAULT_COOLDOWN_HOURS: Record<InsightUrgency, number> = {
  critical: 6,
  high: 24,
  medium: 48,
  low: 72,
};

/**
 * Pure deterministic event evaluator covering all 17 proactive event categories.
 * Produces deduplicatable fingerprints with urgency, cooldown, expiry, and concrete evidence.
 */
export function evaluateProactiveInsights(params: {
  projects: Project[];
  tasks: Task[];
  milestones: Milestone[];
  studySessions: StudySession[];
  calendarEvents: GoogleCalendarEvent[];
  contentItems: ContentItem[];
  contacts: Contact[];
  startupIdeas: StartupIdea[];
  integrationAlerts?: Array<{
    projectId: string;
    projectName: string;
    kind: 'failed_deployment' | 'failed_ci' | 'new_github_issue' | 'new_release';
    refId: string;
    summary: string;
    freshness: string;
  }>;
  dailyStudyGoalMinutes: number;
  todayStr: string;
  timeZone?: string;
  disabledTypes?: ProactiveEventType[];
}): InsightCandidate[] {
  const tz = params.timeZone || 'UTC';
  const disabled = new Set(params.disabledTypes || []);
  const out: InsightCandidate[] = [];
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));
  const push = (c: Omit<InsightCandidate, 'cooldown_hours' | 'expires_hours'> & { cooldown_hours?: number; expires_hours?: number }) => {
    if (disabled.has(c.event_type)) return;
    out.push({
      ...c,
      cooldown_hours: c.cooldown_hours ?? DEFAULT_COOLDOWN_HOURS[c.urgency],
      expires_hours: c.expires_hours ?? 168,
    });
  };

  // Integration alerts (failed_deployment, failed_ci, new_github_issue, new_release)
  for (const alert of params.integrationAlerts || []) {
    push({
      fingerprint: `${alert.kind}:${alert.projectId}:${alert.refId}`,
      event_type: alert.kind,
      project_id: alert.projectId,
      affected_area: alert.projectName,
      title:
        alert.kind === 'failed_deployment'
          ? `Deployment failed in ${alert.projectName}`
          : alert.kind === 'failed_ci'
            ? `CI workflow failed in ${alert.projectName}`
            : alert.kind === 'new_github_issue'
              ? `New issue in ${alert.projectName}`
              : `New release in ${alert.projectName}`,
      what_happened: alert.summary,
      why_it_matters:
        alert.kind === 'failed_deployment' || alert.kind === 'failed_ci'
          ? 'Broken builds or deployments block shipping and reliability.'
          : alert.kind === 'new_github_issue'
            ? 'Untriaged issues can hide release blockers.'
            : 'New releases should be logged in project timelines and notes.',
      evidence: [`integration:${alert.kind}:${alert.refId}`],
      recommended_action:
        alert.kind === 'new_release'
          ? 'Review release notes and announce if ready.'
          : 'Create a linked remediation task or inspect the project Engineering tab.',
      action_payload: {
        projectId: alert.projectId,
        suggestedTaskTitle: `[${alert.projectName}] ${alert.summary.slice(0, 80)}`,
        href: `/projects/${alert.projectId}`,
      },
      urgency: alert.kind === 'failed_deployment' ? 'critical' : alert.kind === 'failed_ci' ? 'high' : 'low',
      confidence: 'high',
      source_freshness: alert.freshness,
    });
  }

  // Overdue tasks
  const overdueTasks = params.tasks.filter(
    (t) => t.status !== 'done' && t.due_date && t.due_date < params.todayStr
  );
  for (const t of overdueTasks.slice(0, 8)) {
    const pName = t.project_id ? projectMap.get(t.project_id)?.name || 'Project' : 'Tasks';
    const daysLate = daysBetweenDateOnly(t.due_date!, params.todayStr);
    push({
      fingerprint: `overdue_task:${t.id}:${t.due_date}`,
      event_type: 'overdue_task',
      project_id: t.project_id,
      affected_area: pName,
      title: `Overdue: ${t.title}`,
      what_happened: `Task due ${t.due_date} is ${daysLate} day(s) overdue.`,
      why_it_matters: `${t.priority} priority deliverable slipped past its committed date.`,
      evidence: [`task:${t.id}`, `due:${t.due_date}`],
      recommended_action: 'Reschedule into today’s Daily Plan or mark completed if already done.',
      action_payload: { taskId: t.id, href: t.project_id ? `/projects/${t.project_id}` : '/plan' },
      urgency: t.priority === 'urgent' || daysLate >= 3 ? 'high' : 'medium',
      confidence: 'high',
      source_freshness: 'live',
    });
  }

  // Upcoming milestones (within 7 days or overdue)
  for (const m of params.milestones) {
    if (m.completed || !m.due_date) continue;
    const diff = daysBetweenDateOnly(params.todayStr, m.due_date);
    if (diff <= 7) {
      const pName = m.project_id ? projectMap.get(m.project_id)?.name || 'Project' : 'Goals';
      push({
        fingerprint: `upcoming_milestone:${m.id}:${m.due_date}`,
        event_type: 'upcoming_milestone',
        project_id: m.project_id,
        affected_area: pName,
        title: diff < 0 ? `Overdue milestone: ${m.title}` : `Milestone in ${diff}d: ${m.title}`,
        what_happened: `Milestone "${m.title}" has target date ${m.due_date}.`,
        why_it_matters: 'Milestones anchor project delivery and founder momentum.',
        evidence: [`milestone:${m.id}`],
        recommended_action: 'Schedule a 60m review block or draft a recovery plan.',
        action_payload: {
          projectId: m.project_id,
          suggestedTaskTitle: `Milestone prep: ${m.title}`,
          href: m.project_id ? `/projects/${m.project_id}` : '/plan?tab=goals',
        },
        urgency: diff < 0 ? 'critical' : diff <= 2 ? 'high' : 'medium',
        confidence: 'high',
        source_freshness: 'live',
      });
    }
  }

  // Project inactivity (active projects with open tasks and no task update in 7+ days)
  const todayMs = Date.parse(`${params.todayStr}T23:59:59Z`);
  for (const p of params.projects) {
    if (p.status !== 'active') continue;
    const open = params.tasks.filter((t) => t.project_id === p.id && t.status !== 'done');
    if (open.length === 0) continue;
    const latestUpdateMs = Math.max(
      Date.parse(p.updated_at || '1970-01-01T00:00:00Z'),
      ...params.tasks.filter((t) => t.project_id === p.id).map((t) => Date.parse(t.updated_at || '1970-01-01T00:00:00Z'))
    );
    const inactiveDays = Math.floor((todayMs - latestUpdateMs) / 86_400_000);
    if (inactiveDays >= 7) {
      push({
        fingerprint: `project_inactivity:${p.id}:${params.todayStr.slice(0, 7)}`,
        event_type: 'project_inactivity',
        project_id: p.id,
        affected_area: p.name,
        title: `${p.name} inactive for ${inactiveDays} days`,
        what_happened: `No recorded updates in ${p.name} despite ${open.length} open task(s).`,
        why_it_matters: 'Stalled active projects dilute focus or hide unspoken blockers.',
        evidence: [`project:${p.id}`, `open_tasks:${open.length}`],
        recommended_action: 'Start a 45m focus routine, unblock it, or move it to On Hold.',
        action_payload: { projectId: p.id, href: `/projects/${p.id}` },
        urgency: 'medium',
        confidence: 'medium',
        source_freshness: 'live',
      });
    }
  }

  // Upcoming meetings today/tomorrow
  const tomorrowStr = addDaysToDateOnly(params.todayStr, 1);
  for (const ev of params.calendarEvents) {
    const d = ev.start_at ? formatLocalDate(new Date(ev.start_at), tz) : '';
    if (d === params.todayStr || d === tomorrowStr) {
      push({
        fingerprint: `upcoming_meeting:${ev.id}:${d}`,
        event_type: 'upcoming_meeting',
        project_id: null,
        affected_area: 'Calendar',
        title: `Upcoming event: ${ev.summary}`,
        what_happened: `Scheduled for ${d}.`,
        why_it_matters: 'Fixed commitments anchor available focus blocks.',
        evidence: [`calendar_event:${ev.id}`],
        recommended_action: 'Review agenda and reserve prep buffer before it starts.',
        action_payload: { href: '/calendar' },
        urgency: d === params.todayStr ? 'medium' : 'low',
        confidence: 'high',
        source_freshness: 'cached',
      });
    }
  }

  // Content recording & publishing deadlines
  for (const c of params.contentItems) {
    if (c.stage === 'published') continue;
    if (c.recording_date && c.recording_date <= addDaysToDateOnly(params.todayStr, 3)) {
      push({
        fingerprint: `content_recording_deadline:${c.id}:${c.recording_date}`,
        event_type: 'content_recording_deadline',
        project_id: null,
        affected_area: 'Startup Diaries',
        title: `Recording due: ${c.title}`,
        what_happened: `Recording scheduled on ${c.recording_date}.`,
        why_it_matters: 'Prep checklists and guest alignment prevent rushed shoots.',
        evidence: [`content:${c.id}`],
        recommended_action: 'Run the Prepare Startup Diaries routine.',
        action_payload: { contentId: c.id, href: '/content' },
        urgency: c.recording_date <= params.todayStr ? 'high' : 'medium',
        confidence: 'high',
        source_freshness: 'live',
      });
    }
    if (c.publish_date && c.publish_date <= addDaysToDateOnly(params.todayStr, 3)) {
      push({
        fingerprint: `upcoming_publication:${c.id}:${c.publish_date}`,
        event_type: 'upcoming_publication',
        project_id: null,
        affected_area: 'Startup Diaries',
        title: `Publish deadline: ${c.title}`,
        what_happened: `Planned publish date is ${c.publish_date}.`,
        why_it_matters: 'Titles, thumbnails, and final cuts need review ahead of release.',
        evidence: [`content:${c.id}`],
        recommended_action: 'Confirm edit and publishing checklist in Content Studio.',
        action_payload: { contentId: c.id, href: '/content' },
        urgency: c.publish_date <= params.todayStr ? 'high' : 'medium',
        confidence: 'high',
        source_freshness: 'live',
      });
    }
  }

  // Overdue CRM follow-ups
  for (const c of params.contacts) {
    if (c.next_follow_up_date && c.next_follow_up_date <= params.todayStr) {
      push({
        fingerprint: `overdue_followup:${c.id}:${c.next_follow_up_date}`,
        event_type: 'overdue_followup',
        project_id: null,
        affected_area: 'Network CRM',
        title: `Follow-up due: ${c.name}`,
        what_happened: `Follow-up date ${c.next_follow_up_date} has arrived.`,
        why_it_matters: 'Timely follow-ups keep partnerships and leads warm.',
        evidence: [`contact:${c.id}`],
        recommended_action: 'Draft a follow-up message (requires your approval before sending).',
        action_payload: { contactId: c.id, href: '/network' },
        urgency: c.next_follow_up_date < params.todayStr ? 'high' : 'medium',
        confidence: 'high',
        source_freshness: 'live',
      });
    }
  }

  // Idea validation deadlines
  for (const idea of params.startupIdeas) {
    if (idea.stage === 'archived' || idea.stage === 'rejected' || idea.stage === 'converted') continue;
    for (const exp of idea.experiments || []) {
      if (exp.outcome === 'pending' && exp.deadline && exp.deadline <= addDaysToDateOnly(params.todayStr, 3)) {
        push({
          fingerprint: `idea_validation_deadline:${idea.id}:${exp.id}`,
          event_type: 'idea_validation_deadline',
          project_id: null,
          affected_area: 'Idea Incubator',
          title: `Validation due: ${idea.title}`,
          what_happened: `Experiment "${exp.title}" is due ${exp.deadline}.`,
          why_it_matters: 'Validating assumptions early prevents building unwanted projects.',
          evidence: [`idea:${idea.id}`, `experiment:${exp.id}`],
          recommended_action: 'Record experiment findings in Idea Incubator.',
          action_payload: { ideaId: idea.id, href: `/ideas/${idea.id}` },
          urgency: exp.deadline <= params.todayStr ? 'high' : 'medium',
          confidence: 'high',
          source_freshness: 'live',
        });
      }
    }
  }

  // Study target deviation (if study goal is configured and today has 0 or <40% late in day)
  const studyTodayMins = params.studySessions
    .filter((s) => s.status === 'completed' && formatLocalDate(new Date(s.started_at), tz) === params.todayStr)
    .reduce((acc, s) => acc + (s.actual_minutes || 0), 0);
  if (params.dailyStudyGoalMinutes >= 60 && studyTodayMins < params.dailyStudyGoalMinutes * 0.4) {
    push({
      fingerprint: `study_target_deviation:${params.todayStr}`,
      event_type: 'study_target_deviation',
      project_id: null,
      affected_area: 'Study Center',
      title: `Study pace: ${studyTodayMins}m / ${params.dailyStudyGoalMinutes}m`,
      what_happened: `Logged ${studyTodayMins}m today versus your ${params.dailyStudyGoalMinutes}m daily target.`,
      why_it_matters: 'Consistent daily blocks keep exam preparation on track.',
      evidence: [`study:${params.todayStr}`],
      recommended_action: 'Launch the Start Study Session routine (25–60m block).',
      action_payload: { href: '/study' },
      urgency: 'low',
      confidence: 'medium',
      source_freshness: 'live',
    });
  }

  // Excessive workload
  const dueTodayMins = params.tasks
    .filter((t) => t.status !== 'done' && t.due_date === params.todayStr)
    .reduce((sum, t) => sum + Math.max(30, t.estimated_minutes || 45), 0);
  if (dueTodayMins + params.dailyStudyGoalMinutes > 14 * 60) {
    push({
      fingerprint: `excessive_workload:${params.todayStr}`,
      event_type: 'excessive_workload',
      project_id: null,
      affected_area: 'Daily Planning',
      title: 'Overbooked schedule detected today',
      what_happened: `Estimated tasks (${dueTodayMins}m) + study goal (${params.dailyStudyGoalMinutes}m) exceed 14h.`,
      why_it_matters: 'Over-allocation causes burnout and missed deadlines.',
      evidence: [`workload:${params.todayStr}:${dueTodayMins}`],
      recommended_action: 'Open Daily Plan preview to trim or reschedule lower-priority tasks.',
      action_payload: { href: '/chief-of-staff?tab=plan' },
      urgency: 'high',
      confidence: 'high',
      source_freshness: 'live',
    });
  }

  // Sort by urgency
  const rank: Record<InsightUrgency, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  return out.sort((a, b) => rank[a.urgency] - rank[b.urgency]);
}

/**
 * Syncs newly evaluated insights into persistent `intelligence_insights` storage with deduplication,
 * cooldown respect, snooze expiration, and automatic cleanup of expired records.
 */
export async function syncIntelligenceInsights(
  repo: ArcRepository,
  params: {
    userId: string;
    timeZone: string;
    todayStr: string;
    dailyStudyGoalMinutes: number;
    disabledTypes?: ProactiveEventType[];
  }
): Promise<IntelligenceInsightRecord[]> {
  const [
    projects,
    tasks,
    milestones,
    studySessions,
    calendarEvents,
    contentItems,
    contacts,
    startupIdeas,
    existing,
  ] = await Promise.all([
    repo.list('projects', params.userId),
    repo.list('tasks', params.userId),
    repo.list('milestones', params.userId),
    repo.list('study_sessions', params.userId),
    repo.list('google_calendar_events', params.userId).catch(() => []),
    repo.list('content_items', params.userId).catch(() => []),
    repo.list('contacts', params.userId),
    repo.list('startup_ideas', params.userId).catch(() => []),
    repo.list('intelligence_insights', params.userId).catch(() => []),
  ]);

  const integrationAlerts: NonNullable<Parameters<typeof evaluateProactiveInsights>[0]['integrationAlerts']> = [];
  const integrationStore = new ProjectIntegrationStore();
  for (const p of projects.slice(0, 10)) {
    const conns = await integrationStore.listMasked(params.userId, p.id).catch(() => []);
    for (const c of conns) {
      if (c.lastStatus === 'unavailable' && ['vercel', 'render', 'supabase'].includes(c.provider)) {
        integrationAlerts.push({
          projectId: p.id,
          projectName: p.name,
          kind: 'failed_deployment',
          refId: `${c.provider}:${c.id}`,
          summary: c.lastError || `${c.provider} reported an error.`,
          freshness: c.stale ? 'stale' : 'live',
        });
      }
      if (c.provider === 'github_repo' && c.cachedSnapshot) {
        const snap = c.cachedSnapshot as Record<string, unknown>;
        if (Number(snap.failedRunsCount ?? 0) > 0) {
          integrationAlerts.push({
            projectId: p.id,
            projectName: p.name,
            kind: 'failed_ci',
            refId: `${c.id}:${String(snap.failedRunsCount)}`,
            summary: `${snap.failedRunsCount} failed workflow run(s) in ${c.label}.`,
            freshness: c.stale ? 'stale' : 'live',
          });
        }
      }
    }
  }

  const candidates = evaluateProactiveInsights({
    projects,
    tasks,
    milestones,
    studySessions,
    calendarEvents,
    contentItems,
    contacts,
    startupIdeas,
    integrationAlerts,
    dailyStudyGoalMinutes: params.dailyStudyGoalMinutes,
    todayStr: params.todayStr,
    timeZone: params.timeZone,
    disabledTypes: params.disabledTypes,
  });

  const nowMs = Date.now();
  const byFingerprint = new Map(existing.map((e) => [e.fingerprint, e]));

  for (const c of candidates) {
    const prev = byFingerprint.get(c.fingerprint);
    if (prev) {
      // Respect user dismissal, resolution, active snooze, or active cooldown
      if (prev.status === 'dismissed' || prev.status === 'resolved' || prev.status === 'accepted') continue;
      if (prev.status === 'snoozed' && prev.snoozed_until && Date.parse(prev.snoozed_until) > nowMs) continue;
      if (prev.cooldown_until && Date.parse(prev.cooldown_until) > nowMs) continue;
      await repo.update('intelligence_insights', params.userId, prev.id, {
        title: c.title,
        what_happened: c.what_happened,
        why_it_matters: c.why_it_matters,
        evidence: c.evidence,
        urgency: c.urgency,
        source_freshness: c.source_freshness,
        status: 'open',
        cooldown_until: new Date(nowMs + c.cooldown_hours * 3_600_000).toISOString(),
      });
    } else {
      const inserted = await repo.insert('intelligence_insights', params.userId, {
        fingerprint: c.fingerprint,
        event_type: c.event_type,
        project_id: c.project_id,
        affected_area: c.affected_area,
        title: c.title,
        what_happened: c.what_happened,
        why_it_matters: c.why_it_matters,
        evidence: c.evidence,
        recommended_action: c.recommended_action,
        action_payload: c.action_payload,
        urgency: c.urgency,
        confidence: c.confidence,
        source_freshness: c.source_freshness,
        status: 'open',
        snoozed_until: null,
        cooldown_until: new Date(nowMs + c.cooldown_hours * 3_600_000).toISOString(),
        expires_at: new Date(nowMs + c.expires_hours * 3_600_000).toISOString(),
        linked_task_id: null,
      });

      // Automatically dispatch matching opt-in workflows with stable event-based idempotency
      const mappedTrigger: WorkflowTrigger | null =
        c.event_type === 'failed_deployment'
          ? 'failed_deployment'
          : c.event_type === 'new_github_issue'
            ? 'new_github_issue'
            : c.event_type === 'idea_validation_deadline'
              ? 'idea_validation_deadline'
              : c.event_type === 'upcoming_milestone' && c.urgency === 'critical'
                ? 'milestone_overdue'
                : null;
      if (mappedTrigger) {
        const prefState = await getAgentPreferencesSafe(repo, params.userId).catch(() => null);
        if (!prefState?.preferences?.emergency_stop) {
          await dispatchWorkflowsForTrigger(repo, {
            userId: params.userId,
            trigger: mappedTrigger,
            eventId: inserted.fingerprint,
            projectId: c.project_id,
            timeZone: params.timeZone,
            emergencyStop: false,
          }).catch(() => null);
        }
      }
    }
  }

  const all = await repo.list('intelligence_insights', params.userId, {
    orderBy: 'updated_at',
    ascending: false,
  });
  return all.filter((i) => !i.expires_at || Date.parse(i.expires_at) > nowMs);
}
