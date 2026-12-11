import { findFuzzyDuplicateTask } from '@/lib/ai/command-engine';
import { stripReasoningMarkup } from '@/lib/ai/provider';
import {
  structuredPendingActionSchema,
  type CommandDomain,
  type TaskSourceAttribution,
  type ValidatedPendingAction,
} from '@/lib/ai/schemas';
import type { ArcRepository } from '@/lib/db/repository';
import type { AiPendingAction, TaskPriority } from '@/lib/types';

export function parseProposedActionFromText(rawResponse: string): {
  cleanText: string;
  pendingAction: AiPendingAction | null;
  validationError?: string;
} {
  const sanitized = stripReasoningMarkup(rawResponse);
  const match = sanitized.match(/```arc-action\s*([\s\S]*?)```/i);
  if (!match) {
    return { cleanText: sanitized, pendingAction: null };
  }

  const cleanText = sanitized.replace(match[0], '').trim();
  try {
    const rawJson = JSON.parse(match[1].trim());
    const validated = structuredPendingActionSchema.safeParse(rawJson);
    if (!validated.success) {
      return {
        cleanText,
        pendingAction: null,
        validationError:
          validated.error.issues[0]?.message || 'Proposed AI action failed schema validation.',
      };
    }
    return {
      cleanText,
      pendingAction: validated.data as unknown as AiPendingAction,
    };
  } catch {
    return {
      cleanText,
      pendingAction: null,
      validationError: 'Proposed AI action JSON was malformed and blocked.',
    };
  }
}

export interface ExecuteActionOptions {
  sourceKind?: TaskSourceAttribution['sourceKind'];
  sourceExcerpt?: string;
  domain?: CommandDomain;
  confidence?: TaskSourceAttribution['confidence'];
  matchedEntityLabel?: string | null;
}

export interface ExecuteActionResult {
  message: string;
  createdIds: string[];
  undoId: string | null;
  attribution: TaskSourceAttribution | null;
}

function buildDescriptionWithSource(
  baseDescription: string,
  domain: CommandDomain,
  sourceKind: string,
  sourceExcerpt?: string
): string {
  const cleanBase = baseDescription.trim();
  if (!sourceExcerpt) return cleanBase;
  const snippet = sourceExcerpt.replace(/\s+/g, ' ').trim().slice(0, 180);
  const tag = `[ARC Source · ${domain} · ${sourceKind}: "${snippet}"]`;
  if (cleanBase.includes('[ARC Source')) return cleanBase;
  return cleanBase ? `${cleanBase}\n\n${tag}` : tag;
}

export async function executeConfirmedAiAction(
  repo: ArcRepository,
  userId: string,
  action: AiPendingAction | ValidatedPendingAction,
  options: ExecuteActionOptions = {}
): Promise<ExecuteActionResult> {
  const parsed = structuredPendingActionSchema.safeParse(action);
  if (!parsed.success) {
    throw new Error(
      `Invalid action payload: ${parsed.error.issues[0]?.message || 'Schema validation failed.'}`
    );
  }

  const validAction = parsed.data;
  const createdIds: string[] = [];

  if (validAction.type === 'create_task') {
    const payload = validAction.payload;
    const existingTasks = await repo.list('tasks', userId);
    const duplicate = findFuzzyDuplicateTask(
      existingTasks,
      payload.title,
      payload.due_date || null
    );
    if (duplicate) {
      throw new Error(
        `Duplicate avoided: open task "${duplicate.title}" already exists for ${duplicate.due_date || 'unscheduled'}.`
      );
    }

    const domain: CommandDomain = options.domain || payload.domain || 'Personal';
    const sourceKind =
      options.sourceKind ||
      (payload.source_kind as TaskSourceAttribution['sourceKind'] | undefined) ||
      'ai_chat';
    const sourceExcerpt = (options.sourceExcerpt || payload.source_excerpt || payload.title).trim();

    const task = await repo.insert('tasks', userId, {
      title: payload.title,
      description: buildDescriptionWithSource(
        payload.description || '',
        domain,
        sourceKind,
        sourceExcerpt
      ),
      status: 'todo',
      priority: payload.priority as TaskPriority,
      due_date: payload.due_date || null,
      start_date: null,
      is_top_three: Boolean(payload.is_top_three),
      project_id: payload.project_id || null,
      goal_id: payload.goal_id || null,
      subject_id: payload.subject_id || null,
      chapter_id: null,
      topic_id: null,
      recurrence: payload.recurrence || 'none',
      reminder_at: payload.reminder_at || null,
      estimated_minutes: payload.estimated_minutes ?? null,
      actual_minutes: null,
      completed_at: null,
    });
    createdIds.push(task.id);

    if (payload.subtasks && payload.subtasks.length > 0) {
      await repo.insertMany(
        'task_subtasks',
        userId,
        payload.subtasks.map((st, idx) => ({
          task_id: task.id,
          title: st,
          completed: false,
          sort_order: idx,
        }))
      );
    }

    const attribution: TaskSourceAttribution = {
      taskId: task.id,
      domain,
      sourceKind,
      sourceExcerpt,
      confidence: options.confidence || 'high',
      matchedEntityLabel: options.matchedEntityLabel || null,
      undoSnapshot: {
        operation: 'created',
        table: 'tasks',
        createdIds: [task.id],
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await repo.insert('ai_memories', userId, {
      category: 'task_attribution',
      content: JSON.stringify(attribution),
      source_type: sourceKind,
      source_id: task.id,
    });

    return {
      message: `Created ${domain} task "${task.title}"${task.due_date ? ` (${task.due_date})` : ''}.`,
      createdIds,
      undoId: memory.id,
      attribution,
    };
  }

  if (validAction.type === 'create_study_plan_tasks') {
    const existingTasks = await repo.list('tasks', userId);
    const sourceExcerpt = (
      options.sourceExcerpt ||
      validAction.payload.source_excerpt ||
      validAction.summary
    ).trim();

    for (const item of validAction.payload.tasks.slice(0, 14)) {
      const duplicate = findFuzzyDuplicateTask(
        existingTasks,
        item.title,
        item.due_date || null
      );
      if (duplicate) continue;

      const created = await repo.insert('tasks', userId, {
        title: item.title,
        description: buildDescriptionWithSource(
          item.description || 'Scheduled via ARC study plan',
          'Study',
          options.sourceKind || 'ai_chat',
          sourceExcerpt
        ),
        status: 'todo',
        priority: 'high',
        due_date: item.due_date || null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: item.subject_id || null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: item.estimated_minutes ?? 60,
        actual_minutes: null,
        completed_at: null,
      });
      createdIds.push(created.id);
      existingTasks.push(created);
    }

    if (createdIds.length === 0) {
      throw new Error('All proposed study plan tasks already exist.');
    }

    const attribution: TaskSourceAttribution = {
      taskId: createdIds[0],
      domain: 'Study',
      sourceKind: options.sourceKind || 'ai_chat',
      sourceExcerpt,
      confidence: 'high',
      undoSnapshot: {
        operation: 'created',
        table: 'tasks',
        createdIds,
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await repo.insert('ai_memories', userId, {
      category: 'task_attribution',
      content: JSON.stringify(attribution),
      source_type: options.sourceKind || 'ai_chat',
      source_id: createdIds[0],
    });

    return {
      message: `Created ${createdIds.length} study plan task(s).`,
      createdIds,
      undoId: memory.id,
      attribution,
    };
  }

  if (validAction.type === 'update_task_deadline') {
    const existing = await repo.getById('tasks', userId, validAction.payload.task_id);
    if (!existing) throw new Error('Target task not found.');

    const previousDue = existing.due_date;
    const updated = await repo.update('tasks', userId, existing.id, {
      due_date: validAction.payload.due_date,
    });
    if (!updated) throw new Error('Target task update failed.');
    createdIds.push(updated.id);

    const snapshot: TaskSourceAttribution = {
      taskId: updated.id,
      domain: 'Personal',
      sourceKind: options.sourceKind || 'ai_chat',
      sourceExcerpt: options.sourceExcerpt || validAction.summary,
      confidence: 'high',
      undoSnapshot: {
        operation: 'updated',
        table: 'tasks',
        createdIds: [updated.id],
        previousState: [{ id: updated.id, due_date: previousDue }],
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await repo.insert('ai_memories', userId, {
      category: 'task_attribution',
      content: JSON.stringify(snapshot),
      source_type: options.sourceKind || 'ai_chat',
      source_id: updated.id,
    });

    return {
      message: `Updated deadline for "${updated.title}" to ${validAction.payload.due_date}.`,
      createdIds,
      undoId: memory.id,
      attribution: snapshot,
    };
  }

  if (validAction.type === 'set_daily_priorities') {
    const allTasks = await repo.list('tasks', userId);
    const targetIds = validAction.payload.task_ids.slice(0, 3);
    const touched = allTasks.filter((t) => t.is_top_three || targetIds.includes(t.id));
    if (touched.length === 0) throw new Error('No matching tasks found for priority update.');

    const previousState = touched.map((t) => ({
      id: t.id,
      is_top_three: t.is_top_three,
    }));

    for (const t of touched) {
      const shouldPin = targetIds.includes(t.id);
      if (t.is_top_three !== shouldPin) {
        await repo.update('tasks', userId, t.id, { is_top_three: shouldPin });
      }
    }

    const snapshot: TaskSourceAttribution = {
      taskId: targetIds[0],
      domain: 'Personal',
      sourceKind: 'priority_recommendation',
      sourceExcerpt: validAction.payload.rationale || validAction.summary,
      confidence: 'high',
      undoSnapshot: {
        operation: 'updated',
        table: 'tasks',
        createdIds: targetIds,
        previousState,
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await repo.insert('ai_memories', userId, {
      category: 'task_attribution',
      content: JSON.stringify(snapshot),
      source_type: 'priority_recommendation',
      source_id: targetIds[0],
    });

    return {
      message: `Pinned ${targetIds.length} recommended daily priorities.`,
      createdIds: targetIds,
      undoId: memory.id,
      attribution: snapshot,
    };
  }

  if (validAction.type === 'create_note') {
    const note = await repo.insert('notes', userId, {
      title: validAction.payload.title,
      content: validAction.payload.content,
      record_type: 'general',
      folder: validAction.payload.folder || 'ARC Assistant',
      tags: validAction.payload.tags || [],
      is_pinned: false,
      url: '',
      project_id: validAction.payload.project_id || null,
      contact_id: null,
      goal_id: null,
      subject_id: validAction.payload.subject_id || null,
      chapter_id: null,
      topic_id: null,
    });
    createdIds.push(note.id);

    const snapshot: TaskSourceAttribution = {
      taskId: note.id,
      domain: 'Personal',
      sourceKind: options.sourceKind || 'ai_chat',
      sourceExcerpt: options.sourceExcerpt || validAction.summary,
      confidence: 'high',
      undoSnapshot: {
        operation: 'created',
        table: 'notes',
        createdIds: [note.id],
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await repo.insert('ai_memories', userId, {
      category: 'task_attribution',
      content: JSON.stringify(snapshot),
      source_type: options.sourceKind || 'ai_chat',
      source_id: note.id,
    });

    return {
      message: `Saved note "${note.title}" to Vault.`,
      createdIds,
      undoId: memory.id,
      attribution: snapshot,
    };
  }

  // create_revision
  const rev = await repo.insert('revisions', userId, {
    title: validAction.payload.title,
    subject_id: validAction.payload.subject_id || null,
    chapter_id: null,
    topic_id: null,
    interval_days: 1,
    custom_intervals: [1, 3, 7, 14, 30],
    due_date: validAction.payload.due_date,
    status: 'pending',
    confidence_before: 2,
    confidence_after: null,
    revision_count: 0,
    last_revised_at: null,
  });
  createdIds.push(rev.id);

  const snapshot: TaskSourceAttribution = {
    taskId: rev.id,
    domain: 'Study',
    sourceKind: options.sourceKind || 'ai_chat',
    sourceExcerpt: options.sourceExcerpt || validAction.summary,
    confidence: 'high',
    undoSnapshot: {
      operation: 'created',
      table: 'revisions',
      createdIds: [rev.id],
    },
    recordedAt: new Date().toISOString(),
  };

  const memory = await repo.insert('ai_memories', userId, {
    category: 'task_attribution',
    content: JSON.stringify(snapshot),
    source_type: options.sourceKind || 'ai_chat',
    source_id: rev.id,
  });

  return {
    message: `Scheduled revision "${rev.title}" for ${validAction.payload.due_date}.`,
    createdIds,
    undoId: memory.id,
    attribution: snapshot,
  };
}

/**
 * Reverses an executed AI / Command Engine mutation safely using its saved undo snapshot.
 */
export async function undoExecutedAction(
  repo: ArcRepository,
  userId: string,
  undoId: string
): Promise<{ undoneCount: number; message: string }> {
  const memory = await repo.getById('ai_memories', userId, undoId);
  if (!memory || memory.category !== 'task_attribution') {
    throw new Error('Undo record not found or already undone.');
  }

  let parsed: TaskSourceAttribution;
  try {
    parsed = JSON.parse(memory.content) as TaskSourceAttribution;
  } catch {
    throw new Error('Undo snapshot was corrupted.');
  }

  const snap = parsed.undoSnapshot;
  if (!snap) {
    throw new Error('This record cannot be undone.');
  }

  let undoneCount = 0;
  if (snap.operation === 'created') {
    for (const id of snap.createdIds) {
      const removed = await repo.remove(snap.table, userId, id);
      if (removed) undoneCount += 1;
    }
  } else if (snap.operation === 'updated' && snap.previousState) {
    for (const prev of snap.previousState) {
      const patch: Record<string, unknown> = {};
      if ('due_date' in prev) patch.due_date = prev.due_date ?? null;
      if ('is_top_three' in prev) patch.is_top_three = prev.is_top_three;
      if (Object.keys(patch).length > 0) {
        const restored = await repo.update('tasks', userId, prev.id, patch);
        if (restored) undoneCount += 1;
      }
    }
  }

  await repo.remove('ai_memories', userId, memory.id);

  return {
    undoneCount,
    message:
      snap.operation === 'created'
        ? `Undid creation (${undoneCount} item${undoneCount === 1 ? '' : 's'} removed).`
        : `Restored previous state on ${undoneCount} task(s).`,
  };
}
