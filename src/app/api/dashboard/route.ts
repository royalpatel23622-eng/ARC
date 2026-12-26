import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  addDaysToDateOnly,
  calculateCompletedStudyMinutes,
  calculateProjectProgress,
  calculateSyllabusProgress,
  daysBetweenDateOnly,
  formatLocalDate,
  getCurrentHourInTimezone,
  getGreetingForHour,
  getTodayDateStr,
  partitionRevisions,
} from '@/lib/domain/calculations';
import { ensureQuotesSeeded } from '@/lib/domain/quotes';
import { partitionStudyTasks } from '@/lib/domain/study-tasks';

function formatTimeInTimezone(iso: string, timeZone: string): { label: string; minutes: number } {
  try {
    const dt = new Date(iso);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return {
      label: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      minutes: h * 60 + m,
    };
  } catch {
    return { label: '--:--', minutes: 720 };
  }
}

function parseHHMM(timeStr: string | null | undefined): { label: string; minutes: number } | null {
  if (!timeStr) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim());
  if (!m) return null;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return {
    label: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    minutes: h * 60 + min,
  };
}

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const timeZone = profile.timezone || 'Asia/Kolkata';
  const todayStr = getTodayDateStr(timeZone);
  const nextWeekStr = addDaysToDateOnly(todayStr, 7);
  const hour = getCurrentHourInTimezone(timeZone);

  const [
    tasks,
    projects,
    milestones,
    sessions,
    revisions,
    contacts,
    notes,
    quotes,
    exams,
    subjects,
    chapters,
    topics,
    mockTests,
  ] = await Promise.all([
    repo.list('tasks', auth.user.id, { orderBy: 'created_at', ascending: false }),
    repo.list('projects', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('milestones', auth.user.id),
    repo.list('study_sessions', auth.user.id),
    repo.list('revisions', auth.user.id),
    repo.list('contacts', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    repo.list('notes', auth.user.id, { orderBy: 'updated_at', ascending: false }),
    ensureQuotesSeeded(repo, auth.user.id),
    repo.list('exams', auth.user.id),
    repo.list('subjects', auth.user.id, { orderBy: 'sort_order', ascending: true }),
    repo.list('chapters', auth.user.id),
    repo.list('topics', auth.user.id),
    repo.list('mock_tests', auth.user.id),
  ]);

  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const pinnedTopThree = tasks
    .filter((t) => t.is_top_three && t.status !== 'done')
    .slice(0, 3);

  const todayTasks = tasks.filter(
    (t) =>
      t.status !== 'done' &&
      (t.due_date === todayStr || (t.due_date && t.due_date < todayStr))
  );

  // Completed today (strictly today, never lumped into backlog)
  const completedTodayTasks = tasks.filter(
    (t) =>
      t.status === 'done' &&
      t.completed_at &&
      formatLocalDate(new Date(t.completed_at), timeZone) === todayStr
  );
  const completedTodayCount = completedTodayTasks.length;

  // Daily mission: pinned top 3 first, otherwise top suggested tasks for today
  // Deduplicate by normalized title so the same suggestion never appears twice.
  const dedupeTasksByTitle = (list: typeof tasks) => {
    const seen = new Set<string>();
    const out: typeof tasks = [];
    for (const item of list) {
      const key = item.title.trim().toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= 3) break;
    }
    return out;
  };

  const hasPinnedPriorities = pinnedTopThree.length > 0;
  const missionTasks = hasPinnedPriorities
    ? dedupeTasksByTitle(pinnedTopThree)
    : dedupeTasksByTitle(
        [...todayTasks].sort((a, b) => {
          const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
          const ra = rank[a.priority] ?? 2;
          const rb = rank[b.priority] ?? 2;
          if (ra !== rb) return ra - rb;
          return (a.start_time || '99:99').localeCompare(b.start_time || '99:99');
        })
      );

  const studyMinutesToday = calculateCompletedStudyMinutes(sessions, {
    fromDate: todayStr,
    toDate: todayStr,
    timeZone,
  });

  const studyTargetMinutes = Math.max(0, profile.daily_study_goal_minutes || 0);
  const revParts = partitionRevisions(revisions, todayStr);
  const studyTodoParts = partitionStudyTasks(tasks);

  // Active or paused focus session (real server state)
  const rawActiveSession = sessions.find(
    (s) => s.status === 'active' || s.status === 'paused'
  );
  const activeSession = rawActiveSession
    ? {
        id: rawActiveSession.id,
        mode: rawActiveSession.mode,
        status: rawActiveSession.status,
        startedAt: rawActiveSession.started_at,
        plannedMinutes: rawActiveSession.planned_minutes,
        actualMinutes: rawActiveSession.actual_minutes,
        subjectName: rawActiveSession.subject_id
          ? subjectById.get(rawActiveSession.subject_id)?.name ?? null
          : null,
        taskTitle: rawActiveSession.task_id
          ? taskById.get(rawActiveSession.task_id)?.title ?? null
          : null,
      }
    : null;

  // Syllabus & subject breakdown (real data only)
  const syllabus = calculateSyllabusProgress(subjects, chapters, topics);
  const totalTargetHours = subjects.reduce((acc, s) => acc + Math.max(0, s.target_hours || 0), 0);
  const subjectStudyBreakdown = subjects.slice(0, 4).map((s) => {
    const minutesToday = sessions
      .filter(
        (sess) =>
          sess.subject_id === s.id &&
          sess.status === 'completed' &&
          formatLocalDate(new Date(sess.ended_at || sess.started_at), timeZone) === todayStr
      )
      .reduce((sum, sess) => sum + (sess.actual_minutes || 0), 0);

    const share =
      totalTargetHours > 0
        ? Math.max(0, s.target_hours || 0) / totalTargetHours
        : subjects.length > 0
          ? 1 / subjects.length
          : 0;
    const targetMinutesPerDay =
      studyTargetMinutes > 0 && share > 0 ? Math.round(studyTargetMinutes * share) : 0;
    const subjProg = syllabus.bySubject.find((b) => b.subjectId === s.id);

    return {
      subjectId: s.id,
      name: s.name,
      code: s.code || s.name.slice(0, 1).toUpperCase(),
      color: s.color || '#FF6D1F',
      minutesToday,
      targetMinutesPerDay,
      syllabusPercent: subjProg?.completionPercent ?? 0,
    };
  });

  // Today's real chronological timeline (completed/active sessions + timed/today tasks + revisions due today)
  const todayTimeline: Array<{
    id: string;
    recordId: string;
    kind: 'session' | 'task' | 'revision';
    timeLabel: string;
    sortMinutes: number;
    title: string;
    status: 'completed' | 'active' | 'upcoming' | 'overdue';
    href: string;
    meta: string;
  }> = [];

  for (const sess of sessions) {
    const dateKey = formatLocalDate(new Date(sess.started_at), timeZone);
    if (dateKey !== todayStr && sess.status !== 'active' && sess.status !== 'paused') continue;
    const t = formatTimeInTimezone(sess.started_at, timeZone);
    const subjName = sess.subject_id ? subjectById.get(sess.subject_id)?.name : null;
    todayTimeline.push({
      id: `session-${sess.id}`,
      recordId: sess.id,
      kind: 'session',
      timeLabel: t.label,
      sortMinutes: t.minutes,
      title: subjName ? `${subjName} · Focus session` : 'Focus session',
      status:
        sess.status === 'active' || sess.status === 'paused'
          ? 'active'
          : sess.status === 'completed'
            ? 'completed'
            : 'upcoming',
      href: '/study?tab=focus',
      meta:
        sess.status === 'completed'
          ? `${sess.actual_minutes || sess.planned_minutes}m logged`
          : sess.status === 'paused'
            ? 'Paused'
            : `${sess.planned_minutes}m planned`,
    });
  }

  for (const t of tasks) {
    if (t.due_date !== todayStr) continue;
    if (t.status === 'done' && !t.completed_at?.startsWith(todayStr)) continue;
    const parsed = parseHHMM(t.start_time);
    const subjName = t.subject_id ? subjectById.get(t.subject_id)?.name : null;
    todayTimeline.push({
      id: `task-${t.id}`,
      recordId: t.id,
      kind: 'task',
      timeLabel: parsed ? parsed.label : 'Today',
      sortMinutes: parsed ? parsed.minutes : 1380,
      title: subjName ? `${subjName} · ${t.title}` : t.title,
      status: t.status === 'done' ? 'completed' : 'upcoming',
      href: '/plan',
      meta: t.estimated_minutes ? `~${t.estimated_minutes}m` : t.priority,
    });
  }

  for (const r of revParts.dueToday.slice(0, 4)) {
    const subjName = r.subject_id ? subjectById.get(r.subject_id)?.name : null;
    todayTimeline.push({
      id: `rev-${r.id}`,
      recordId: r.id,
      kind: 'revision',
      timeLabel: '18:00',
      sortMinutes: 1080,
      title: subjName ? `${subjName} · ${r.title}` : r.title,
      status: 'upcoming',
      href: '/study?tab=revisions',
      meta: 'Revision due',
    });
  }

  todayTimeline.sort((a, b) => a.sortMinutes - b.sortMinutes);

  // Genuine 7-day daily momentum + consistency streak
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dailyMomentum = Array.from({ length: 7 }, (_, i) => {
    const offset = i - 6;
    const dateStr = addDaysToDateOnly(todayStr, offset);
    const minutes = calculateCompletedStudyMinutes(sessions, {
      fromDate: dateStr,
      toDate: dateStr,
      timeZone,
    });
    const doneTasks = tasks.filter(
      (t) =>
        t.status === 'done' &&
        t.completed_at &&
        formatLocalDate(new Date(t.completed_at), timeZone) === dateStr
    ).length;
    const studyRatio =
      studyTargetMinutes > 0 ? Math.min(1, minutes / studyTargetMinutes) : minutes > 0 ? 1 : 0;
    const percent = Math.round(studyRatio * 100);
    const dt = new Date(`${dateStr}T12:00:00`);
    return {
      date: dateStr,
      label: dayNames[dt.getDay()] || dateStr.slice(5),
      studyMinutes: minutes,
      completedTasks: doneTasks,
      percent,
      isToday: dateStr === todayStr,
      hasActivity: minutes > 0 || doneTasks > 0,
    };
  });

  // Streak ending today (or yesterday if today just started)
  let streakDays = 0;
  const startIdx = dailyMomentum[6]?.hasActivity ? 6 : 5;
  for (let i = startIdx; i >= 0; i--) {
    if (dailyMomentum[i].hasActivity) streakDays += 1;
    else break;
  }

  // Upcoming deadlines (Tasks, Projects, Exams) + urgency & daysRemaining
  const upcomingDeadlines = [
    ...tasks
      .filter((t) => t.status !== 'done' && t.due_date && t.due_date <= nextWeekStr)
      .map((t) => ({ id: t.id, title: t.title, date: t.due_date!, kind: 'Task', href: '/plan' })),
    ...projects
      .filter((p) => p.status !== 'completed' && p.deadline && p.deadline <= nextWeekStr)
      .map((p) => ({ id: p.id, title: p.name, date: p.deadline!, kind: 'Project', href: '/plan?tab=projects' })),
    ...exams
      .filter((e) => e.is_active && e.exam_date && e.exam_date >= todayStr)
      .map((e) => ({ id: e.id, title: e.name, date: e.exam_date!, kind: 'Exam', href: '/study' })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const followUpsDue = contacts
    .filter((c) => c.next_follow_up_date && c.next_follow_up_date <= nextWeekStr)
    .sort((a, b) => (a.next_follow_up_date || '').localeCompare(b.next_follow_up_date || ''))
    .slice(0, 5);

  const radarItems = [
    ...upcomingDeadlines.map((d) => {
      const daysRemaining = daysBetweenDateOnly(todayStr, d.date);
      return {
        id: `${d.kind}-${d.id}`,
        title: d.title,
        date: d.date,
        daysRemaining,
        urgency:
          daysRemaining < 0
            ? ('overdue' as const)
            : daysRemaining === 0
              ? ('today' as const)
              : daysRemaining <= 2
                ? ('soon' as const)
                : ('upcoming' as const),
        kind: d.kind,
        href: d.href,
      };
    }),
    ...followUpsDue.map((c) => {
      const date = c.next_follow_up_date!;
      const daysRemaining = daysBetweenDateOnly(todayStr, date);
      return {
        id: `followup-${c.id}`,
        title: `Follow up: ${c.name}`,
        date,
        daysRemaining,
        urgency:
          daysRemaining < 0
            ? ('overdue' as const)
            : daysRemaining === 0
              ? ('today' as const)
              : daysRemaining <= 2
                ? ('soon' as const)
                : ('upcoming' as const),
        kind: 'Follow-up',
        href: '/network',
      };
    }),
  ]
    .sort((a, b) => a.daysRemaining - b.daysRemaining)
    .slice(0, 5);

  // Active exam / mission (real record only)
  const rawActiveExam =
    exams.find((e) => e.is_active) ||
    exams.find((e) => e.exam_date && e.exam_date >= todayStr) ||
    exams[0] ||
    null;

  const upcomingMocks = mockTests
    .filter((m) => m.test_date && m.test_date >= todayStr)
    .sort((a, b) => a.test_date.localeCompare(b.test_date));

  const activeExam = rawActiveExam
    ? {
        id: rawActiveExam.id,
        name: rawActiveExam.name,
        examDate: rawActiveExam.exam_date,
        daysRemaining: rawActiveExam.exam_date
          ? daysBetweenDateOnly(todayStr, rawActiveExam.exam_date)
          : null,
        targetScore: rawActiveExam.target_score,
        maxScore: rawActiveExam.max_score,
        syllabusPercent: syllabus.overallPercent,
        completedItems: syllabus.completedCount,
        totalItems: syllabus.totalCount,
        nextRevisionTitle: revParts.dueToday[0]?.title || revParts.overdue[0]?.title || null,
        nextMockName: upcomingMocks[0]?.name || null,
        nextMockDate: upcomingMocks[0]?.test_date || null,
      }
    : null;

  // Transparent Command Score out of 100 (Study 50 + Tasks 30 + Consistency 20)
  const totalTodayTaskPool = todayTasks.length + completedTodayCount;
  const taskRatio = totalTodayTaskPool > 0 ? completedTodayCount / totalTodayTaskPool : 0;
  const studyRatio =
    studyTargetMinutes > 0 ? Math.min(1, studyMinutesToday / studyTargetMinutes) : 0;
  const activeDaysLast7 = dailyMomentum.filter((d) => d.hasActivity).length;
  const consistencyRatio = activeDaysLast7 / 7;

  const studyScore = Math.round(studyRatio * 50);
  const taskScore = Math.round(taskRatio * 30);
  const consistencyScore = Math.round(consistencyRatio * 20);
  const commandScoreTotal = studyScore + taskScore + consistencyScore;

  const dailyProgressPercent =
    totalTodayTaskPool > 0 || studyMinutesToday > 0
      ? Math.round(((taskRatio + studyRatio) / (totalTodayTaskPool > 0 ? 2 : 1)) * 100)
      : 0;

  const projectSummaries = projects
    .filter((p) => p.status !== 'archived')
    .slice(0, 4)
    .map((p) => ({
      ...p,
      progress: calculateProjectProgress(p, milestones, tasks),
    }));

  // Deterministic daily quote from user's saved verified quotes
  let dailyQuote = null;
  if (quotes.length > 0) {
    const favorites = quotes.filter((q) => q.is_favorite);
    const pool = favorites.length > 0 ? favorites : quotes;
    const daySeed = Number(todayStr.replace(/-/g, '')) || 1;
    dailyQuote = pool[daySeed % pool.length];
  }

  return NextResponse.json({
    greeting: getGreetingForHour(hour),
    todayStr,
    timeZone,
    profile,
    runtime: getRuntimeStatus(),
    metrics: {
      studyMinutesToday,
      studyTargetMinutes,
      openTasksCount: tasks.filter((t) => t.status !== 'done').length,
      completedTodayCount,
      overdueTasksCount: tasks.filter(
        (t) => t.status !== 'done' && t.due_date && t.due_date < todayStr
      ).length,
      revisionsDueCount: revParts.overdue.length + revParts.dueToday.length,
      dailyProgressPercent,
    },
    commandScore: {
      score: commandScoreTotal,
      studyScore,
      taskScore,
      consistencyScore,
      activeDaysLast7,
      hasActivity: studyMinutesToday > 0 || completedTodayCount > 0 || activeDaysLast7 > 0,
    },
    activeSession,
    hasPinnedPriorities,
    topThreeTasks: missionTasks,
    todayTasks,
    studyTodos: {
      pending: studyTodoParts.pending.slice(0, 6),
      pendingCount: studyTodoParts.pending.length,
      completedCount: studyTodoParts.completed.length,
    },
    subjectStudyBreakdown,
    todayTimeline: todayTimeline.slice(0, 8),
    dailyMomentum,
    streakDays,
    activeExam,
    radarItems,
    upcomingDeadlines,
    projectSummaries,
    followUpsDue,
    recentContacts: contacts.slice(0, 5),
    recentNotes: notes.slice(0, 5),
    dailyQuote,
  });
}
