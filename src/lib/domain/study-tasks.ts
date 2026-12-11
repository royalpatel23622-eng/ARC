import type { Task } from '@/lib/types';

/**
 * Deterministic internal markers used so General Study To-Dos (created without a
 * subject/chapter/topic) persist in `public.tasks` without altering DB schema
 * and without guessing from generic words in Business/Personal task titles.
 */
export const STUDY_TASK_MARKER = '[arc:study]';
const AI_STUDY_SOURCE_REGEX = /\[ARC Study\s*·[^\]]*\]/g;
const STUDY_MARKER_REGEX = /\[arc:study\]/g;

/**
 * Explicit, deterministic Study To-Do classification rule:
 * 1. Any task linked to a syllabus entity (`subject_id`, `chapter_id`, or `topic_id`)
 * 2. Or any task carrying an explicit ARC Study metadata tag (`[arc:study]` or `[ARC Study · ...]`)
 *
 * Legacy behavior:
 * - Existing tasks linked via subject_id / chapter_id / topic_id or ARC AI Study commands
 *   appear automatically without mutating records.
 * - Ordinary Business, Project, or Personal tasks containing words like "study", "exam", or "physics"
 *   are NEVER classified as Study To-Dos.
 */
export function isStudyTask(
  task: Pick<Task, 'subject_id' | 'chapter_id' | 'topic_id' | 'description'>
): boolean {
  if (Boolean(task.subject_id || task.chapter_id || task.topic_id)) {
    return true;
  }
  const desc = task.description || '';
  return desc.includes(STUDY_TASK_MARKER) || /\[ARC Study\s*·[^\]]*\]/.test(desc);
}

/**
 * Removes internal Study classification/AI markers before displaying text in the UI.
 */
export function getVisibleStudyTaskNotes(description: string): string {
  return (description || '')
    .replace(STUDY_MARKER_REGEX, '')
    .replace(AI_STUDY_SOURCE_REGEX, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Encodes visible notes back into `task.description` while preserving any
 * explicit study marker when no syllabus foreign key is present.
 */
export function encodeStudyTaskDescription(
  visibleNotes: string,
  options: {
    hasSyllabusLink: boolean;
    existingDescription?: string;
  }
): string {
  const clean = getVisibleStudyTaskNotes(visibleNotes);
  const existing = options.existingDescription || '';
  const aiMatch = existing.match(/\[ARC Study\s*·[^\]]*\]/);

  const parts: string[] = [];
  if (clean) parts.push(clean);
  if (aiMatch) {
    parts.push(aiMatch[0]);
  } else if (!options.hasSyllabusLink) {
    parts.push(STUDY_TASK_MARKER);
  }
  return parts.join('\n').trim();
}

export function partitionStudyTasks(tasks: Task[]): {
  pending: Task[];
  completed: Task[];
} {
  const studyOnly = tasks.filter(isStudyTask);
  const pending: Task[] = [];
  const completed: Task[] = [];

  for (const t of studyOnly) {
    if (t.status === 'done') {
      completed.push(t);
    } else {
      pending.push(t);
    }
  }

  pending.sort((a, b) => {
    if (a.due_date && b.due_date && a.due_date !== b.due_date) {
      return a.due_date.localeCompare(b.due_date);
    }
    if (a.due_date && !b.due_date) return -1;
    if (!a.due_date && b.due_date) return 1;
    return b.created_at.localeCompare(a.created_at);
  });

  completed.sort((a, b) => {
    const aTime = a.completed_at || a.updated_at || a.created_at;
    const bTime = b.completed_at || b.updated_at || b.created_at;
    return bTime.localeCompare(aTime);
  });

  return { pending, completed };
}
