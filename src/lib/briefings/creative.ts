import { managerBrief } from './manager';
import type { ArcCompanionState } from '@/components/brand/ArcCompanion';
import type { BriefingReport } from '@/lib/types';

export type BriefingPersona =
  | 'executive'
  | 'witty'
  | 'calm'
  | 'flash'
  | 'victory';

export type BriefingPersonaChoice = 'auto' | BriefingPersona;

export interface AutoPersonaSelection {
  persona: BriefingPersona;
  reason: string;
}

export interface BriefingMorningVerdict {
  status: 'nailed' | 'partial' | 'pending' | 'no_morning';
  headline: string;
  detail: string;
  matchedTasks: number;
  totalMorningTasks: number;
}

export interface BriefingChapter {
  id: 'overview' | 'priorities' | 'schedule' | 'study' | 'inbox' | 'tomorrow';
  label: string;
  text: string;
  mood: ArcCompanionState;
}

export interface CreativeBriefingView {
  persona: BriefingPersona;
  personaLabel: string;
  autoReason: string;
  greeting: string;
  dayTheme: {
    label: string;
    tone: 'accent' | 'green' | 'amber' | 'red' | 'neutral';
    summary: string;
  };
  oneBoldMove: string;
  biggestTrap: string | null;
  quote: {
    text: string;
    author: string;
  };
  morningVerdict: BriefingMorningVerdict | null;
  chapters: BriefingChapter[];
  spokenScript: string;
  defaultMood: ArcCompanionState;
}

export const PERSONA_LABELS: Record<BriefingPersona, string> = {
  executive: 'Executive',
  witty: 'Witty',
  calm: 'Calm Coach',
  flash: '30s Flash',
  victory: 'Victory',
};

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function pickVariant<T>(items: readonly T[], seed: string): T {
  return items[stableHash(seed) % items.length];
}

function getLocalHour(report: BriefingReport, now = new Date()): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hour12: false,
      timeZone: report.timezone || 'Asia/Kolkata',
    });
    const parsed = Number.parseInt(formatter.format(now), 10);
    return Number.isFinite(parsed) ? parsed % 24 : 9;
  } catch {
    return report.report_type === 'nightly' ? 21 : 8;
  }
}

function getFirstDeadlineEmail(report: BriefingReport) {
  return (
    report.sections.gmailHighlights.messages.find(
      (m) => m.category === 'deadline'
    ) ||
    report.sections.gmailHighlights.messages.find(
      (m) => m.category === 'academic'
    ) ||
    report.sections.gmailHighlights.messages[0] ||
    null
  );
}

export function pickAutoGreetingPersona(
  report: BriefingReport,
  now = new Date()
): AutoPersonaSelection {
  const hour = getLocalHour(report, now);
  const overdueCount = report.sections.prioritiesAndTasks.overdue.length;
  const completedCount = report.sections.prioritiesAndTasks.completedToday?.length || 0;
  const eventsCount = report.sections.calendarSummary.events.length;
  const conflictsCount = report.sections.calendarSummary.conflicts.length;
  const studyDone = report.sections.studySummary.completedTodayMinutes;
  const studyTarget = report.sections.studySummary.targetMinutes || 240;
  const hasUpcomingExamSoon = report.sections.studySummary.activeExams.some((ex) => {
    if (!ex.examDate) return false;
    const diffMs = Date.parse(`${ex.examDate}T00:00:00Z`) - Date.parse(`${report.report_date}T00:00:00Z`);
    const days = diffMs / 86_400_000;
    return Number.isFinite(days) && days >= 0 && days <= 10;
  });

  if (
    report.report_type === 'nightly' &&
    (studyDone >= studyTarget || completedCount >= 4)
  ) {
    return {
      persona: 'victory',
      reason:
        studyDone >= studyTarget
          ? 'Daily study target crushed'
          : `${completedCount} tasks cleared today`,
    };
  }

  if (eventsCount >= 5 || conflictsCount >= 2) {
    return {
      persona: 'flash',
      reason:
        conflictsCount >= 2
          ? `${conflictsCount} schedule overlaps`
          : `Packed day (${eventsCount} events)`,
    };
  }

  if (
    (report.report_type === 'nightly' && hour >= 22) ||
    hour < 5 ||
    (hasUpcomingExamSoon && overdueCount >= 4)
  ) {
    return {
      persona: 'calm',
      reason: hasUpcomingExamSoon
        ? 'Exam sprint — steady pace'
        : 'Late-night grounding mode',
    };
  }

  if (
    overdueCount >= 2 ||
    (report.report_type === 'nightly' && studyDone === 0 && completedCount === 0)
  ) {
    return {
      persona: 'witty',
      reason:
        overdueCount >= 2
          ? `${overdueCount} overdue tasks nudging you`
          : 'Light nudge for a quiet day',
    };
  }

  return {
    persona: 'executive',
    reason:
      report.report_type === 'morning'
        ? 'Clean morning launch'
        : 'Crisp evening debrief',
  };
}

function buildGreetingLine(
  report: BriefingReport,
  persona: BriefingPersona
): string {
  const seed = `${report.report_date}:${report.report_type}:${persona}`;
  const isMorning = report.report_type === 'morning';

  const banks: Record<BriefingPersona, { morning: string[]; nightly: string[] }> = {
    executive: {
      morning: [
        'Mission launch, Boss — your board is briefed.',
        'Good morning, Boss. Signal clear, plan locked.',
        'Good morning, Boss. Desk is clear and coffee’s optional — let’s move.',
      ],
      nightly: [
        'Good evening, Boss. Debrief ready — let’s score the day.',
        'Good evening, Boss. Closing the loop on today.',
        'Nightly readout logged, Boss — sharp and honest.',
      ],
    },
    witty: {
      morning: [
        'Rise and conquer, Boss — your tasks didn’t finish themselves overnight.',
        'Morning, Boss. I brought coffee-grade honesty and zero fluff.',
        'Plot twist, Boss: today’s actually a great day to crush the backlog.',
      ],
      nightly: [
        'Time for the plot summary, Boss — let’s see who won today.',
        'Curtain call, Boss! Receipts from today are officially in.',
        'Evening audit time, Boss — no judgment, just slightly raised eyebrows.',
      ],
    },
    calm: {
      morning: [
        'Good morning, Boss. Take one clean breath — one strong block changes the day.',
        'Good morning, Boss. Steady pace, sharp focus, zero panic.',
        'Morning, Boss. Slow is smooth, and smooth is fast — start with one win.',
      ],
      nightly: [
        'Breathe out, Boss. Today is done — let’s sort tomorrow gently.',
        'Quiet wrap-up, Boss. Progress counts even when it feels messy.',
        'Good night soon, Boss. Let’s close open loops and rest properly.',
      ],
    },
    flash: {
      morning: [
        'Packed day, Boss — 30-second speed brief, straight to the move.',
        'No fluff, Boss. High-traffic calendar ahead — eyes up.',
        'Rapid brief, Boss: hit the priority, dodge the clash, keep moving.',
      ],
      nightly: [
        'Quick verdict, Boss — what landed, what rolled, what’s first tomorrow.',
        '30-second wrap, Boss: score locked, tomorrow queued.',
        'Fast debrief, Boss, before you power down.',
      ],
    },
    victory: {
      morning: [
        'Momentum looks good on you, Boss. Let’s stack another win.',
        'You’re walking in hot today, Boss — keep the engine humming.',
        'Strong energy on the board, Boss. Let’s turn it into a statement day.',
      ],
      nightly: [
        'Big day, Boss — you actually backed up the talk.',
        'Gold-star debrief unlocked, Boss. Take a bow, then rest.',
        'Certified heater of a day, Boss. Tomorrow gets the tailwind.',
      ],
    },
  };

  return pickVariant(
    isMorning ? banks[persona].morning : banks[persona].nightly,
    seed
  );
}

function buildDayTheme(report: BriefingReport): CreativeBriefingView['dayTheme'] {
  const overdue = report.sections.prioritiesAndTasks.overdue.length;
  const conflicts = report.sections.calendarSummary.conflicts.length;
  const events = report.sections.calendarSummary.events.length;
  const freeSlots = report.sections.calendarSummary.freeSlots.length;
  const studyDone = report.sections.studySummary.completedTodayMinutes;
  const studyTarget = report.sections.studySummary.targetMinutes || 240;
  const dueExams = report.sections.studySummary.activeExams.filter((ex) => {
    if (!ex.examDate) return false;
    const days =
      (Date.parse(`${ex.examDate}T00:00:00Z`) -
        Date.parse(`${report.report_date}T00:00:00Z`)) /
      86_400_000;
    return Number.isFinite(days) && days >= 0 && days <= 7;
  });

  if (report.report_type === 'nightly' && studyDone >= studyTarget) {
    return {
      label: 'Peak Flow',
      tone: 'green',
      summary: `Goal cleared with ${studyDone}m of logged focus.`,
    };
  }
  if (dueExams.length > 0) {
    return {
      label: 'Exam Sprint',
      tone: 'accent',
      summary: `${dueExams[0].name} is within 7 days — protect mock & revision time.`,
    };
  }
  if (conflicts > 0 || overdue >= 4) {
    return {
      label: 'Catch-Up Mode',
      tone: 'amber',
      summary: `${overdue} overdue${conflicts > 0 ? ` · ${conflicts} calendar overlap${conflicts === 1 ? '' : 's'}` : ''}. Clear debt first.`,
    };
  }
  if (events >= 5) {
    return {
      label: 'Packed Schedule',
      tone: 'amber',
      summary: `${events} events on deck — protect your smallest focus pocket.`,
    };
  }
  if (freeSlots >= 2 && overdue <= 1) {
    return {
      label: 'High Leverage',
      tone: 'green',
      summary: `${freeSlots} open deep-work windows ready for big wins.`,
    };
  }
  if (report.report_type === 'nightly') {
    return {
      label: 'Recovery Night',
      tone: 'neutral',
      summary: 'Close the tabs, set one priority, recharge for tomorrow.',
    };
  }
  return {
    label: 'Light & Clean',
    tone: 'accent',
    summary: 'Calm board — ideal for deep focus or clearing a tricky chapter.',
  };
}

function buildQuote(
  themeLabel: string,
  seed: string
): { text: string; author: string } {
  const quotesByTheme: Record<string, Array<{ text: string; author: string }>> = {
    'Peak Flow': [
      { text: 'Consistency compounds louder than intensity ever will.', author: 'ARC Desk' },
      { text: 'Success is the sum of small efforts, repeated day in and day out.', author: 'Robert Collier' },
    ],
    'Exam Sprint': [
      { text: 'Under pressure, you don’t rise to the occasion — you fall to your training.', author: 'Archilochus' },
      { text: 'Master the fundamentals until the hard problems start looking familiar.', author: 'ARC Desk' },
    ],
    'Catch-Up Mode': [
      { text: 'You don’t need a perfect day — you need one finished task to restart momentum.', author: 'ARC Desk' },
      { text: 'Amateurs sit and wait for inspiration; the rest of us just get up and go to work.', author: 'Stephen King' },
    ],
    'Packed Schedule': [
      { text: 'Protect the hours that build your future from the minutes that merely fill your day.', author: 'ARC Desk' },
      { text: 'Focus is saying no to a hundred good ideas.', author: 'Steve Jobs' },
    ],
    'High Leverage': [
      { text: 'Give me six hours to chop down a tree and I will spend the first four sharpening the axe.', author: 'Abraham Lincoln' },
      { text: 'Big results come from doing the obvious hard thing before noon.', author: 'ARC Desk' },
    ],
    'Recovery Night': [
      { text: 'Rest is part of the rep, not a break from it.', author: 'ARC Desk' },
      { text: 'Close today cleanly so tomorrow doesn’t wake up carrying yesterday’s dust.', author: 'ARC Desk' },
    ],
    'Light & Clean': [
      { text: 'Clarity beats speed when the runway is open.', author: 'ARC Desk' },
      { text: 'How we spend our days is, of course, how we spend our lives.', author: 'Annie Dillard' },
    ],
  };

  const pool = quotesByTheme[themeLabel] || quotesByTheme['Light & Clean'];
  return pickVariant(pool, seed);
}

export function evaluateMorningVerdict(
  nightlyReport: BriefingReport,
  morningReport: BriefingReport | null | undefined
): BriefingMorningVerdict | null {
  if (nightlyReport.report_type !== 'nightly') return null;

  const stored = nightlyReport.source_metadata?.morningPriorityCheck;
  if (
    stored &&
    typeof stored === 'object' &&
    'status' in stored &&
    'headline' in stored &&
    'detail' in stored
  ) {
    return stored as BriefingMorningVerdict;
  }

  if (!morningReport) {
    return {
      status: 'no_morning',
      headline: 'No morning benchmark saved today',
      detail: 'Generate tomorrow’s Morning Briefing to unlock automatic morning-to-night promise checks.',
      matchedTasks: 0,
      totalMorningTasks: 0,
    };
  }

  const morningTop = morningReport.sections.prioritiesAndTasks.topThree;
  const completedIds = new Set(
    (nightlyReport.sections.prioritiesAndTasks.completedToday || []).map((t) => t.id)
  );
  const completedTitles = (
    nightlyReport.sections.prioritiesAndTasks.completedToday || []
  ).map((t) => t.title.toLowerCase());

  const matched = morningTop.filter(
    (t) => completedIds.has(t.id) || completedTitles.includes(t.title.toLowerCase())
  );
  const studyDone = nightlyReport.sections.studySummary.completedTodayMinutes;

  if (morningTop.length > 0 && matched.length === morningTop.length) {
    return {
      status: 'nailed',
      headline: `Clean sweep — ${matched.length}/${morningTop.length} morning priorities cleared`,
      detail: `You promised ${morningTop.length} top moves this morning and ticked every single one${studyDone > 0 ? ` with ${studyDone}m of focus logged` : ''}.`,
      matchedTasks: matched.length,
      totalMorningTasks: morningTop.length,
    };
  }

  if (matched.length > 0) {
    const remaining = morningTop.find((t) => !matched.includes(t));
    return {
      status: 'partial',
      headline: `${matched.length} of ${morningTop.length} morning priorities closed`,
      detail: remaining
        ? `Strong movement. Roll "${remaining.title}" into tomorrow’s opening slot.`
        : 'Nice progress on today’s morning plan.',
      matchedTasks: matched.length,
      totalMorningTasks: morningTop.length,
    };
  }

  if (morningTop.length > 0) {
    return {
      status: 'pending',
      headline: `Morning’s top ${morningTop.length} are still open`,
      detail: `Start tomorrow fresh by finishing "${morningTop[0].title}" before checking anything else.`,
      matchedTasks: 0,
      totalMorningTasks: morningTop.length,
    };
  }

  return {
    status: studyDone > 0 ? 'nailed' : 'pending',
    headline:
      studyDone > 0
        ? `Momentum check: ${studyDone}m logged today`
        : 'Quiet day — zero focus sessions recorded',
    detail: 'Set a clear Top 3 tomorrow morning so ARC can grade your follow-through.',
    matchedTasks: 0,
    totalMorningTasks: 0,
  };
}

function buildOneBoldMove(report: BriefingReport): string {
  const overdue = report.sections.prioritiesAndTasks.overdue;
  const top = report.sections.prioritiesAndTasks.topThree;
  const revs = report.sections.studySummary.dueRevisions;
  const free = report.sections.calendarSummary.freeSlots;
  const deadlineEmail = report.sections.gmailHighlights.messages.find(
    (m) => m.category === 'deadline'
  );

  if (report.report_type === 'morning') {
    if (overdue.length > 0 && free.length > 0) {
      return `Use ${free[0]} to knock out "${overdue[0].title}" and kill the backlog early.`;
    }
    if (top.length > 0 && free.length > 0) {
      return `Lock ${free[0]} exclusively for "${top[0].title}" — phone away.`;
    }
    if (top.length > 0) {
      return `Finish "${top[0].title}" before opening any extra tabs or feeds.`;
    }
    if (revs.length > 0) {
      return `Clear revision "${revs[0].title}" in one clean sprint.`;
    }
    if (deadlineEmail) {
      return `Handle email from ${deadlineEmail.from}: "${deadlineEmail.subject}".`;
    }
    return report.recommended_first_priority || 'Pick one 60-minute deep-work target and defend it.';
  }

  if (overdue.length > 0) {
    return `Queue "${overdue[0].title}" as tomorrow’s non-negotiable block #1.`;
  }
  const tmr = report.sections.tomorrowPreview;
  if (tmr?.tasksDue?.length) {
    return `Stage your workspace for "${tmr.tasksDue[0].title}" before sleeping.`;
  }
  return report.recommended_first_priority || 'Set tomorrow’s top 3 before powering down.';
}

function buildBiggestTrap(report: BriefingReport): string | null {
  const conflicts = report.sections.calendarSummary.conflicts;
  const overdue = report.sections.prioritiesAndTasks.overdue;
  const overdueRevs = report.sections.studySummary.dueRevisions.filter((r) => r.overdue);
  const deadlineEmail = report.sections.gmailHighlights.messages.find(
    (m) => m.category === 'deadline'
  );
  const studyDone = report.sections.studySummary.completedTodayMinutes;

  if (conflicts.length > 0) {
    return `Schedule collision: ${conflicts[0]}. Resolve it before it breaks your flow.`;
  }
  if (overdue.length >= 3) {
    return `Backlog creep: ${overdue.length} overdue tasks waiting — don’t add new ones until 1–2 drop off.`;
  }
  if (overdueRevs.length > 0) {
    return `Revision slip: ${overdueRevs.length} overdue revision${overdueRevs.length === 1 ? '' : 's'} (starting with "${overdueRevs[0].title}").`;
  }
  if (deadlineEmail) {
    return `Inbox deadline flag: "${deadlineEmail.subject}" from ${deadlineEmail.from}.`;
  }
  if (report.report_type === 'nightly' && studyDone === 0) {
    return 'Zero study timer sessions logged today — protect the very first morning block tomorrow.';
  }
  return null;
}

export function buildBriefingChapters(
  report: BriefingReport,
  persona: BriefingPersona,
  greeting: string,
  boldMove: string,
  biggestTrap: string | null,
  morningVerdict: BriefingMorningVerdict | null
): BriefingChapter[] {
  const isMorning = report.report_type === 'morning';
  const events = report.sections.calendarSummary.events;
  const freeSlots = report.sections.calendarSummary.freeSlots;
  const conflicts = report.sections.calendarSummary.conflicts;
  const top = report.sections.prioritiesAndTasks.topThree;
  const overdue = report.sections.prioritiesAndTasks.overdue;
  const completed = report.sections.prioritiesAndTasks.completedToday || [];
  const study = report.sections.studySummary;
  const gmail = report.sections.gmailHighlights;
  const tmr = report.sections.tomorrowPreview;
  const topEmail = getFirstDeadlineEmail(report);

  const overviewMood: ArcCompanionState =
    persona === 'victory'
      ? 'excited'
      : persona === 'calm' && !isMorning
        ? 'sleepy'
        : persona === 'witty'
          ? 'wink'
          : 'speaking';

  const chapters: BriefingChapter[] = [];

  if (persona === 'flash') {
    const flashLine = [
      greeting,
      `Your bold move: ${boldMove}`,
      biggestTrap ? `Watch out: ${biggestTrap}` : '',
      topEmail ? `Email flag: ${topEmail.subject} from ${topEmail.from}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return [
      {
        id: 'overview',
        label: '30s Flash',
        text: flashLine,
        mood: biggestTrap ? 'focused' : overviewMood,
      },
    ];
  }

  chapters.push({
    id: 'overview',
    label: 'Overview',
    text: isMorning
      ? `${greeting} You have ${report.sections.prioritiesAndTasks.totalOpenCount} open tasks, ${events.length} calendar events, and a ${study.targetMinutes}-minute study target today. ${boldMove}`
      : `${greeting} ${morningVerdict && morningVerdict.status !== 'no_morning' ? morningVerdict.headline + '. ' : ''}Today you closed ${completed.length} task${completed.length === 1 ? '' : 's'} and logged ${study.completedTodayMinutes} minutes of focused study.`,
    mood: overviewMood,
  });

  if (top.length > 0 || overdue.length > 0) {
    chapters.push({
      id: 'priorities',
      label: 'Priorities',
      text: [
        top.length > 0
          ? `First up on your priority board: ${top.map((t) => t.title).join(', ')}.`
          : '',
        overdue.length > 0
          ? persona === 'witty'
            ? `Heads up — ${overdue.length} overdue item${overdue.length === 1 ? ' is' : 's are'} giving you the side-eye, starting with ${overdue[0].title}.`
            : `There are ${overdue.length} overdue task${overdue.length === 1 ? '' : 's'}, starting with ${overdue[0].title}.`
          : 'Zero overdue tasks right now — keep it clean.',
      ]
        .filter(Boolean)
        .join(' '),
      mood: overdue.length > 0 ? 'thinking' : 'focused',
    });
  }

  if (events.length > 0 || conflicts.length > 0 || freeSlots.length > 0) {
    chapters.push({
      id: 'schedule',
      label: 'Schedule',
      text: [
        events.length > 0
          ? `On your calendar: ${events.length} event${events.length === 1 ? '' : 's'}, kicking off with ${events[0].summary} at ${events[0].timeLabel}.`
          : 'Your calendar has no events blocking you today.',
        conflicts.length > 0 ? `Watch this conflict: ${conflicts[0]}.` : '',
        freeSlots.length > 0 ? `Your best open focus window is ${freeSlots[0]}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      mood: conflicts.length > 0 ? 'error' : 'curious',
    });
  }

  chapters.push({
    id: 'study',
    label: 'Study',
    text:
      study.completedTodayMinutes >= study.targetMinutes
        ? `Huge win in Study — you hit ${study.completedTodayMinutes} minutes against your ${study.targetMinutes}-minute target.`
        : `In Study, you are at ${study.completedTodayMinutes} of ${study.targetMinutes} minutes today, with ${study.dueRevisions.length} revision${study.dueRevisions.length === 1 ? '' : 's'} due and ${study.studyTodosPending.length} pending study to-do${study.studyTodosPending.length === 1 ? '' : 's'}.`,
    mood:
      study.completedTodayMinutes >= study.targetMinutes
        ? 'excited'
        : study.dueRevisions.some((r) => r.overdue)
          ? 'thinking'
          : 'focused',
  });

  if (gmail.connected && gmail.messages.length > 0) {
    const unread = gmail.messages.filter((m) => m.isUnread !== false).length;
    const lead = topEmail || gmail.messages[0];
    chapters.push({
      id: 'inbox',
      label: 'Inbox',
      text: `Over in Gmail, I spotted ${gmail.messages.length} highlighted message${gmail.messages.length === 1 ? '' : 's'}${unread > 0 ? `, including ${unread} unread` : ''}. Top item: ${lead.subject} from ${lead.from}.`,
      mood: lead.category === 'deadline' ? 'thinking' : 'curious',
    });
  }

  if (tmr && (!isMorning || tmr.events.length > 0 || tmr.tasksDue.length > 0)) {
    chapters.push({
      id: 'tomorrow',
      label: 'Tomorrow',
      text: `Quick look at tomorrow: ${tmr.events.length} calendar event${tmr.events.length === 1 ? '' : 's'}, ${tmr.tasksDue.length} task${tmr.tasksDue.length === 1 ? '' : 's'} due, and ${tmr.revisionsDue.length} revision${tmr.revisionsDue.length === 1 ? '' : 's'}. ${isMorning ? '' : boldMove}`.trim(),
      mood: !isMorning ? 'sleepy' : 'curious',
    });
  }

  return chapters;
}

export function buildCreativeBriefingView(
  report: BriefingReport,
  choice: BriefingPersonaChoice = 'auto',
  morningBenchmark?: BriefingReport | null,
  now = new Date()
): CreativeBriefingView {
  const auto = pickAutoGreetingPersona(report, now);
  const persona = choice === 'auto' ? auto.persona : choice;
  const greeting = buildGreetingLine(report, persona);
  const dayTheme = buildDayTheme(report);
  const quote = buildQuote(dayTheme.label, `${report.report_date}:${report.report_type}`);
  const morningVerdict = evaluateMorningVerdict(report, morningBenchmark);
  const oneBoldMove = buildOneBoldMove(report);
  const biggestTrap = buildBiggestTrap(report);
  const chapters = buildBriefingChapters(
    report,
    persona,
    greeting,
    oneBoldMove,
    biggestTrap,
    morningVerdict
  );

  const brief = managerBrief(report);
  if (chapters[0] && brief.review) {
    const salutation = choice === 'auto' ? (report.report_type==='morning'?'Good morning.':'Good evening.') : greeting;
    chapters[0].text = [salutation, brief.conclusion, brief.review.previous, persona==='flash' ? '' : brief.review.projects.slice(0,2).map(p=>p.name+'. '+p.next).join(' ')].filter(Boolean).join(' ');
    chapters[0].label = 'My recommendation';
  }
  const defaultMood: ArcCompanionState =
    morningVerdict?.status === 'nailed' || persona === 'victory'
      ? 'excited'
      : biggestTrap && report.sections.calendarSummary.conflicts.length > 0
        ? 'error'
        : persona === 'calm' && report.report_type === 'nightly'
          ? 'sleepy'
          : persona === 'witty'
            ? 'wink'
            : 'idle';

  return {
    persona,
    personaLabel: PERSONA_LABELS[persona],
    autoReason: choice === 'auto' ? auto.reason : 'Manual override',
    greeting,
    dayTheme,
    oneBoldMove,
    biggestTrap,
    quote,
    morningVerdict,
    chapters,
    spokenScript: chapters.map((c) => c.text).join(' '),
    defaultMood,
  };
}
