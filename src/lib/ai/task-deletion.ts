import { extractTemporalInfo } from '@/lib/ai/date-parser';
import { structuredPendingActionSchema, type ValidatedPendingAction } from '@/lib/ai/schemas';
import {
  hasUnnegatedDeleteVerb,
  isLongPlanningInstruction,
} from '@/lib/planner/intent';
import type { ArcRepository } from '@/lib/db/repository';
import {
  addDaysToDateOnly,
  formatLocalDate,
  getTodayDateStr,
} from '@/lib/domain/calculations';
import type { Profile, Task } from '@/lib/types';

export type TaskDeletionResolution =
  | {
      status: 'matched_single';
      task: Task;
      pendingAction: ValidatedPendingAction;
      responseText: string;
    }
  | {
      status: 'matched_bulk';
      tasks: Task[];
      pendingAction: ValidatedPendingAction;
      responseText: string;
    }
  | {
      status: 'multiple_matches';
      tasks: Task[];
      responseText: string;
    }
  | {
      status: 'not_found';
      responseText: string;
    };

export function isTaskDeletionIntent(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  // Long or multi-section planning instructions must never be treated as deletion requests.
  if (trimmed.length > 280 || isLongPlanningInstruction(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (!/\b(task|tasks)\b/.test(lower)) return false;
  return hasUnnegatedDeleteVerb(trimmed);
}

function normalizePhrase(input: string): string {
  return input
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTargetTitleQuery(rawMessage: string): string {
  // Prefer quoted substring if provided ("Delete my 'Groq Integration Test' task")
  const quoted = rawMessage.match(/["'`]([^"'`]{2,120})["'`]/);
  if (quoted?.[1]) {
    return quoted[1].trim();
  }

  return rawMessage
    .replace(/[.!?]+$/g, '')
    .replace(/^(?:please|can you|could you|arc)\s+/i, '')
    .replace(/^(?:delete|remove|trash|clear|erase|drop)\s+/i, '')
    .replace(/\b(?:my|the|this|that)\s+/gi, ' ')
    .replace(/\b(?:task|tasks)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a natural-language task deletion command strictly against the authenticated
 * user's real saved tasks. Never guesses when multiple tasks match and never fabricates IDs.
 */
export async function resolveTaskDeletionQuery(
  repo: ArcRepository,
  userId: string,
  profile: Profile,
  rawMessage: string
): Promise<TaskDeletionResolution> {
  const allTasks = await repo.list('tasks', userId, { orderBy: 'created_at', ascending: false });
  const todayStr = getTodayDateStr(profile.timezone);
  const lower = rawMessage.toLowerCase();

  // 1. Bulk completed task deletion ("Delete all completed tasks", "Remove done tasks")
  if (/\b(completed|done|finished)\b/.test(lower) && /\b(all|every|completed|done|tasks)\b/.test(lower)) {
    const completed = allTasks.filter((t) => t.status === 'done');
    if (completed.length === 0) {
      return {
        status: 'not_found',
        responseText: 'You have no completed tasks saved right now, so nothing needs to be deleted.',
      };
    }

    const previewNames = completed
      .slice(0, 5)
      .map((t) => `"${t.title}"`)
      .join(', ');
    const moreText = completed.length > 5 ? ` and ${completed.length - 5} more` : '';

    const pendingAction = structuredPendingActionSchema.parse({
      type: 'delete_tasks',
      summary: `Delete ${completed.length} completed task${completed.length === 1 ? '' : 's'}: ${previewNames}${moreText}`,
      payload: {
        task_ids: completed.map((t) => t.id),
        mode: 'bulk_completed',
        reason: 'User requested deletion of all completed tasks.',
      },
    });

    const listLines = completed
      .slice(0, 12)
      .map((t) => `- ${t.title} (completed ${t.completed_at?.slice(0, 10) || 'previously'})`)
      .join('\n');

    return {
      status: 'matched_bulk',
      tasks: completed,
      pendingAction,
      responseText: `I found **${completed.length} completed task${completed.length === 1 ? '' : 's'}**:\n\n${listLines}${
        completed.length > 12 ? `\n- ...and ${completed.length - 12} more` : ''
      }\n\nPlease confirm before ARC permanently deletes them.`,
    };
  }

  // 2. Date-anchored creation/due filter ("Remove the task I created yesterday", "tasks created today")
  const createdAnchor = /\bcreated\b|\badded\b/.test(lower);
  const mentionsYesterday = /\byesterday\b/.test(lower);
  const temporal = extractTemporalInfo(rawMessage, todayStr, profile.timezone);

  if (createdAnchor && (mentionsYesterday || temporal.dueDate)) {
    const targetDate = mentionsYesterday
      ? addDaysToDateOnly(todayStr, -1)
      : temporal.dueDate!;

    const dateMatches = allTasks.filter((t) => {
      const createdLocal = formatLocalDate(new Date(t.created_at), profile.timezone);
      return createdLocal === targetDate;
    });

    if (dateMatches.length === 0) {
      return {
        status: 'not_found',
        responseText: `No tasks were created on ${targetDate} in your saved records.`,
      };
    }

    if (dateMatches.length === 1) {
      const target = dateMatches[0];
      const pendingAction = structuredPendingActionSchema.parse({
        type: 'delete_tasks',
        summary: `Delete task "${target.title}" (created ${targetDate})`,
        payload: {
          task_ids: [target.id],
          mode: 'single',
          reason: `Matched single task created on ${targetDate}.`,
        },
      });
      return {
        status: 'matched_single',
        task: target,
        pendingAction,
        responseText: `I found one task created on ${targetDate}: **${target.title}**. Please confirm if you want me to delete it.`,
      };
    }

    const choices = dateMatches
      .slice(0, 8)
      .map((t, i) => `${i + 1}. **${t.title}** (${t.priority} priority${t.due_date ? `, due ${t.due_date}` : ''})`)
      .join('\n');

    return {
      status: 'multiple_matches',
      tasks: dateMatches,
      responseText: `I found **${dateMatches.length} tasks** created on ${targetDate}:\n\n${choices}\n\nWhich exact task should I delete? Please say or type its name.`,
    };
  }

  // 3. Title / phrase match ("Delete my Groq Integration Test task.")
  const candidatePhrase = extractTargetTitleQuery(rawMessage);
  const normPhrase = normalizePhrase(candidatePhrase);

  if (!normPhrase || normPhrase.length < 2) {
    return {
      status: 'not_found',
      responseText: 'Please specify the exact task name or say "delete all completed tasks".',
    };
  }

  // First try exact normalized title equality
  const exactMatches = allTasks.filter((t) => normalizePhrase(t.title) === normPhrase);
  let matched = exactMatches;

  // Next try substring or full-token containment
  if (matched.length === 0) {
    const phraseTokens = normPhrase.split(' ').filter((w) => w.length >= 2);
    matched = allTasks.filter((t) => {
      const normTitle = normalizePhrase(t.title);
      if (normTitle.includes(normPhrase) || normPhrase.includes(normTitle)) return true;
      if (phraseTokens.length === 0) return false;
      const titleTokens = normTitle.split(' ');
      return phraseTokens.every((pt) => titleTokens.some((tt) => tt.includes(pt)));
    });
  }

  if (matched.length === 0) {
    return {
      status: 'not_found',
      responseText: `I could not find any saved task matching "${candidatePhrase}".`,
    };
  }

  if (matched.length === 1) {
    const target = matched[0];
    const pendingAction = structuredPendingActionSchema.parse({
      type: 'delete_tasks',
      summary: `Delete task "${target.title}"${target.due_date ? ` (due ${target.due_date})` : ''}`,
      payload: {
        task_ids: [target.id],
        mode: 'single',
        reason: `Matched single saved task "${target.title}".`,
      },
    });
    return {
      status: 'matched_single',
      task: target,
      pendingAction,
      responseText: `I matched the task **${target.title}**. Please confirm before I delete it.`,
    };
  }

  const optionsText = matched
    .slice(0, 8)
    .map((t, idx) => `${idx + 1}. **${t.title}** (${t.status}, ${t.priority} priority${t.due_date ? `, due ${t.due_date}` : ''})`)
    .join('\n');

  return {
    status: 'multiple_matches',
    tasks: matched,
    responseText: `Multiple tasks match "${candidatePhrase}":\n\n${optionsText}\n\nPlease identify the exact task name so I never delete the wrong one.`,
  };
}
