import { recordHandlingRule, untrustedRecords } from '@/lib/ai/untrusted-records';
import { isAiConfigured } from '@/lib/config';
import { resolveCalendarCommandOrQuery } from '@/lib/ai/calendar-intelligence';
import {
  assertUserAiBudget,
  estimateTokenCount,
  recordModelUsageMetric,
} from '@/models/router';
import { getAiProvider } from '@/lib/ai/provider';
import { extractTemporalInfo } from '@/lib/ai/date-parser';
import {
  isTaskDeletionIntent,
  resolveTaskDeletionQuery,
} from '@/lib/ai/task-deletion';
import {
  isValidCalendarDate,
  llmCommandExtractionSchema,
  structuredPendingActionSchema,
  type CommandDomain,
  type PriorityRecommendation,
  type ValidatedPendingAction,
} from '@/lib/ai/schemas';
import type { ArcRepository } from '@/lib/db/repository';
import {
  addDaysToDateOnly,
  daysBetweenDateOnly,
  getTodayDateStr,
} from '@/lib/domain/calculations';
import type { Exam, Profile, Project, Subject, Task, TaskPriority } from '@/lib/types';

export interface ClarificationOption {
  label: string;
  resolvedCommand: string;
}

export interface CommandInterpretation {
  outcome: 'auto_create' | 'needs_approval' | 'clarify' | 'duplicate' | 'query_answer';
  engineUsed: 'groq-validated' | 'deterministic' | 'deterministic-fallback';
  domain: CommandDomain;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  matchedEntities: {
    subjectId: string | null;
    subjectName: string | null;
    projectId: string | null;
    projectName: string | null;
    examId: string | null;
    examName: string | null;
    examDate: string | null;
  };
  proposedAction: ValidatedPendingAction | null;
  clarificationQuestion: string | null;
  clarificationOptions: ClarificationOption[];
  duplicateTask: { id: string; title: string; due_date: string | null } | null;
  aiWarning: string | null;
}

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'to',
  'for',
  'of',
  'on',
  'in',
  'at',
  'by',
  'with',
  'my',
  'i',
  'need',
  'have',
  'must',
  'should',
  'please',
  'remind',
  'me',
  'about',
  'this',
  'that',
  'upcoming',
  'today',
  'tomorrow',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

export function findFuzzyDuplicateTask(
  tasks: Task[],
  candidateTitle: string,
  dueDate: string | null
): Task | null {
  const exactNorm = candidateTitle.trim().toLowerCase();
  if (!exactNorm) return null;

  const candTokens = new Set(normalizeTokens(candidateTitle));
  for (const t of tasks) {
    if (t.status === 'done') continue;
    const sameDue = (t.due_date || null) === (dueDate || null);
    if (!sameDue) continue;

    if (t.title.trim().toLowerCase() === exactNorm) return t;
    if (candTokens.size === 0) continue;

    const taskTokens = new Set(normalizeTokens(t.title));
    if (taskTokens.size === 0) continue;

    let overlap = 0;
    for (const tok of candTokens) {
      if (taskTokens.has(tok)) overlap += 1;
    }
    const unionSize = new Set([...candTokens, ...taskTokens]).size;
    const jaccard = unionSize > 0 ? overlap / unionSize : 0;
    if (jaccard >= 0.75) return t;
  }
  return null;
}

export function classifyCommandDomain(
  text: string,
  matched?: { subject: Subject | null; project: Project | null }
): CommandDomain {
  const lower = text.toLowerCase();
  if (
    matched?.project ||
    /\b(leadsense|startup diaries|startup|investor|prospect|client|founder|outreach|pitch|deck|episode|venture|crm|revenue|b2b)\b/i.test(
      lower
    )
  ) {
    return 'Business';
  }
  if (
    /\b(expense|expenses|budget|invoice|tax|spend|rupee|inr|rs\.?|payment|savings|ledger|cost|salary|finance|reconcile)\b/i.test(
      lower
    )
  ) {
    return 'Finance';
  }
  if (
    matched?.subject ||
    /\b(physics|chemistry|math|mathematics|calculus|algebra|organic|inorganic|chapter|chapters|pyq|pyqs|syllabus|revision|revise|mock test|exam|allen|jee|study|lecture|formula|flashcard)\b/i.test(
      lower
    )
  ) {
    return 'Study';
  }
  return 'Personal';
}

export function inferTaskPriority(
  text: string,
  dueDate: string | null,
  todayStr: string
): TaskPriority {
  const lower = text.toLowerCase();
  if (/\b(urgent|asap|immediately|critical|right now|emergency)\b/i.test(lower)) {
    return 'urgent';
  }
  if (/\b(low priority|whenever|optional|someday)\b/i.test(lower)) {
    return 'low';
  }
  if (
    /\b(exam|test|mock|allen|jee|investor|prospect|pitch|deadline|submit|deck|client|chapter|chapters)\b/i.test(
      lower
    )
  ) {
    return 'high';
  }
  if (dueDate && daysBetweenDateOnly(todayStr, dueDate) <= 1) {
    return 'high';
  }
  return 'medium';
}

function cleanCommitmentTitle(rawText: string, timeLabel: string | null): string {
  let title = rawText.trim().replace(/[.!?]+$/, '').trim();

  // Strip common imperative / conversational lead-ins cleanly
  title = title
    .replace(/^(i need to|i have to|i must|need to|have to|remember to|please)\s+/i, '')
    .replace(/^(remind me to|make sure to|don't forget to|dont forget to)\s+/i, '')
    .replace(/^(i have a|i have an|schedule a|schedule an|set a reminder to)\s+/i, '');

  // Strip trailing relative timeframe qualifiers for clean card titles
  title = title
    .replace(
      /\s+(today|tonight|tomorrow|day after tomorrow|this week|next week|end of month|this month|on\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|next\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b.*$/i,
      ''
    )
    .replace(/\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?$/i, '')
    .trim();

  if (!title) {
    title = rawText.trim().replace(/[.!?]+$/, '');
  }

  // Capitalize first letter cleanly
  title = title.charAt(0).toUpperCase() + title.slice(1);
  if (timeLabel && /\b(meeting|call|sync|session|appointment)\b/i.test(title)) {
    title = `${title} (${timeLabel})`;
  }
  return title.slice(0, 200);
}

function extractChapterSubtasks(rawText: string, subjectName: string | null): string[] {
  const numWordMap: Record<string, number> = {
    two: 2,
    three: 3,
    four: 4,
    five: 5,
  };
  const match = rawText
    .toLowerCase()
    .match(/\b(\d+|two|three|four|five)\s+(?:\w+\s+)?chapters?\b/i);
  if (!match) return [];
  const count = Number(match[1]) || numWordMap[match[1]] || 0;
  if (count < 2 || count > 5) return [];
  const prefix = subjectName ? `${subjectName} ` : '';
  return Array.from({ length: count }, (_, idx) => `${prefix}Chapter ${idx + 1}`);
}

function matchUserEntities(
  text: string,
  subjects: Subject[],
  projects: Project[],
  exams: Exam[]
) {
  const lower = text.toLowerCase();
  const matchedSubject =
    subjects.find((s) => lower.includes(s.name.toLowerCase())) || null;
  const matchedProject =
    projects.find((p) => lower.includes(p.name.toLowerCase())) || null;

  const activeExams = exams.filter((e) => e.is_active);
  let matchedExam =
    activeExams.find((e) => {
      const words = e.name
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      return words.some((w) => lower.includes(w));
    }) || null;

  // Fallback: if command explicitly says "Allen" look for "allen" across any active exam
  if (!matchedExam && /\ballen\b/i.test(lower)) {
    matchedExam = activeExams.find((e) => /allen/i.test(e.name)) || null;
  }

  return { matchedSubject, matchedProject, matchedExam };
}

function detectAmbiguity(params: {
  rawCommand: string;
  dueDate: string | null;
  hasExplicitTimeframe: boolean;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  matchedExam: Exam | null;
}): {
  question: string;
  options: ClarificationOption[];
  reason: string;
} | null {
  const trimmed = params.rawCommand.trim();
  const lower = trimmed.toLowerCase();

  // 1. Vague pronoun / unspecific placeholder ("Finish it today", "Call him tomorrow", "Do the thing")
  const tokens = normalizeTokens(trimmed);
  const hasVaguePronoun = /\b(it|that|this thing|the thing|something|stuff|him|her|them)\b/i.test(
    lower
  );
  if (hasVaguePronoun && tokens.length <= 2) {
    return {
      reason: 'Vague target reference without a clear deliverable or contact name.',
      question:
        'Your request references something unspecified. What exact task, topic, or contact should ARC schedule?',
      options: [],
    };
  }

  if (tokens.length === 0) {
    return {
      reason: 'Insufficient detail to extract a concrete action.',
      question: 'Please describe the specific task, deadline, or item you want ARC to record.',
      options: [],
    };
  }

  // 2. Exam / mock preparation with no concrete saved date & no explicit date in text
  const mentionsExamPrep = /\b(prepare|prep|study)\b.*\b(test|exam|mock|quiz)\b/i.test(lower) ||
    /\b(upcoming|next)\s+(?:\w+\s+)?(test|exam|mock)\b/i.test(lower);

  if (mentionsExamPrep && !params.hasExplicitTimeframe) {
    if (!params.matchedExam || !params.matchedExam.exam_date) {
      const targetName = trimmed
        .replace(/^(prepare for|study for|prep for)\s+(my\s+)?(upcoming\s+)?/i, '')
        .replace(/[.!?]+$/, '');
      return {
        reason: 'Missing exam date and unconfigured matching exam in Study Center.',
        question: `No saved exam date was found for "${targetName}". When is the test scheduled, or when should preparation start?`,
        options: [
          {
            label: 'Start Today',
            resolvedCommand: `${trimmed.replace(/[.!?]+$/, '')} today`,
          },
          {
            label: 'Schedule Tomorrow',
            resolvedCommand: `${trimmed.replace(/[.!?]+$/, '')} tomorrow`,
          },
          {
            label: 'Target This Week',
            resolvedCommand: `${trimmed.replace(/[.!?]+$/, '')} this week`,
          },
        ],
      };
    }
  }

  // 3. Explicit "Remind me..." without any date or recurrence ("Remind me to review my expenses")
  if (
    /^\s*remind me\b/i.test(lower) &&
    !params.hasExplicitTimeframe &&
    params.recurrence === 'none'
  ) {
    const cleanBase = trimmed.replace(/[.!?]+$/, '');
    return {
      reason: 'Reminder has no target date or cadence.',
      question: `When should ARC remind you to "${cleanCommitmentTitle(cleanBase, null)}"?`,
      options: [
        { label: 'Today', resolvedCommand: `${cleanBase} today` },
        { label: 'Tomorrow', resolvedCommand: `${cleanBase} tomorrow` },
        { label: 'This Weekend', resolvedCommand: `${cleanBase} this week` },
        { label: 'Monthly', resolvedCommand: `${cleanBase} monthly` },
      ],
    };
  }

  return null;
}

async function tryGroqStructuredInterpretation(params: {
  userId: string;
  command: string;
  todayStr: string;
  domainHint: CommandDomain;
  subjects: Subject[];
  projects: Project[];
}): Promise<{
  parsed: ReturnType<typeof llmCommandExtractionSchema.safeParse>['data'] | null;
  warning: string | null;
}> {
  if (!isAiConfigured()) {
    return { parsed: null, warning: null };
  }

  try {
    assertUserAiBudget(params.userId);
    const provider = getAiProvider();
    const startedAt = Date.now();
    const res = await provider.complete({
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content: `Extract one structured command JSON object from the user's message.
Today: ${params.todayStr}.
${recordHandlingRule}
Known names: ${untrustedRecords({subjects: params.subjects.map(s => s.name), projects: params.projects.map(p => p.name)})}
Return ONLY valid JSON matching:
{
  "intent": "task" | "deadline_update" | "prioritize" | "note" | "revision" | "ambiguous",
  "title": "concise action title",
  "domain": "Study" | "Business" | "Personal" | "Finance",
  "priority": "low" | "medium" | "high" | "urgent",
  "due_date": "YYYY-MM-DD or null (NEVER invent a date if not clearly implied; null if unknown)",
  "time_24": "HH:MM or null",
  "estimated_minutes": number or null,
  "subtasks": ["short item"],
  "ambiguous_reason": string or null,
  "clarification_question": string or null
}`,
        },
        { role: 'user', content: params.command },
      ],
    });
    const promptTok = estimateTokenCount(params.command) + 180;
    const completionTok = estimateTokenCount(res.content);
    recordModelUsageMetric({
      userId: params.userId,
      timestamp: new Date().toISOString(),
      provider: 'groq',
      model: res.model || 'groq',
      promptTokens: promptTok,
      completionTokens: completionTok,
      totalTokens: promptTok + completionTok,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    });

    const jsonMatch = res.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        parsed: null,
        warning: 'AI returned unstructured text; used verified deterministic parser.',
      };
    }

    const rawObj = JSON.parse(jsonMatch[0]);
    const validated = llmCommandExtractionSchema.safeParse(rawObj);
    if (!validated.success) {
      return {
        parsed: null,
        warning: 'AI JSON failed schema validation; used verified deterministic parser.',
      };
    }

    if (validated.data.due_date && !isValidCalendarDate(validated.data.due_date)) {
      return {
        parsed: null,
        warning: 'AI returned an invalid calendar date; rejected safely.',
      };
    }

    return { parsed: validated.data, warning: null };
  } catch (err) {
    return {
      parsed: null,
      warning:
        err instanceof Error
          ? `AI enhancement skipped (${err.message.slice(0, 90)}); used verified deterministic parser.`
          : 'AI enhancement unavailable; used verified deterministic parser.',
    };
  }
}

export async function interpretNaturalCommand(params: {
  repo: ArcRepository;
  userId: string;
  profile: Profile;
  rawCommand: string;
  useAiEnhancement?: boolean;
}): Promise<CommandInterpretation> {
  const rawCommand = params.rawCommand.trim();
  const todayStr = getTodayDateStr(params.profile.timezone);

  // Check deterministic Google Calendar queries & event proposals FIRST (never sends private Calendar data to Groq)
  const calRes = await resolveCalendarCommandOrQuery({
    repo: params.repo,
    userId: params.userId,
    profile: params.profile,
    rawText: rawCommand,
  });
  if (calRes.handled) {
    return {
      outcome: calRes.outcome,
      engineUsed: 'deterministic',
      domain: 'Personal',
      confidence: calRes.outcome === 'clarify' ? 'low' : 'high',
      reason: calRes.responseText,
      matchedEntities: {
        subjectId: null,
        subjectName: null,
        projectId: null,
        projectName: null,
        examId: null,
        examName: null,
        examDate: null,
      },
      proposedAction: calRes.outcome === 'needs_approval' ? calRes.proposedAction : null,
      clarificationQuestion: calRes.outcome === 'clarify' ? calRes.clarificationQuestion : null,
      clarificationOptions: calRes.outcome === 'clarify' ? calRes.clarificationOptions : [],
      duplicateTask: null,
      aiWarning: null,
    };
  }

  // Check task deletion intent deterministically first (NEVER auto-executes without explicit approval)
  if (isTaskDeletionIntent(rawCommand)) {
    const deletion = await resolveTaskDeletionQuery(
      params.repo,
      params.userId,
      params.profile,
      rawCommand
    );
    if (deletion.status === 'matched_single' || deletion.status === 'matched_bulk') {
      return {
        outcome: 'needs_approval',
        engineUsed: 'deterministic',
        domain: 'Personal',
        confidence: 'high',
        reason: deletion.responseText,
        matchedEntities: {
          subjectId: null,
          subjectName: null,
          projectId: null,
          projectName: null,
          examId: null,
          examName: null,
          examDate: null,
        },
        proposedAction: deletion.pendingAction,
        clarificationQuestion: null,
        clarificationOptions: [],
        duplicateTask: null,
        aiWarning: null,
      };
    }

    return {
      outcome: 'clarify',
      engineUsed: 'deterministic',
      domain: 'Personal',
      confidence: 'low',
      reason: deletion.responseText,
      matchedEntities: {
        subjectId: null,
        subjectName: null,
        projectId: null,
        projectName: null,
        examId: null,
        examName: null,
        examDate: null,
      },
      proposedAction: null,
      clarificationQuestion: deletion.responseText,
      clarificationOptions:
        deletion.status === 'multiple_matches'
          ? deletion.tasks.slice(0, 4).map((t) => ({
              label: `Delete "${t.title}"`,
              resolvedCommand: `Delete task "${t.title}"`,
            }))
          : [],
      duplicateTask: null,
      aiWarning: null,
    };
  }

  const [subjects, projects, exams, tasks] = await Promise.all([
    params.repo.list('subjects', params.userId),
    params.repo.list('projects', params.userId),
    params.repo.list('exams', params.userId),
    params.repo.list('tasks', params.userId),
  ]);

  const { matchedSubject, matchedProject, matchedExam } = matchUserEntities(
    rawCommand,
    subjects,
    projects,
    exams
  );

  const temporal = extractTemporalInfo(rawCommand, todayStr, params.profile.timezone);
  const domain = classifyCommandDomain(rawCommand, {
    subject: matchedSubject,
    project: matchedProject,
  });

  // 1. Reject explicitly invalid calendar dates immediately (e.g., "2026-02-30" or "Feb 30")
  if (temporal.invalidDateToken) {
    return {
      outcome: 'clarify',
      engineUsed: 'deterministic',
      domain,
      confidence: 'low',
      reason: `Invalid calendar date "${temporal.invalidDateToken}".`,
      matchedEntities: {
        subjectId: matchedSubject?.id || null,
        subjectName: matchedSubject?.name || null,
        projectId: matchedProject?.id || null,
        projectName: matchedProject?.name || null,
        examId: matchedExam?.id || null,
        examName: matchedExam?.name || null,
        examDate: matchedExam?.exam_date || null,
      },
      proposedAction: null,
      clarificationQuestion: `"${temporal.invalidDateToken}" is not a valid calendar date. Which real date should ARC use?`,
      clarificationOptions: [
        {
          label: 'Schedule Today',
          resolvedCommand: rawCommand.replace(temporal.invalidDateToken, 'today'),
        },
        {
          label: 'Schedule Tomorrow',
          resolvedCommand: rawCommand.replace(temporal.invalidDateToken, 'tomorrow'),
        },
      ],
      duplicateTask: null,
      aiWarning: null,
    };
  }

  // 2. Check for Daily Priority recommendation intent
  if (
    /\b(recommend|suggest|what should i|pick)\b.*\b(priorit|top\s*3|focus today)\b/i.test(
      rawCommand
    )
  ) {
    const recs = await recommendDailyPriorities(params.repo, params.userId, params.profile);
    if (recs.length === 0) {
      return {
        outcome: 'clarify',
        engineUsed: 'deterministic',
        domain: 'Personal',
        confidence: 'medium',
        reason: 'No open tasks available to rank for today.',
        matchedEntities: {
          subjectId: null,
          subjectName: null,
          projectId: null,
          projectName: null,
          examId: null,
          examName: null,
          examDate: null,
        },
        proposedAction: null,
        clarificationQuestion:
          'You currently have no open tasks saved. Add or dictate a task first so ARC can rank Top 3 priorities.',
        clarificationOptions: [],
        duplicateTask: null,
        aiWarning: null,
      };
    }

    const proposal: ValidatedPendingAction = {
      type: 'set_daily_priorities',
      summary: `Pin Top ${recs.length} recommended priorities: ${recs.map((r) => r.title).join(', ')}`,
      payload: {
        task_ids: recs.map((r) => r.taskId),
        rationale: recs.map((r) => `${r.title} (${r.reasons.join(', ')})`).join(' | '),
      },
    };
    return {
      outcome: 'needs_approval',
      engineUsed: 'deterministic',
      domain: recs[0].domain,
      confidence: 'high',
      reason: 'Pinning Top 3 priorities updates multiple active tasks and requires approval.',
      matchedEntities: {
        subjectId: null,
        subjectName: null,
        projectId: null,
        projectName: null,
        examId: null,
        examName: null,
        examDate: null,
      },
      proposedAction: proposal,
      clarificationQuestion: null,
      clarificationOptions: [],
      duplicateTask: null,
      aiWarning: null,
    };
  }

  // 3. Check explicit ambiguity BEFORE calling external LLM or creating anything
  const ambiguity = detectAmbiguity({
    rawCommand,
    dueDate: temporal.dueDate,
    hasExplicitTimeframe: temporal.hasExplicitTimeframe,
    recurrence: temporal.recurrence,
    matchedExam,
  });

  if (ambiguity) {
    return {
      outcome: 'clarify',
      engineUsed: 'deterministic',
      domain,
      confidence: 'low',
      reason: ambiguity.reason,
      matchedEntities: {
        subjectId: matchedSubject?.id || null,
        subjectName: matchedSubject?.name || null,
        projectId: matchedProject?.id || null,
        projectName: matchedProject?.name || null,
        examId: matchedExam?.id || null,
        examName: matchedExam?.name || null,
        examDate: matchedExam?.exam_date || null,
      },
      proposedAction: null,
      clarificationQuestion: ambiguity.question,
      clarificationOptions: ambiguity.options,
      duplicateTask: null,
      aiWarning: null,
    };
  }

  // 4. Optional Groq enrichment (validated strictly with Zod, never overriding valid deterministic dates)
  let aiWarning: string | null = null;
  let aiResult: ReturnType<typeof llmCommandExtractionSchema.safeParse>['data'] | null = null;
  let engineUsed: CommandInterpretation['engineUsed'] = 'deterministic';

  if (params.useAiEnhancement !== false && isAiConfigured()) {
    const aiResp = await tryGroqStructuredInterpretation({
      userId: params.userId,
      command: rawCommand,
      todayStr,
      domainHint: domain,
      subjects,
      projects,
    });
    aiResult = aiResp.parsed;
    aiWarning = aiResp.warning;
    if (aiResult) {
      engineUsed = 'groq-validated';
    } else if (aiWarning) {
      engineUsed = 'deterministic-fallback';
    }
  }

  // If AI surfaced genuine intent ambiguity (and didn't contradict a clear temporal phrase)
  if (aiResult?.intent === 'ambiguous' && !temporal.hasExplicitTimeframe) {
    return {
      outcome: 'clarify',
      engineUsed,
      domain: aiResult.domain || domain,
      confidence: 'low',
      reason: aiResult.ambiguous_reason || 'Command requires clarification.',
      matchedEntities: {
        subjectId: matchedSubject?.id || null,
        subjectName: matchedSubject?.name || null,
        projectId: matchedProject?.id || null,
        projectName: matchedProject?.name || null,
        examId: matchedExam?.id || null,
        examName: matchedExam?.name || null,
        examDate: matchedExam?.exam_date || null,
      },
      proposedAction: null,
      clarificationQuestion:
        aiResult.clarification_question ||
        'Could you clarify the target date or exact scope before ARC saves this?',
      clarificationOptions: [],
      duplicateTask: null,
      aiWarning,
    };
  }

  // 5. Resolve date strictly from deterministic anchor, matched saved exam, or validated AI due_date
  let resolvedDueDate = temporal.dueDate;
  if (!resolvedDueDate && matchedExam?.exam_date) {
    // Prepare for upcoming exam scheduled in DB -> suggest starting 1 day before or today if close
    const daysLeft = daysBetweenDateOnly(todayStr, matchedExam.exam_date);
    resolvedDueDate = daysLeft <= 1 ? todayStr : addDaysToDateOnly(matchedExam.exam_date, -1);
  } else if (!resolvedDueDate && aiResult?.due_date && temporal.hasExplicitTimeframe) {
    resolvedDueDate = aiResult.due_date;
  }

  const finalDomain: CommandDomain = aiResult?.domain || domain;
  const finalTitle =
    aiResult?.title && aiResult.title.length >= 3 && !temporal.timeLabel
      ? aiResult.title
      : cleanCommitmentTitle(rawCommand, temporal.timeLabel);
  const priority = inferTaskPriority(rawCommand, resolvedDueDate, todayStr);
  const chapterSubtasks = extractChapterSubtasks(
    rawCommand,
    matchedSubject?.name || (finalDomain === 'Study' ? 'Study' : null)
  );
  const finalSubtasks =
    chapterSubtasks.length > 0 ? chapterSubtasks : aiResult?.subtasks || [];

  // 6. Duplicate check BEFORE creation or approval
  const duplicate = findFuzzyDuplicateTask(tasks, finalTitle, resolvedDueDate);
  if (duplicate) {
    return {
      outcome: 'duplicate',
      engineUsed,
      domain: finalDomain,
      confidence: 'high',
      reason: `Matches existing open task "${duplicate.title}" (${duplicate.due_date || 'unscheduled'}).`,
      matchedEntities: {
        subjectId: matchedSubject?.id || null,
        subjectName: matchedSubject?.name || null,
        projectId: matchedProject?.id || null,
        projectName: matchedProject?.name || null,
        examId: matchedExam?.id || null,
        examName: matchedExam?.name || null,
        examDate: matchedExam?.exam_date || null,
      },
      proposedAction: null,
      clarificationQuestion: null,
      clarificationOptions: [],
      duplicateTask: {
        id: duplicate.id,
        title: duplicate.title,
        due_date: duplicate.due_date,
      },
      aiWarning,
    };
  }

  const candidateAction = structuredPendingActionSchema.parse({
    type: 'create_task',
    summary: `[${finalDomain}] ${finalTitle}${resolvedDueDate ? ` · Due ${resolvedDueDate}` : ''}`,
    payload: {
      title: finalTitle,
      description: matchedExam?.exam_date
        ? `Linked to saved exam ${matchedExam.name} (${matchedExam.exam_date}).`
        : '',
      domain: finalDomain,
      priority,
      due_date: resolvedDueDate,
      reminder_at: temporal.reminderAt,
      is_top_three: false,
      project_id: matchedProject?.id || null,
      goal_id: null,
      subject_id: matchedSubject?.id || null,
      estimated_minutes:
        aiResult?.estimated_minutes ??
        (chapterSubtasks.length > 0 ? chapterSubtasks.length * 45 : null),
      recurrence: temporal.recurrence,
      subtasks: finalSubtasks,
      source_kind: 'command',
      source_excerpt: rawCommand.slice(0, 320),
    },
  });

  // Important/linked exam preparation plans or explicit deadline shifts require explicit approval;
  // clear single-commitment commands auto-create cleanly with full source attribution & Undo.
  const needsExplicitApproval =
    Boolean(matchedExam?.exam_date) || aiResult?.intent === 'deadline_update';

  return {
    outcome: needsExplicitApproval ? 'needs_approval' : 'auto_create',
    engineUsed,
    domain: finalDomain,
    confidence: resolvedDueDate ? 'high' : 'medium',
    reason: needsExplicitApproval
      ? 'Exam-linked preparation plan prepared from your saved exam date; confirm before saving.'
      : 'Clear commitment extracted with validated domain, priority, and source attribution.',
    matchedEntities: {
      subjectId: matchedSubject?.id || null,
      subjectName: matchedSubject?.name || null,
      projectId: matchedProject?.id || null,
      projectName: matchedProject?.name || null,
      examId: matchedExam?.id || null,
      examName: matchedExam?.name || null,
      examDate: matchedExam?.exam_date || null,
    },
    proposedAction: candidateAction,
    clarificationQuestion: null,
    clarificationOptions: [],
    duplicateTask: null,
    aiWarning,
  };
}

/**
 * Pure data-grounded Daily Priority Recommender.
 * Computes Top 3 recommendations strictly from saved user records without inventing scores.
 */
export async function recommendDailyPriorities(
  repo: ArcRepository,
  userId: string,
  profile: Profile
): Promise<PriorityRecommendation[]> {
  const todayStr = getTodayDateStr(profile.timezone);
  const [tasks, projects, subjects, exams] = await Promise.all([
    repo.list('tasks', userId),
    repo.list('projects', userId),
    repo.list('subjects', userId),
    repo.list('exams', userId),
  ]);

  const activeExamSoon = exams.some(
    (e) =>
      e.is_active &&
      e.exam_date &&
      daysBetweenDateOnly(todayStr, e.exam_date) >= 0 &&
      daysBetweenDateOnly(todayStr, e.exam_date) <= 14
  );

  const openTasks = tasks.filter((t) => t.status !== 'done');
  const scored: PriorityRecommendation[] = openTasks.map((t) => {
    let score = 0;
    const reasons: string[] = [];

    if (t.due_date) {
      const diff = daysBetweenDateOnly(todayStr, t.due_date);
      if (diff < 0) {
        score += 45;
        reasons.push(`Overdue (${t.due_date})`);
      } else if (diff === 0) {
        score += 35;
        reasons.push('Due today');
      } else if (diff <= 3) {
        score += 20;
        reasons.push(`Due in ${diff}d`);
      }
    }

    if (t.priority === 'urgent') {
      score += 30;
      reasons.push('Urgent priority');
    } else if (t.priority === 'high') {
      score += 20;
      reasons.push('High priority');
    } else if (t.priority === 'medium') {
      score += 8;
    }

    const proj = projects.find((p) => p.id === t.project_id) || null;
    const subj = subjects.find((s) => s.id === t.subject_id) || null;
    if (proj && proj.status === 'active') {
      score += 10;
      reasons.push(`Venture: ${proj.name}`);
    }
    if (subj && activeExamSoon) {
      score += 15;
      reasons.push(`Exam-linked: ${subj.name}`);
    }
    if (t.is_top_three) {
      score += 5;
      reasons.push('Currently pinned');
    }
    if (reasons.length === 0) {
      reasons.push('Open backlog item');
    }

    const domain = classifyCommandDomain(`${t.title} ${t.description}`, {
      subject: subj,
      project: proj,
    });

    return {
      taskId: t.id,
      title: t.title,
      domain,
      priority: t.priority,
      dueDate: t.due_date,
      score,
      reasons,
    };
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, 3);
}
