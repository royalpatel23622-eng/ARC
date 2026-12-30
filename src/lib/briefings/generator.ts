import type { Review } from './manager';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';
import { prioritizeNextTasks, calculateProjectHealth } from '@/lib/domain/project-intelligence';
import { formatInsightMinutes as duration } from '@/lib/domain/insights-view';
import { findSchedulingConflicts } from '@/lib/ai/calendar-intelligence';
import { computeRealisticFocusWindows } from '@/lib/briefings/focus-windows';
import {
  fetchExtendedLeadSenseSnapshot,
  formatLeadSenseBriefingLine,
} from '@/lib/integrations/leadsense-extended';
import { buildProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import { buildCreativeBriefingView } from '@/lib/briefings/creative';
import type { BriefingStoreAdapter } from '@/lib/briefings/cron-store';
import {
  extractSafeBriefingErrorInfo,
  logBriefingDiagnostic,
  wrapBriefingStageError,
} from '@/lib/briefings/diagnostics';
import {
  fetchGmailUnreadHighlights,
  type GmailFetcherFn,
  type GmailHighlightsResult,
} from '@/lib/briefings/gmail-highlights';
import {
  addDaysToDateOnly,
  calculateCompletedStudyMinutes,
  calculateProjectProgress,
  formatLocalDate,
  getTodayDateStr,
  partitionRevisions,
} from '@/lib/domain/calculations';
import { partitionStudyTasks, isStudyTask } from '@/lib/domain/study-tasks';
import {
  expandCalendarEventsForRange,
  resolveSafeTimeZone,
  type ExpandedCalendarOccurrence,
} from '@/lib/integrations/calendar-time';
import { deriveCapabilityFlags } from '@/lib/integrations/google-oauth';
import type {
  BriefingReport,
  BriefingReportType,
  IntegrationConnection,
  Profile,
  Project,
  Task,
  TaskPriority,
} from '@/lib/types';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const BUSINESS_PATTERN =
  /\b(leadsense|business|client|prospect|sales|pitch|investor|founder|outreach|revenue|invoice|contract|crm|partnership|marketing|company|startup)\b/i;

function isBusinessTask(task: Task, projectMap: Map<string, Project>): boolean {
  if (isStudyTask(task)) return false;
  if (task.project_id) {
    const project = projectMap.get(task.project_id);
    if (project) {
      const cat = (project.category || '').toLowerCase();
      if (
        cat === 'business' ||
        cat === 'startup' ||
        cat === 'venture' ||
        cat === 'work' ||
        BUSINESS_PATTERN.test(project.name)
      ) {
        return true;
      }
    }
  }
  return (
    BUSINESS_PATTERN.test(task.title) ||
    BUSINESS_PATTERN.test(task.description || '')
  );
}

function formatReadableDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function formatOccurrenceTimeLabel(o: ExpandedCalendarOccurrence): string {
  if (o.isAllDay) return 'All day';
  if (!o.endTimeLabel || o.endTimeLabel === o.timeLabel) {
    return o.timeLabel || 'Scheduled';
  }
  return `${o.timeLabel} – ${o.endTimeLabel}`;
}

function formatIsoLocalDate(isoStr: string | null | undefined, tz: string): string {
  if (!isoStr) return '';
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return '';
  return formatLocalDate(new Date(ms), tz);
}

export interface GenerateBriefingParams {
  store: BriefingStoreAdapter;
  userId: string;
  profile: Profile;
  reportType: BriefingReportType;
  generatedBy?: 'scheduled' | 'manual' | 'catchup';
  timeZone?: string;
  reportDate?: string;
  gmailFetcher?: GmailFetcherFn;
}

export async function generateAndSaveBriefingReport(
  params: GenerateBriefingParams
): Promise<BriefingReport> {
  const tz = resolveSafeTimeZone(
    params.timeZone || params.profile.timezone || 'Asia/Kolkata'
  );
  const reportDate = params.reportDate || getTodayDateStr(tz);
  const tomorrowDate = addDaysToDateOnly(reportDate, 1);

  const [
    tasks,
    studySessions,
    revisions,
    chapters,
    subjects,
    exams,
    projects,
    milestones,
    contacts,
    interactions,
    calendars,
    calendarEvents,
    connections,
    existingBriefings,
    contentItems,
    startupIdeas,
    activityEvents,
    activitySettingsRows,
  ] = await Promise.all([
    params.store.list('tasks', params.userId),
    params.store.list('study_sessions', params.userId),
    params.store.list('revisions', params.userId),
    params.store.list('chapters', params.userId),
    params.store.list('subjects', params.userId),
    params.store.list('exams', params.userId),
    params.store.list('projects', params.userId),
    params.store.list('milestones', params.userId),
    params.store.list('contacts', params.userId),
    params.store.list('interactions', params.userId),
    params.store.list('google_calendars', params.userId),
    params.store.list('google_calendar_events', params.userId),
    params.store.list('integration_connections', params.userId),
    params.store.list('briefing_reports', params.userId).catch(() => []),
    params.store.list('content_items', params.userId).catch(() => []),
    params.store.list('startup_ideas', params.userId).catch(() => []),
    params.store.list('activity_events', params.userId).catch(() => []),
    params.store.list('activity_tracking_settings', params.userId).catch(() => []),
  ]).catch((err) => {
    throw wrapBriefingStageError('load_user_data', err);
  });

  const googleConnection: IntegrationConnection | null =
    connections.find((c) => c.provider === 'google') || null;
  const googleCaps = googleConnection
    ? deriveCapabilityFlags(googleConnection.granted_scopes || [])
    : null;

  const gmailHighlights: GmailHighlightsResult = params.gmailFetcher
    ? googleConnection
      ? await params.gmailFetcher(params.userId, googleConnection)
      : {
          connected: false,
          statusNote:
            'Google account not connected. Connect Google in Settings to include inbox highlights.',
          messages: [],
        }
    : await fetchGmailUnreadHighlights(params.userId, googleConnection);

  // Calendar expansion for today and tomorrow
  const calendarNameMap: Record<string, string> = {};
  for (const cal of calendars) {
    calendarNameMap[cal.google_calendar_id] = cal.summary || 'Google Calendar';
  }

  let expandedTwoDays: ExpandedCalendarOccurrence[] = [];
  let conflicts: string[] = [];
  let freeSlots: string[] = [];
  try {
    try {
      expandedTwoDays = expandCalendarEventsForRange(
        calendarEvents,
        reportDate,
        tomorrowDate,
        tz,
        calendarNameMap
      ).filter((o) => o.status !== 'cancelled');
    } catch (bulkExpandErr) {
      // Fall back to per-event expansion so a single malformed legacy calendar row does not crash the entire briefing
      const bulkInfo = extractSafeBriefingErrorInfo(bulkExpandErr, 'calendar_expansion');
      logBriefingDiagnostic('warn', 'calendar_bulk_expansion_fallback', {
        stage: 'calendar_expansion',
        errorName: bulkInfo.errorName,
        message: bulkInfo.message,
      });
      const recovered: ExpandedCalendarOccurrence[] = [];
      for (const ev of calendarEvents) {
        try {
          const single = expandCalendarEventsForRange(
            [ev],
            reportDate,
            tomorrowDate,
            tz,
            calendarNameMap
          ).filter((o) => o.status !== 'cancelled');
          recovered.push(...single);
        } catch (rowErr) {
          const rowInfo = extractSafeBriefingErrorInfo(rowErr, 'calendar_expansion');
          logBriefingDiagnostic('warn', 'calendar_row_skipped', {
            stage: 'calendar_expansion',
            eventRecordId: ev.id,
            errorName: rowInfo.errorName,
            message: rowInfo.message,
          });
        }
      }
      expandedTwoDays = recovered;
    }

    const todayEventsPreview = expandedTwoDays.filter(
      (o) => o.startDate <= reportDate && o.endDate >= reportDate
    );
    conflicts = findSchedulingConflicts(todayEventsPreview).map(
      (c) =>
        `${c.a.summary} (${formatOccurrenceTimeLabel(c.a)}) overlaps ${c.b.summary} (${formatOccurrenceTimeLabel(c.b)})`
    );
    const busyIntervals = todayEventsPreview
      .filter((o) => !o.isAllDay && o.status !== 'cancelled')
      .map((o) => {
        const startMin = Math.max(0, Math.min(24 * 60, o.startHour * 60 + o.startMinute));
        const durMin =
          o.startAt && o.endAt
            ? Math.max(15, Math.round((Date.parse(o.endAt) - Date.parse(o.startAt)) / 60000))
            : 60;
        return {
          startMin,
          endMin: Math.min(24 * 60, startMin + durMin),
          label: o.summary,
          source: 'google' as const,
        };
      });
    const now = new Date();
    const nowLocalParts = (() => {
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          hour: 'numeric',
          minute: 'numeric',
          hour12: false,
        }).formatToParts(now);
        const h = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
        const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
        return h * 60 + m;
      } catch {
        return now.getHours() * 60 + now.getMinutes();
      }
    })();
    const isGeneratingToday = reportDate === getTodayDateStr(tz);
    const dueTodayTasksForWindows = tasks.filter(
      (t) => t.status !== 'done' && t.due_date === reportDate
    );
    freeSlots = computeRealisticFocusWindows({
      busyIntervals,
      tasksDueToday: dueTodayTasksForWindows,
      currentHourMinutes: isGeneratingToday ? nowLocalParts : null,
      maxWindows: 4,
    }).windows.map((w) => `${w.label} (${w.note})`);
  } catch (calErr) {
    throw wrapBriefingStageError('calendar_expansion', calErr, 'google_calendar_events');
  }

  const todayEvents = expandedTwoDays.filter(
    (o) => o.startDate <= reportDate && o.endDate >= reportDate
  );
  const tomorrowEvents = expandedTwoDays.filter(
    (o) => o.startDate <= tomorrowDate && o.endDate >= tomorrowDate
  );

  const calendarConnected =
    Boolean(googleConnection && googleConnection.status === 'connected' && googleCaps?.calendarEnabled);

  const calendarHeadline =
    todayEvents.length > 0
      ? params.reportType === 'morning'
        ? `${todayEvents.length} scheduled event${todayEvents.length === 1 ? '' : 's'} today${conflicts.length > 0 ? ` · ${conflicts.length} overlap detected` : ''}.`
        : `${todayEvents.length} scheduled event${todayEvents.length === 1 ? '' : 's'} appeared on today's calendar (scheduled, attendance not automatically assumed).`
      : calendarConnected
        ? 'No scheduled Google Calendar events recorded for today.'
        : 'Google Calendar is not connected yet — showing ARC data only.';

  // Tasks & priorities
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const overdueTasks = openTasks
    .filter((t) => Boolean(t.due_date && t.due_date < reportDate))
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
  const pendingDueToday = openTasks
    .filter((t) => t.due_date === reportDate)
    .sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]);
  const completedTodayTasks = tasks.filter(
    (t) =>
      t.status === 'done' &&
      formatIsoLocalDate(t.completed_at || t.updated_at, tz) === reportDate
  );

  const pinnedTopThree = openTasks
    .filter((t) => t.is_top_three)
    .sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]);

  const remainingForTopThree = [...overdueTasks, ...pendingDueToday, ...openTasks].filter(
    (t) => !pinnedTopThree.some((p) => p.id === t.id)
  );
  const uniqueFallback: Task[] = [];
  for (const t of remainingForTopThree) {
    if (!uniqueFallback.some((u) => u.id === t.id)) {
      uniqueFallback.push(t);
    }
  }
  uniqueFallback.sort((a, b) => {
    const aOver = a.due_date && a.due_date <= reportDate ? 1 : 0;
    const bOver = b.due_date && b.due_date <= reportDate ? 1 : 0;
    if (aOver !== bOver) return bOver - aOver;
    return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
  });

  const topThreeTasks = [...pinnedTopThree, ...uniqueFallback].slice(0, 3);

  // Study summary
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const targetMinutes = params.profile.daily_study_goal_minutes || 240;
  const completedTodayMinutes = calculateCompletedStudyMinutes(studySessions, {
    fromDate: reportDate,
    toDate: reportDate,
    timeZone: tz,
  });
  const recordedTodaySessions = studySessions.filter(
    (s) =>
      s.status === 'completed' &&
      formatIsoLocalDate(s.ended_at || s.started_at || s.created_at, tz) === reportDate
  );
  const partitionedRevs = partitionRevisions(revisions, reportDate);
  const dueRevisions = [...partitionedRevs.overdue, ...partitionedRevs.dueToday].map((r) => ({
    id: r.id,
    title: r.title,
    dueDate: r.due_date,
    overdue: r.due_date < reportDate,
  }));

  const { pending: pendingStudyTasks } = partitionStudyTasks(tasks);
  const studyTodosPending = pendingStudyTasks
    .slice(0, 8)
    .map((t) => ({
      id: t.id,
      title: t.title,
      dueDate: t.due_date,
    }));

  const lowConfidenceChapters = chapters
    .filter((c) => c.status !== 'completed' && c.confidence <= 2)
    .slice(0, 6)
    .map((c) => ({
      name: `${subjectMap.get(c.subject_id)?.name ? `${subjectMap.get(c.subject_id)!.name}: ` : ''}${c.name}`,
      confidence: c.confidence,
    }));

  const activeExams = exams
    .filter((e) => e.is_active && (!e.exam_date || e.exam_date >= reportDate))
    .sort((a, b) => (a.exam_date || '9999-99-99').localeCompare(b.exam_date || '9999-99-99'))
    .slice(0, 4)
    .map((e) => ({ name: e.name, examDate: e.exam_date }));

  // Business summary
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const businessTasksAll = tasks.filter((t) => isBusinessTask(t, projectMap));
  const businessOpenTasks = businessTasksAll.filter((t) => t.status !== 'done');
  const businessCompletedToday = businessTasksAll.filter(
    (t) =>
      t.status === 'done' &&
      formatIsoLocalDate(t.completed_at || t.updated_at, tz) === reportDate
  );

  const activeProjects = projects
    .filter((p) => p.status === 'active' || p.status === 'planning')
    .slice(0, 6)
    .map((p) => {
      const prog = calculateProjectProgress(p, milestones, tasks);
      return {
        name: p.name,
        progressPercent: prog.percent,
        status: p.status,
      };
    });

  const dueFollowUps = contacts
    .filter((c) => Boolean(c.next_follow_up_date && c.next_follow_up_date <= reportDate))
    .sort((a, b) =>
      (a.next_follow_up_date || '').localeCompare(b.next_follow_up_date || '')
    )
    .slice(0, 8)
    .map((c) => ({
      name: c.name,
      company: c.company || '',
      nextFollowUpDate: c.next_follow_up_date,
    }));

  const interactionsRecordedToday = interactions.filter(
    (i) => i.interaction_date === reportDate
  ).length;

  // Optional live LeadSense summary (strictly read-only & owner-scoped cache; never breaks briefings if offline/unconfigured)
  const leadSenseNote = await fetchExtendedLeadSenseSnapshot({
    cacheScope: `${params.userId}:briefing`,
  })
    .then((snap) => formatLeadSenseBriefingLine(snap))
    .catch(() => null);

  // Upcoming/overdue Idea Incubator validation experiment deadlines
  const upcomingIdeaValidations = startupIdeas
    .flatMap((idea) =>
      (idea.experiments || [])
        .filter((e) => e.outcome === 'pending' && e.deadline && e.deadline <= addDaysToDateOnly(reportDate, 7))
        .map((e) => ({
          ideaId: idea.id,
          ideaTitle: idea.title,
          title: e.title,
          deadline: e.deadline!,
          overdue: e.deadline! < reportDate,
        }))
    )
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
  const ideaValidationNote =
    upcomingIdeaValidations.length > 0
      ? `Idea validation due: ${upcomingIdeaValidations[0].title} (${upcomingIdeaValidations[0].overdue ? 'overdue' : upcomingIdeaValidations[0].deadline})${upcomingIdeaValidations.length > 1 ? ` +${upcomingIdeaValidations.length - 1} more` : ''}.`
      : '';

  // Content Studio upcoming/overdue recording & publish dates (only emitted when relevant work exists)
  const contentHorizonDate = addDaysToDateOnly(reportDate, 7);
  const unpublishedContent = contentItems.filter((c) => c.stage !== 'published');
  const upcomingRecordings = unpublishedContent
    .filter((c) => Boolean(c.recording_date && c.recording_date <= contentHorizonDate))
    .sort((a, b) => (a.recording_date || '').localeCompare(b.recording_date || ''))
    .slice(0, 5)
    .map((c) => ({
      id: c.id,
      title: c.title,
      date: c.recording_date!,
      overdue: c.recording_date! < reportDate,
      guestName: c.guest_name || undefined,
    }));
  const upcomingPublishes = unpublishedContent
    .filter((c) => Boolean(c.publish_date && c.publish_date <= contentHorizonDate))
    .sort((a, b) => (a.publish_date || '').localeCompare(b.publish_date || ''))
    .slice(0, 5)
    .map((c) => ({
      id: c.id,
      title: c.title,
      date: c.publish_date!,
      overdue: c.publish_date! < reportDate,
    }));
  const pendingScriptsCount = unpublishedContent.filter(
    (c) => c.stage === 'research' || c.stage === 'outreach' || c.stage === 'confirmed'
  ).length;
  const hasRelevantContentWork =
    upcomingRecordings.length > 0 || upcomingPublishes.length > 0 || pendingScriptsCount > 0;
  const contentStudioSummary: BriefingReport['sections']['contentStudioSummary'] =
    hasRelevantContentWork
      ? {
          upcomingRecordings,
          upcomingPublishes,
          pendingScriptsCount,
          nextAction: upcomingRecordings[0]
            ? `Prepare recording "${upcomingRecordings[0].title}" (${upcomingRecordings[0].overdue ? 'overdue' : upcomingRecordings[0].date}).`
            : upcomingPublishes[0]
              ? `Finalize publish milestone "${upcomingPublishes[0].title}" (${upcomingPublishes[0].overdue ? 'overdue' : upcomingPublishes[0].date}).`
              : pendingScriptsCount > 0
                ? `Progress ${pendingScriptsCount} pending script/prep episode${pendingScriptsCount === 1 ? '' : 's'} in Content Studio.`
                : null,
        }
      : undefined;

  // Tomorrow preview (critical for Nightly Review, useful context anytime)
  const tomorrowTasksDue = openTasks
    .filter((t) => t.due_date === tomorrowDate)
    .sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority])
    .slice(0, 6)
    .map((t) => ({ id: t.id, title: t.title, priority: t.priority }));

  const tomorrowRevisionsDue = revisions
    .filter((r) => r.status !== 'completed' && r.due_date === tomorrowDate)
    .slice(0, 6)
    .map((r) => ({ id: r.id, title: r.title }));

  // Attention areas
  const attentionAreas: string[] = [];
  if (overdueTasks.length > 0) {
    attentionAreas.push(
      `${overdueTasks.length} overdue task${overdueTasks.length === 1 ? '' : 's'} need rescheduling or completion.`
    );
  }
  if (partitionedRevs.overdue.length > 0) {
    attentionAreas.push(
      `${partitionedRevs.overdue.length} overdue JEE/study revision${partitionedRevs.overdue.length === 1 ? '' : 's'} waiting.`
    );
  }
  if (conflicts.length > 0) {
    attentionAreas.push(`${conflicts.length} calendar scheduling conflict${conflicts.length === 1 ? '' : 's'} detected.`);
  }
  if (dueFollowUps.length > 0) {
    attentionAreas.push(`${dueFollowUps.length} contact follow-up${dueFollowUps.length === 1 ? '' : 's'} due.`);
  }
  if (params.reportType === 'nightly' && completedTodayMinutes === 0 && targetMinutes > 0) {
    attentionAreas.push('No completed study timer sessions were recorded in ARC today.');
  }
  if (lowConfidenceChapters.length > 0) {
    attentionAreas.push(
      `${lowConfidenceChapters.length} low-confidence syllabus chapter${lowConfidenceChapters.length === 1 ? '' : 's'} flagged for reinforcement.`
    );
  }

  // First priority recommendation
  let recommendedFirstPriority = '';
  if (params.reportType === 'morning') {
    if (overdueTasks.length > 0) {
      recommendedFirstPriority = `Clear overdue task first: "${overdueTasks[0].title}"${overdueTasks[0].due_date ? ` (was due ${overdueTasks[0].due_date})` : ''}.`;
    } else if (topThreeTasks.length > 0) {
      recommendedFirstPriority = `Start with your top priority: "${topThreeTasks[0].title}".`;
    } else if (dueRevisions.length > 0) {
      recommendedFirstPriority = `Complete due study revision: "${dueRevisions[0].title}".`;
    } else if (dueFollowUps.length > 0) {
      recommendedFirstPriority = `Follow up with ${dueFollowUps[0].name}${dueFollowUps[0].company ? ` (${dueFollowUps[0].company})` : ''}.`;
    } else if (todayEvents.length > 0) {
      recommendedFirstPriority = `Prepare for today's first calendar event: "${todayEvents[0].summary}" (${formatOccurrenceTimeLabel(todayEvents[0])}).`;
    } else {
      recommendedFirstPriority =
        'No urgent backlog recorded today — begin with a focused study or LeadSense work block and log your top priority.';
    }
  } else {
    if (overdueTasks.length > 0) {
      recommendedFirstPriority = `Tomorrow's first priority: resolve overdue task "${overdueTasks[0].title}" before adding new work.`;
    } else if (tomorrowTasksDue.length > 0) {
      recommendedFirstPriority = `Start tomorrow (${tomorrowDate}) with "${tomorrowTasksDue[0].title}".`;
    } else if (tomorrowRevisionsDue.length > 0) {
      recommendedFirstPriority = `Open tomorrow with revision "${tomorrowRevisionsDue[0].title}".`;
    } else if (tomorrowEvents.length > 0) {
      recommendedFirstPriority = `Prep ahead for tomorrow's first calendar commitment: "${tomorrowEvents[0].summary}" (${formatOccurrenceTimeLabel(tomorrowEvents[0])}).`;
    } else if (openTasks.length > 0) {
      recommendedFirstPriority = `Pick up open priority "${topThreeTasks[0]?.title || openTasks[0].title}" first tomorrow morning.`;
    } else {
      recommendedFirstPriority =
        'Your queue is clear for tomorrow — review study goals and set your top 3 tasks in the morning.';
    }
  }

  const readableDate = formatReadableDateHeading(reportDate);
  const title =
    params.reportType === 'morning'
      ? `Morning Briefing · ${readableDate}`
      : `Nightly Review · ${readableDate}`;

  const summaryParts: string[] = [];
  if (params.reportType === 'morning') {
    summaryParts.push(
      `Morning command brief for ${readableDate} (${tz}).`,
      todayEvents.length > 0
        ? `Calendar shows ${todayEvents.length} event${todayEvents.length === 1 ? '' : 's'} today${conflicts.length > 0 ? ` with ${conflicts.length} conflict` : ''}.`
        : calendarConnected
          ? 'No Google Calendar events scheduled today.'
          : 'Google Calendar is not connected.',
      `You have ${openTasks.length} open task${openTasks.length === 1 ? '' : 's'} (${overdueTasks.length} overdue, ${pendingDueToday.length} due today).`,
      `Study target is ${targetMinutes} min; ${dueRevisions.length} revision${dueRevisions.length === 1 ? '' : 's'} due and ${studyTodosPending.length} pending study to-do${studyTodosPending.length === 1 ? '' : 's'}.`,
      businessOpenTasks.length > 0 || dueFollowUps.length > 0
        ? `Business desk: ${businessOpenTasks.length} active business task${businessOpenTasks.length === 1 ? '' : 's'} and ${dueFollowUps.length} follow-up${dueFollowUps.length === 1 ? '' : 's'} due.`
        : 'No urgent business follow-ups due today.',
      leadSenseNote || '',
      ideaValidationNote,
      gmailHighlights.connected
        ? `Gmail: ${gmailHighlights.messages.length} unread inbox message${gmailHighlights.messages.length === 1 ? '' : 's'} checked.`
        : 'Gmail is not connected yet.',
      contentStudioSummary?.nextAction ? `Content Studio: ${contentStudioSummary.nextAction}` : '',
      recommendedFirstPriority
    );
  } else {
    summaryParts.push(
      `Nightly review for ${readableDate} (${tz}).`,
      `Recorded today: ${completedTodayTasks.length} task${completedTodayTasks.length === 1 ? '' : 's'} marked done, ${recordedTodaySessions.length} study session${recordedTodaySessions.length === 1 ? '' : 's'} totaling ${completedTodayMinutes} min (target ${targetMinutes} min), and ${businessCompletedToday.length} business task${businessCompletedToday.length === 1 ? '' : 's'} closed (${interactionsRecordedToday} network interaction${interactionsRecordedToday === 1 ? '' : 's'} logged).`,
      `${openTasks.length} task${openTasks.length === 1 ? '' : 's'} remain open (${overdueTasks.length} overdue).`,
      todayEvents.length > 0
        ? `${todayEvents.length} calendar event${todayEvents.length === 1 ? '' : 's'} were scheduled today.`
        : '',
      `Tomorrow (${tomorrowDate}): ${tomorrowEvents.length} calendar event${tomorrowEvents.length === 1 ? '' : 's'}, ${tomorrowTasksDue.length} task${tomorrowTasksDue.length === 1 ? '' : 's'} due, and ${tomorrowRevisionsDue.length} scheduled revision${tomorrowRevisionsDue.length === 1 ? '' : 's'}.`,
      contentStudioSummary?.nextAction ? `Content Studio: ${contentStudioSummary.nextAction}` : '',
      recommendedFirstPriority
    );
  }

  const summaryText = summaryParts.filter(Boolean).join(' ');

  const speechDraft =
    params.reportType === 'morning'
      ? [
          `Good morning. Here is your ARC briefing for ${readableDate}.`,
          todayEvents.length > 0
            ? `You have ${todayEvents.length} calendar event${todayEvents.length === 1 ? '' : 's'} today, starting with ${todayEvents[0].summary} at ${formatOccurrenceTimeLabel(todayEvents[0])}.`
            : 'No Google Calendar events are on today’s schedule.',
          conflicts.length > 0 ? `Heads up: ${conflicts[0]}.` : '',
          topThreeTasks.length > 0
            ? `Your top priorities are ${topThreeTasks.map((t) => t.title).join(', ')}.`
            : 'You have no open priority tasks yet.',
          overdueTasks.length > 0
            ? `${overdueTasks.length} task${overdueTasks.length === 1 ? ' is' : 's are'} overdue.`
            : '',
          dueRevisions.length > 0 || studyTodosPending.length > 0
            ? `In Study, you have ${dueRevisions.length} due revision${dueRevisions.length === 1 ? '' : 's'} and ${studyTodosPending.length} pending study to-do${studyTodosPending.length === 1 ? '' : 's'}.`
            : `Your study goal today is ${targetMinutes} minutes.`,
          businessOpenTasks.length > 0 || dueFollowUps.length > 0
            ? `For Business and LeadSense, there are ${businessOpenTasks.length} open task${businessOpenTasks.length === 1 ? '' : 's'} and ${dueFollowUps.length} follow-up${dueFollowUps.length === 1 ? '' : 's'} due.`
            : '',
          gmailHighlights.connected && gmailHighlights.messages.length > 0
            ? `In Gmail, you have ${gmailHighlights.messages.length} unread message${gmailHighlights.messages.length === 1 ? '' : 's'}, including ${gmailHighlights.messages[0].subject}.`
            : '',
          contentStudioSummary?.nextAction ? `In Content Studio, ${contentStudioSummary.nextAction}` : '',
          recommendedFirstPriority,
        ]
          .filter(Boolean)
          .join(' ')
      : [
          `Good evening. Here is your ARC nightly review for ${readableDate}.`,
          `Today ARC recorded ${completedTodayTasks.length} completed task${completedTodayTasks.length === 1 ? '' : 's'} and ${completedTodayMinutes} minutes of focused study across ${recordedTodaySessions.length} session${recordedTodaySessions.length === 1 ? '' : 's'}.`,
          openTasks.length > 0
            ? `${openTasks.length} task${openTasks.length === 1 ? ' remains' : 's remain'} open${overdueTasks.length > 0 ? `, including ${overdueTasks.length} overdue` : ''}.`
            : 'All tracked tasks are complete.',
          `Looking ahead to tomorrow: ${tomorrowEvents.length} calendar event${tomorrowEvents.length === 1 ? '' : 's'}, ${tomorrowTasksDue.length} task${tomorrowTasksDue.length === 1 ? '' : 's'} due, and ${tomorrowRevisionsDue.length} scheduled study revision${tomorrowRevisionsDue.length === 1 ? '' : 's'}.`,
          recommendedFirstPriority,
        ]
          .filter(Boolean)
          .join(' ');

  const speechText = cleanTextForSpeech(speechDraft, { maxLength: 2400 });

  const localOnlyTracking = Boolean(activitySettingsRows[0]?.local_only);
  const prodSnap = buildProductivityCommandSnapshot({
    activityEvents: localOnlyTracking ? [] : activityEvents,
    studySessions,
    tasks,
    projects,
    goals: [],
    milestones,
    calendarEvents,
    dailyStudyGoalMinutes: targetMinutes,
    timeZone: tz,
    todayStr: reportDate,
    fromDate: reportDate,
    toDate: reportDate,
  });
  const topProdProject = prodSnap.projectAllocation[0] || null;
  const productivitySummary: BriefingReport['sections']['productivitySummary'] =
    !localOnlyTracking && (prodSnap.kpis.activeMinutes > 0 || prodSnap.kpis.idleMinutes > 0)
      ? {
          activeMinutesToday: prodSnap.kpis.activeMinutes,
          focusedMinutesToday: prodSnap.kpis.focusedMinutes,
          idleMinutesToday: prodSnap.kpis.idleMinutes,
          contextSwitchesToday: prodSnap.kpis.contextSwitches.totalSwitches,
          topProjectName: topProdProject?.projectId ? topProdProject.projectName : null,
          topProjectMinutes: topProdProject?.minutes || 0,
          trackingEnabled: Boolean(activitySettingsRows[0]?.tracking_enabled),
          dataOrigin: prodSnap.kpis.dataOrigin,
        }
      : undefined;

  const sections: BriefingReport['sections'] = {
    calendarSummary: {
      headline: calendarHeadline,
      events: todayEvents.slice(0, 12).map((o) => ({
        summary: o.summary,
        timeLabel: formatOccurrenceTimeLabel(o),
        calendarName: o.calendarName || 'Google Calendar',
        location: o.location || undefined,
        isAllDay: o.isAllDay,
      })),
      conflicts,
      freeSlots: freeSlots.slice(0, 6),
    },
    prioritiesAndTasks: {
      topThree: topThreeTasks.map((t) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        dueDate: t.due_date,
      })),
      pendingDueToday: pendingDueToday.slice(0, 10).map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.due_date,
        priority: t.priority,
      })),
      overdue: overdueTasks.slice(0, 10).map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.due_date,
        priority: t.priority,
      })),
      completedToday: completedTodayTasks.slice(0, 10).map((t) => ({
        id: t.id,
        title: t.title,
      })),
      totalOpenCount: openTasks.length,
    },
    studySummary: {
      targetMinutes,
      completedTodayMinutes,
      sessionsRecordedCount: recordedTodaySessions.length,
      sessionHighlights: recordedTodaySessions.slice(0, 6).map((s) => ({
        title: s.subject_id
          ? subjectMap.get(s.subject_id)?.name || 'Study Session'
          : s.mode === 'pomodoro'
            ? 'Pomodoro Focus'
            : 'Focus Session',
        durationMinutes: s.actual_minutes || s.planned_minutes,
        status: s.status,
      })),
      dueRevisions: dueRevisions.slice(0, 8),
      studyTodosPending,
      lowConfidenceChapters,
      activeExams,
    },
    businessSummary: {
      businessTasks: businessOpenTasks.slice(0, 8).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        dueDate: t.due_date,
      })),
      activeProjects,
      dueFollowUps,
      interactionsRecordedToday,
    },
    gmailHighlights,
    tomorrowPreview: {
      date: tomorrowDate,
      events: tomorrowEvents.slice(0, 10).map((o) => ({
        summary: o.summary,
        timeLabel: formatOccurrenceTimeLabel(o),
        calendarName: o.calendarName || 'Google Calendar',
      })),
      tasksDue: tomorrowTasksDue,
      revisionsDue: tomorrowRevisionsDue,
    },
    ...(contentStudioSummary ? { contentStudioSummary } : {}),
    ...(productivitySummary ? { productivitySummary } : {}),
    attentionAreas,
  };

  const yesterday = addDaysToDateOnly(reportDate,-1);
  const startWeek = addDaysToDateOnly(reportDate,-6);
  const priorWeek = addDaysToDateOnly(reportDate,-13);
  const weekEnd = addDaysToDateOnly(reportDate,-7);
  const studyBetween = (fromDate:string,toDate:string) =>
    calculateCompletedStudyMinutes(studySessions,{fromDate,toDate,timeZone:tz});
  const closedBetween = (start:string,end:string) => tasks.filter(t=>{
    const day = formatIsoLocalDate(t.completed_at,tz);
    return t.status==='done' && day>=start && day<=end;
  }).length;
  const [habits, ledger, notes, mocks, mistakes, goals, devices] = await Promise.all([
    params.store.list('habit_logs',params.userId).catch(()=>null),
    params.store.list('transactions',params.userId).catch(()=>null),
    params.store.list('notes',params.userId).catch(()=>null),
    params.store.list('mock_tests',params.userId).catch(()=>null),
    params.store.list('mistakes',params.userId).catch(()=>null),
    params.store.list('goals',params.userId).catch(()=>null),
    params.store.list('agent_devices',params.userId).catch(()=>null),
  ]);
  const weekStudy = studyBetween(startWeek,reportDate);
  const lastStudy = studyBetween(priorWeek,weekEnd);
  const closed = closedBetween(startWeek,reportDate);
  const lastClosed = closedBetween(priorWeek,weekEnd);
  const latestMock = mocks?.filter(m=>m.test_date<=reportDate).sort((a,b)=>b.test_date.localeCompare(a.test_date))[0];
  const money = ledger?.filter(t=>t.transaction_date===reportDate);
  const formats = [...new Set(money?.map(t=>t.currency))].map(currency=>{
    const totals = ['income','expense','savings'].map(kind=>`${kind} ${money?.filter(t=>t.type===kind&&t.currency===currency).reduce((sum,t)=>sum+Number(t.amount),0).toFixed(2)}`);
    return currency+' '+totals.join(', ');
  });
  const last = existingBriefings.filter(b=>b.report_date<reportDate).sort((a,b)=>b.report_date.localeCompare(a.report_date))[0];
  const earlier = last?.sections?.prioritiesAndTasks?.topThree?.[0];
  const tracked = earlier && tasks.find(t=>t.id===earlier.id);
  const integrationStore = new ProjectIntegrationStore();
  const projectReviews = await Promise.all(projects.filter(p=>p.status==='active'||p.status==='planning').map(async p=>{
    const events = await integrationStore.listEvents(params.userId,p.id).catch(()=>null);
    const recent = events?.filter(e=>{const d=formatIsoLocalDate(e.createdAt,tz);return d>=startWeek&&d<=reportDate;});
    const failure = recent?.find(e=>e.kind==='failed_build'||e.kind==='failed_deployment');
    const open = tasks.filter(t=>t.project_id===p.id && t.status!=='done');
    const pick = prioritizeNextTasks({projects:[p],tasks:open,milestones,todayStr:reportDate,limit:1})[0];
    const time = prodSnap.projectAllocation.find(a=>a.projectId===p.id)?.minutes;
    const evidence = [time ? duration(time)+' attributed' : 'No attributed minutes', open.length+' open tasks',
      recent ? recent.length+' saved integration alerts this week' : 'Integration alerts unavailable',
      failure ? failure.kind.replaceAll('_',' ')+' reported this week' : ''].filter(Boolean).join(' · ');
    const next = failure ? 'Check the latest run before retrying. If it still fails, open the first failing step and reproduce it locally.' :
      p.risks_blockers?.trim() ? 'Review the recorded blocker with its owner before starting another task.' :
      pick ? 'Start with “'+pick.task.title+'”. '+(pick.reasons[0]||'') :
      calculateProjectHealth({project:p,tasks,milestones,todayStr:reportDate}).nextAction;
    return {name:p.name,id:p.id,evidence,next};
  }));
  const sources: Review['sources'] = [];
  function source(name:string,detail:string | undefined,href:string){
    sources.push({name,detail:detail||'Data unavailable for this report.',href});
  }
  source('Study',`${completedTodayMinutes} of ${targetMinutes} min logged. ${dueRevisions.length} revisions due.`,'/study');
  source('Exam practice', [latestMock ? `Latest mock on ${latestMock.test_date} · ${latestMock.total_marks}/${latestMock.max_marks}` : mocks?'No mock recorded':'Mock results unavailable', mistakes ? mistakes.filter(m=>!m.retested).length+' mistakes awaiting retest':'Mistakes unavailable'].join('. '),'/study');
  source('Tasks',`${completedTodayTasks.length} closed today · ${openTasks.length} open · ${overdueTasks.length} overdue`,'/plan');
  source('Schedule',calendarHeadline,'/calendar');
  const todayLocalStr = formatLocalDate(new Date(), tz);
  const generatedHourLocal = Number.parseInt(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date()),
    10
  );
  const isProvisional =
    params.reportType === 'nightly' &&
    (reportDate > todayLocalStr || (reportDate === todayLocalStr && generatedHourLocal < 20));
  const containsFinanceTotals = Boolean(ledger && formats.length > 0);
  const containsAppDurations = Boolean(productivitySummary && !localOnlyTracking && prodSnap.appUsage.length > 0);
  source('Work & tools', localOnlyTracking
    ? 'Local-only privacy mode enabled — app details stay on your device.'
    : productivitySummary
      ? [duration(prodSnap.kpis.activeMinutes)+' active',duration(prodSnap.kpis.focusedMinutes)+' focused',...prodSnap.appUsage.slice(0,4).map(a=>a.appName+' '+duration(a.minutes))].join(' · ')
      : 'No active time reported yet. Check tracking before drawing conclusions.','/insights');
  source('Habits',habits ? new Set(habits.filter(h=>h.log_date===reportDate&&h.completed).map(h=>h.habit_id)).size+' habits checked off today':undefined,'/progress');
  source('Goals',goals ? goals.filter(g=>g.status==='active').length+' active goals':undefined,'/progress');
  source('Money',ledger?formats.join(' · ')||'No transactions recorded for this date.':undefined,'/finance');
  source('Contacts',`${interactionsRecordedToday} interactions recorded · ${dueFollowUps.length} follow-ups listed`,'/network');
  source('Startup Diaries',contentStudioSummary?.nextAction||'No upcoming action in the report.','/content');
  source('Ideas',ideaValidationNote||startupIdeas.length+' ideas on file','/ideas');
  source('Vault',notes ? notes.filter(n=>formatIsoLocalDate(n.updated_at,tz)===reportDate).length+' notes updated today':undefined,'/vault');
  source('Inbox',gmailHighlights.connected ? gmailHighlights.messages.length+' inbox highlights' : gmailHighlights.statusNote,'/settings');
  source('LeadSense',leadSenseNote||'No integration summary available.','/projects');
  source('Connections',[googleConnection?'Google '+googleConnection.status:'Google unlinked',devices?devices.length+' device records':'Device status unavailable',activitySettingsRows[0]?.paused?'Tracking paused':''].filter(Boolean).join(' · '),'/settings');
  const review: Review = {
    completed:completedTodayTasks.length, sources, projects:projectReviews,
    firstName:params.profile.display_name?.trim().split(/\s+/)[0]?.slice(0,40)||'',
    isProvisional,
    generatedHourLocal: Number.isFinite(generatedHourLocal) ? generatedHourLocal : undefined,
    activeMinutes: productivitySummary && !localOnlyTracking ? prodSnap.kpis.activeMinutes : undefined,
    focusedMinutes: productivitySummary && !localOnlyTracking ? prodSnap.kpis.focusedMinutes : undefined,
    localOnly: localOnlyTracking,
    privacyMeta: {
      containsFinanceTotals,
      containsAppDurations,
      localOnlyRespectApplied: localOnlyTracking,
      retentionNote: 'Stored in owner-scoped briefing_reports (RLS auth.uid() = user_id). Contains aggregate per-day totals only — no raw window titles, paths, or message bodies.',
    },
    alerts:[
      ...projectReviews.filter(p=>p.next.startsWith('Check the latest run')).map(p=>({
        fact:p.name+' has a saved build or deployment failure this week.',
        reason:'A later run may have resolved it.',fix:p.next,href:'/projects/'+p.id,
      })),
      ...(googleConnection && ['error','expired','revoked'].includes(googleConnection.status) ? [{
        fact:'Google connection is '+googleConnection.status+'.',reason:'Calendar or inbox updates may be missing.',
        fix:'Check the Google account in Settings, reconnect if required and refresh the report.',href:'/settings',
      }]:[]),
      ...(activitySettingsRows[0]?.paused?[{fact:'Activity tracking was paused.',reason:'App totals may be incomplete.',
        fix:'Check Activity & Privacy. Keep tracking paused if that was intentional.',href:'/progress'}]:[]),
      ...(upcomingIdeaValidations[0]?.overdue?[{fact:ideaValidationNote,reason:'The experiment is still pending.',
        fix:'Review the test result and record the outcome, or select a new test date.',href:'/ideas'}]:[]),
    ],
    yesterday:`Yesterday you logged ${studyBetween(yesterday,yesterday)} study minutes and closed ${closedBetween(yesterday,yesterday)} tasks.`,
    previous:tracked ? `Your priority from ${last.report_date}, “${tracked.title}”, is ${tracked.status==='done'?'complete':'still open'}.` : undefined,
    week:[
      `${startWeek} to ${reportDate} · ${duration(weekStudy)} of completed study and ${closed} tasks closed.`,
      `Previous seven days · ${duration(lastStudy)} of study and ${lastClosed} tasks closed.`,
      weekStudy<lastStudy && closed>lastClosed ? 'You finished more tasks while logged study fell. Protect the first study block before taking on another project task.' :
      weekStudy<lastStudy ? 'Study logs are lower. Check for missed entries, then pick one topic for your next uninterrupted session.' :
      weekStudy===0 && closed===0 ? 'There is too little recorded work to judge this week.' :
      'Review the sessions that worked and reserve a similar slot for your next priority.',
    ],
  };

  const todayMorningBenchmark =
    params.reportType === 'nightly'
      ? existingBriefings.find(
          (b) => b.report_type === 'morning' && b.report_date === reportDate
        ) || null
      : null;

  const draftForCreative: BriefingReport = {
    id: 'draft',
    user_id: params.userId,
    report_type: params.reportType,
    report_date: reportDate,
    timezone: tz,
    title,
    summary_text: summaryText,
    recommended_first_priority: recommendedFirstPriority,
    sections,
    speech_text: speechText,
    source_metadata: { managerV1: review },
    generated_by: params.generatedBy || 'manual',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const creative = buildCreativeBriefingView(
    draftForCreative,
    'auto',
    todayMorningBenchmark
  );
  const conversationalSpeechText = cleanTextForSpeech(creative.spokenScript, {
    maxLength: 2400,
  });

  try {
    return await params.store.upsertBriefingReport(
      params.userId,
      params.reportType,
      reportDate,
      {
        timezone: tz,
        title,
        summary_text: summaryText,
        recommended_first_priority: recommendedFirstPriority,
        sections,
        speech_text: conversationalSpeechText || speechText,
        source_metadata: {
          managerV1: review,
          generatedAt: new Date().toISOString(),
          calendarConnected,
          gmailConnected: gmailHighlights.connected,
          gmailUnreadCount: gmailHighlights.messages.filter((m) => m.isUnread !== false).length,
          taskCountEvaluated: tasks.length,
          calendarEventsTodayCount: todayEvents.length,
          completedTodayEvidenceCount: completedTodayTasks.length,
          autoPersona: creative.persona,
          autoPersonaReason: creative.autoReason,
          dayTheme: creative.dayTheme.label,
          oneBoldMove: creative.oneBoldMove,
          morningPriorityCheck: creative.morningVerdict,
        },
        generated_by: params.generatedBy || 'manual',
      }
    );
  } catch (err) {
    throw wrapBriefingStageError('briefing_upsert', err, 'briefing_reports');
  }
}
