import type { BriefingReport } from '@/lib/types';

export type Review = {
  week: string[];
  sources: { name: string; detail: string; href: string }[];
  projects: { name: string; id: string; next: string; evidence: string }[];
  yesterday: string;
  firstName?: string;
  previous?: string;
  completed: number;
  alerts?: {fact:string;reason:string;fix:string;href:string}[];
  isProvisional?: boolean;
  generatedHourLocal?: number;
  activeMinutes?: number;
  focusedMinutes?: number;
  localOnly?: boolean;
  privacyMeta?: {
    containsFinanceTotals: boolean;
    containsAppDurations: boolean;
    localOnlyRespectApplied: boolean;
    retentionNote: string;
  };
};
export function reviewOf(report: BriefingReport) {
  const review = report.source_metadata?.managerV1 as Review | undefined;
  return review?.week && review.sources && review.projects ? review : undefined;
}
export function explainTimeDifferences(params: {
  studyMinutes: number;
  focusedMinutes?: number;
  activeMinutes?: number;
  localOnly?: boolean;
}): string | null {
  const { studyMinutes, focusedMinutes, activeMinutes, localOnly } = params;
  if (localOnly) {
    return 'Local-only privacy mode kept desktop app durations on your device, so active and focused totals reflect only logged/synced sessions.';
  }
  if (activeMinutes == null && focusedMinutes == null) return null;
  const active = Math.max(0, Math.round(activeMinutes ?? 0));
  const focused = Math.max(0, Math.round(focusedMinutes ?? 0));
  const study = Math.max(0, Math.round(studyMinutes ?? 0));
  const notes: string[] = [];
  if (active > focused && active - focused >= 30 && (focused === 0 || (active - focused) / active >= 0.25)) {
    notes.push(`Active time (${active}m) exceeds focused time (${focused}m) because active time includes general tracked apps, browsing, and unattributed tools — not just study or coding blocks.`);
  }
  if (focused > study && focused - study >= 30) {
    notes.push(`Focused time (${focused}m) is higher than logged study (${study}m) because focused work includes coding, content, and project blocks outside the Study timer.`);
  } else if (study > focused && study - focused >= 30) {
    notes.push(`Logged study (${study}m) exceeds tracked focused time (${focused}m) — timer or manual study logs can be recorded even when desktop tracking is paused or unsynced.`);
  }
  return notes.length > 0 ? notes.join(' ') : null;
}
export function managerBrief(report: BriefingReport) {
  const {studySummary: study, calendarSummary: cal, prioritiesAndTasks: tasks, businessSummary: business, contentStudioSummary: content} = report.sections;
  const nightly = report.report_type === 'nightly';
  const review = reviewOf(report);
  const isProvisional = nightly && Boolean(review?.isProvisional);
  const prod = report.sections.productivitySummary;
  const activeMinutes = review?.activeMinutes ?? prod?.activeMinutesToday;
  const focusedMinutes = review?.focusedMinutes ?? prod?.focusedMinutesToday;
  const timeNote = explainTimeDifferences({
    studyMinutes: study.completedTodayMinutes,
    focusedMinutes,
    activeMinutes,
    localOnly: review?.localOnly,
  });
  const risks: { fact: string; reason: string; fix: string; href: string }[] = [];
  function add(fact: string, reason: string, fix: string, href: string) {
    risks.push({fact,reason,fix,href});
  }
  const overdue = tasks.overdue[0];
  const revision = study.dueRevisions[0];
  if (cal.conflicts[0]) add(cal.conflicts[0], 'Both commitments may need you at the same time.', cal.freeSlots[0] ? `Check whether the flexible event fits ${cal.freeSlots[0]} before moving it.` : 'Identify the fixed event and ask to move the other one.', '/calendar');
  if (overdue) add(`“${overdue.title}” was due ${overdue.dueDate || 'earlier'}.`, 'Adding another commitment could push this further back.', `Check what is blocking “${overdue.title}” and finish its smallest open step.`, '/plan');
  if (revision) add(`${revision.title} is ${revision.overdue?'overdue':'due for revision'}.`, 'Waiting for a long free session can delay recall practice.', `Try five questions on ${revision.title} without notes, then review the misses.`, '/study');
  const short = study.targetMinutes - study.completedTodayMinutes;
  const provisionalNote =
    isProvisional
      ? short > 0
        ? `Provisional check — the day is still in progress. ${short} min of your ${study.targetMinutes} min study target remain open.`
        : 'Provisional check — generated before the day ended, so totals may keep rising.'
      : null;
  // Never judge an unfinished day as a failed day
  if (nightly && !isProvisional && short > 0) add(`Logged study fell ${short} min short of the target.`, 'The log may be incomplete. Check it before changing your plan.', `Check missing sessions, then reserve a short first block tomorrow${study.lowConfidenceChapters[0] ? ' for '+study.lowConfidenceChapters[0].name : ''}.`,'/study');
  if (business.dueFollowUps[0]) add(`A follow-up with ${business.dueFollowUps[0].name} is due.`, 'An unanswered handoff can delay the next step.', 'Read the last interaction and draft one specific question for the contact.', '/network');
  if(review?.alerts) risks.push(...review.alerts);
  const late = [...(content?.upcomingPublishes??[]),...(content?.upcomingRecordings??[])].find(c=>c.overdue);
  if(late) add(`“${late.title}” is past its planned date.`,'The publishing plan may have changed.',`Check the remaining production step for “${late.title}” and update the date.`,'/content');
  const completed = review?.completed ?? tasks.completedToday?.length ?? 0;
  const opening = nightly
    ? isProvisional
      ? `So far today you have closed ${completed} ${completed===1?'task':'tasks'} and logged ${study.completedTodayMinutes} minutes of study.`
      : `You closed ${completed} ${completed===1?'task':'tasks'} and logged ${study.completedTodayMinutes} minutes of study.`
    : review?.yesterday ?? `You have ${tasks.totalOpenCount} open tasks on this report.`;
  const intro = review?.firstName ? review.firstName + ', ' + opening[0].toLowerCase()+opening.slice(1) : opening;
  const conclusion = risks.length ? `${intro} ${risks[0].fact} ${risks[0].reason} ${risks[0].fix}` :
    `${intro} ${provisionalNote ? provisionalNote + ' ' : ''}${nightly && !isProvisional && study.targetMinutes>0 && short<=0?'You met your study target. ':''}${report.recommended_first_priority}`;
  return {conclusion, risks, review, isProvisional, provisionalNote, timeNote};
}
export function savedAnswer(report: BriefingReport, question: string) {
  const { review, conclusion, risks, timeNote, provisionalNote } = managerBrief(report);
  if (/\b(weekly|last seven|this week)\b/i.test(question)) return review?.week.join(' ') || 'Regenerate this briefing to include a weekly review.';
  if (/\b(difference|gap|compare|why.*(active|focus|study))\b/i.test(question) && (timeNote || provisionalNote)) {
    return [provisionalNote, timeNote].filter(Boolean).join(' ');
  }
  if (/\b(fix|challenge|push back|conclusion)\b/i.test(question)) return risks.length ? risks.map(r=>r.fact+' '+r.reason+' '+r.fix).join(' ') : conclusion;
  if (/\b(project|projects|leadsense)\b/i.test(question) && review?.projects.length) {
    const named = review.projects.filter(p=>question.toLowerCase().includes(p.name.toLowerCase()));
    return (named.length ? named : review.projects).map(p=>p.name+' — '+p.evidence+' '+p.next).join(' ');
  }
  const terms: [RegExp,string][] = [
    [/\b(expense|income|savings|finance|money)\b/i,'Money'],
    [/\b(habit|habits)\b/i,'Habits'],[/\b(goals?)\b/i,'Goals'],
    [/\b(mock|mistakes?|retest)\b/i,'Exam practice'],
    [/\b(ideas?|incubator)\b/i,'Ideas'],[/\b(notes?|vault)\b/i,'Vault'],
    [/\b(usage|apps?|browsing|coding|vs code|active time|antigravity)\b/i,'Work & tools'],
    [/\b(recording|videos?|studio|diaries)\b/i,'Startup Diaries'],
    [/\b(sync|connection|tracking)\b/i,'Connections'],
  ];
  const source = terms.find(([pattern])=>pattern.test(question));
  const detail = review?.sources.find(row=>row.name===source?.[1])?.detail ?? null;
  if (detail && source?.[1] === 'Work & tools' && timeNote) {
    return `${detail}. ${timeNote}`;
  }
  return detail;
}
