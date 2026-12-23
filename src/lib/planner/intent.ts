/**
 * Client-safe planner constants and intent detection helpers.
 * Runs BEFORE keyword routers (`planCommand`, calendar resolver, `isTaskDeletionIntent`, desktop control).
 */

export const CHAT_MESSAGE_MAX_CHARS = 30_000;

export const CHAT_MESSAGE_TOO_LONG_ERROR =
  'Your message exceeds the 30,000 character limit. Please shorten it or split it into smaller sections.';

const NEGATED_DELETE_REGEX =
  /\b(?:never|don'?t|do\s+not|cannot|can'?t|shouldn'?t|should\s+not|mustn'?t|must\s+not|not\s+to|without|avoid|no)\s+(?:\w+\s+){0,2}(?:delete|remove|trash|clear|erase|drop)\b/i;

const POSITIVE_DELETE_VERB_REGEX = /\b(?:delete|remove|trash|clear|erase|drop)\b/i;

const DATE_RANGE_REGEX =
  /(?:\b\d{4}-\d{2}-\d{2}\b[\s\S]{0,60}\b\d{4}-\d{2}-\d{2}\b)|(?:\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?\s*(?:to|-|–|—|through|until|till)\s*\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?\b)/i;

const TIME_BLOCK_REGEX = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g;

const PLANNING_SIGNAL_PATTERNS: RegExp[] = [
  /\b(?:timetable|time\s*table|daily\s+schedule|study\s+plan|month\s+plan|full\s+month|preparation\s+plan|prep\s+plan|revision\s+plan)\b/i,
  /\b(?:mock\s*tests?|full\s+syllabus\s+mock|part\s+test|chapter\s+test)\b/i,
  /\b(?:1\s*\/\s*3\s*\/\s*7|spaced\s+revision|revision\s+rule|revision\s+cycle|day\s*\+\s*1)\b/i,
  /\b(?:daily\s+(?:study\s+)?goal|target\s+score|hours?\s+per\s+day|minutes?\s+per\s+day|mins?\s+per\s+day|study\s+hours)\b/i,
  /\b(?:chapters?|syllabus|physics|chemistry|maths?|mathematics|organic|inorganic|mechanics|electrostatics|calculus|jee|neet|gate|upsc)\b/i,
  /\b(?:asia\/kolkata|ist|gmt\+5:30)\b/i,
  /\b(?:no\s+new\s+chapters?|never\s+remove|do\s+not\s+delete|intentionally\s+skipped|skip(?:ped)?\s+chapters?)\b/i,
  /\b(?:morning\s+briefing|nightly\s+review|push\s+notification|reminder)\b/i,
  /\b(?:slot|block|template|routine|weekday|weekend|buffer|rest\s+day)\b/i,
];

const EXPLICIT_PLANNER_COMMAND_REGEX =
  /^(?:\/plan\b|planner(?:\s+mode)?\s*:|plan\s+my\s+(?:month|week|prep|preparation|study\s+schedule)|create\s+a\s+(?:full\s+)?(?:month|multi[- ]week|jee|study)\s+plan|schedule\s+a\s+full\s+month)/i;

const EXPLICIT_NON_PLANNER_SHORT_REGEX =
  /^(?:open|launch|start|stop|describe|what(?:'s| is) on my screen)\b/i;

const EXPLICIT_SINGLE_TASK_DELETE_REGEX =
  /^(?:please\s+)?(?:delete|remove|trash|clear|erase|drop)\s+(?:my\s+|the\s+|all\s+)?(?:completed\s+|done\s+)?task/i;

const SHORT_PLANNER_FOLLOWUP_REGEX =
  /\b(?:skip|completed|complete|done|in\s+progress|not\s+started|needs?\s+revision|move|shift|swap|change|update|replace|add|remove|instead|buffer|mock|revision|chapter|timetable|slot|block|start\s+time|end\s+time|goal|target|date|timezone|ist|keep|leave|yes|yep|yeah|ok|okay|looks\s+good|all\s+good|go\s+ahead|proceed|continue|default|assume|use\s+defaults)\b/i;

/**
 * Returns true if the message contains a negated deletion phrase like
 * "never remove completed records" or "do not delete tasks", and NO
 * independent un-negated deletion request on a task command.
 */
export function hasNegatedDeletionClause(message: string): boolean {
  return NEGATED_DELETE_REGEX.test(message);
}

/**
 * Checks whether a short message is an unambiguous task deletion instruction.
 */
export function hasUnnegatedDeleteVerb(message: string): boolean {
  const withoutNegated = message.replace(
    new RegExp(NEGATED_DELETE_REGEX.source, 'gi'),
    ' '
  );
  return POSITIVE_DELETE_VERB_REGEX.test(withoutNegated);
}

/**
 * Detects whether a message is a long / structured planning instruction that
 * should be handled by Planner Mode instead of keyword routers.
 */
export function isLongPlanningInstruction(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;

  if (EXPLICIT_PLANNER_COMMAND_REGEX.test(trimmed)) {
    return true;
  }

  // Short single commands (e.g., "add task X", "delete task Y", "open Chrome") never trigger planner mode
  if (trimmed.length < 320 && !DATE_RANGE_REGEX.test(trimmed)) {
    return false;
  }

  let signals = 0;
  for (const pattern of PLANNING_SIGNAL_PATTERNS) {
    if (pattern.test(trimmed)) signals += 1;
  }

  const hasDateRange = DATE_RANGE_REGEX.test(trimmed);
  if (hasDateRange) signals += 2;

  const timeMatches = trimmed.match(TIME_BLOCK_REGEX) || [];
  if (timeMatches.length >= 3) signals += 2;
  else if (timeMatches.length >= 1) signals += 1;

  const lineCount = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  if (lineCount >= 6) signals += 1;

  // Very long structured messages with planning signals go to planner
  if (trimmed.length >= 900 && signals >= 2) {
    return true;
  }

  // Medium-length instructions with a date range or strong timetable/plan structure
  if (trimmed.length >= 320 && signals >= 4) {
    return true;
  }

  // Even shorter explicit date-range + plan/timetable instructions
  if (hasDateRange && signals >= 3 && /\b(?:schedule|plan|timetable|tasks?|chapters?|mock)\b/i.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * When an active planner draft exists (awaiting clarification answers or revisions
 * before approval), determine whether the user's next chat message should refine
 * that draft rather than hitting unrelated keyword routers.
 */
export function isPlannerDraftReply(message: string, hasActiveDraft: boolean): boolean {
  if (!hasActiveDraft) return false;
  const trimmed = message.trim();
  if (!trimmed) return false;

  if (isLongPlanningInstruction(trimmed)) return true;

  // Let explicit desktop launches or direct single-task deletion pass through normally
  if (EXPLICIT_NON_PLANNER_SHORT_REGEX.test(trimmed)) return false;
  if (EXPLICIT_SINGLE_TASK_DELETE_REGEX.test(trimmed) && trimmed.length < 120) return false;
  if (/^what(?:'s| is)\s+(?:on\s+my\s+calendar|my\s+schedule|the\s+weather|the\s+time)/i.test(trimmed)) {
    return false;
  }

  // Explicit planner prefix or revision/clarification vocabulary
  if (/^(?:draft|plan|revise|planner)\s*:/i.test(trimmed)) return true;
  if (SHORT_PLANNER_FOLLOWUP_REGEX.test(trimmed)) return true;

  // Multi-line checklist answers (e.g., "1. completed\n2. skipped\n3. in progress")
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length >= 2 && lines.some((l) => /^\s*(?:\d+[.)]|[-*])\s+/.test(l))) {
    return true;
  }

  return false;
}
