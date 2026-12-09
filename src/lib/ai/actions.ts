import type { ArcRepository } from '@/lib/db/repository';
import type { AiPendingAction, TaskPriority } from '@/lib/types';

export function parseProposedActionFromText(rawResponse: string): {
  cleanText: string;
  pendingAction: AiPendingAction | null;
} {
  const match = rawResponse.match(/```arc-action\s*([\s\S]*?)```/i);
  if (!match) {
    return { cleanText: rawResponse.trim(), pendingAction: null };
  }

  const cleanText = rawResponse.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1].trim()) as AiPendingAction;
    if (
      parsed &&
      typeof parsed.type === 'string' &&
      typeof parsed.summary === 'string' &&
      parsed.payload &&
      typeof parsed.payload === 'object'
    ) {
      return { cleanText, pendingAction: parsed };
    }
  } catch {
    // Ignore malformed proposed action block safely
  }
  return { cleanText, pendingAction: null };
}

export async function executeConfirmedAiAction(
  repo: ArcRepository,
  userId: string,
  action: AiPendingAction
): Promise<{ message: string; createdIds: string[] }> {
  const createdIds: string[] = [];

  if (action.type === 'create_task') {
    const title = String(action.payload.title || '').trim();
    if (!title) throw new Error('Task title is required.');
    const priorityRaw = String(action.payload.priority || 'medium');
    const priority: TaskPriority = ['low', 'medium', 'high', 'urgent'].includes(priorityRaw)
      ? (priorityRaw as TaskPriority)
      : 'medium';

    const task = await repo.insert('tasks', userId, {
      title,
      description: String(action.payload.description || ''),
      status: 'todo',
      priority,
      due_date: action.payload.due_date ? String(action.payload.due_date) : null,
      start_date: null,
      is_top_three: Boolean(action.payload.is_top_three),
      project_id: action.payload.project_id ? String(action.payload.project_id) : null,
      goal_id: null,
      subject_id: action.payload.subject_id ? String(action.payload.subject_id) : null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes:
        typeof action.payload.estimated_minutes === 'number'
          ? action.payload.estimated_minutes
          : null,
      actual_minutes: null,
      completed_at: null,
    });
    createdIds.push(task.id);
    return { message: `Created task "${task.title}".`, createdIds };
  }

  if (action.type === 'create_study_plan_tasks') {
    const items = Array.isArray(action.payload.tasks) ? action.payload.tasks : [];
    if (items.length === 0) throw new Error('No study plan tasks in proposed action.');
    for (const item of items.slice(0, 14)) {
      const rec = item as Record<string, unknown>;
      const title = String(rec.title || '').trim();
      if (!title) continue;
      const created = await repo.insert('tasks', userId, {
        title,
        description: String(rec.description || 'Scheduled via ARC study plan'),
        status: 'todo',
        priority: 'high',
        due_date: rec.due_date ? String(rec.due_date) : null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: rec.subject_id ? String(rec.subject_id) : null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes:
          typeof rec.estimated_minutes === 'number' ? rec.estimated_minutes : 60,
        actual_minutes: null,
        completed_at: null,
      });
      createdIds.push(created.id);
    }
    return { message: `Created ${createdIds.length} study plan tasks.`, createdIds };
  }

  if (action.type === 'update_task_deadline') {
    const taskId = String(action.payload.task_id || '');
    const dueDate = String(action.payload.due_date || '');
    if (!taskId || !dueDate) throw new Error('task_id and due_date are required.');
    const updated = await repo.update('tasks', userId, taskId, { due_date: dueDate });
    if (!updated) throw new Error('Target task not found.');
    createdIds.push(updated.id);
    return { message: `Updated deadline for "${updated.title}" to ${dueDate}.`, createdIds };
  }

  if (action.type === 'create_note') {
    const title = String(action.payload.title || '').trim();
    if (!title) throw new Error('Note title is required.');
    const note = await repo.insert('notes', userId, {
      title,
      content: String(action.payload.content || ''),
      record_type: 'general',
      folder: String(action.payload.folder || 'ARC Assistant'),
      tags: Array.isArray(action.payload.tags) ? action.payload.tags.map(String) : [],
      is_pinned: false,
      url: '',
      project_id: null,
      contact_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
    });
    createdIds.push(note.id);
    return { message: `Saved note "${note.title}" to Vault.`, createdIds };
  }

  if (action.type === 'create_revision') {
    const title = String(action.payload.title || '').trim();
    const dueDate = String(action.payload.due_date || '');
    if (!title || !dueDate) throw new Error('Revision title and due_date are required.');
    const rev = await repo.insert('revisions', userId, {
      title,
      subject_id: action.payload.subject_id ? String(action.payload.subject_id) : null,
      chapter_id: null,
      topic_id: null,
      interval_days: 1,
      custom_intervals: [1, 3, 7, 14, 30],
      due_date: dueDate,
      status: 'pending',
      confidence_before: 2,
      confidence_after: null,
      revision_count: 0,
      last_revised_at: null,
    });
    createdIds.push(rev.id);
    return { message: `Scheduled revision "${rev.title}" for ${dueDate}.`, createdIds };
  }

  throw new Error(`Unsupported action type: ${action.type}`);
}
