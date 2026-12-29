import { stageTimer } from './stage-timer';
import { extractDesktopOpenTarget } from '@/core/command-intent';
import { findFuzzyDuplicateTask } from '@/lib/ai/command-engine';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { stripReasoningMarkup } from '@/lib/ai/provider';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  updateGoogleCalendarEvent,
} from '@/lib/integrations/google-calendar';
import {
  structuredPendingActionSchema,
  type CommandDomain,
  type TaskSourceAttribution,
  type ValidatedPendingAction,
} from '@/lib/ai/schemas';
import type { ArcRepository, TableMap } from '@/lib/db/repository';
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
  approvalMessageId?: string;
  sourceKind?: TaskSourceAttribution['sourceKind'];
  sourceExcerpt?: string;
  domain?: CommandDomain;
  confidence?: TaskSourceAttribution['confidence'];
  matchedEntityLabel?: string | null;
  timeZone?: string;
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

  async function insertForApproval<K extends 'notes' | 'tasks' | 'revisions' | 'ai_memories'>(table: K, row: Partial<TableMap[K]>) {
    const id = options.approvalMessageId;
    if (!id) return repo.insert(table, userId, row);
    const existing = await repo.getById(table, userId, id);
    return existing ?? repo.insert(table, userId, { ...row, id });
  }

  if (validAction.type === 'create_task') {
    const payload = validAction.payload;
    const existingTasks = await repo.list('tasks', userId);
    const duplicate = findFuzzyDuplicateTask(
      existingTasks,
      payload.title,
      payload.due_date || null
    );
    if (duplicate && duplicate.id !== options.approvalMessageId) {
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

    const task = await insertForApproval('tasks', {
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
      const existing = await repo.list('task_subtasks', userId, { eq: { task_id: task.id } });
      await repo.insertMany(
        'task_subtasks',
        userId,
        payload.subtasks.map((st, idx) => ({
          task_id: task.id,
          title: st,
          completed: false,
          sort_order: idx,
        })).filter(row => !existing.some(sub => sub.sort_order === row.sort_order))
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

    const memory = await insertForApproval('ai_memories', {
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

    const memory = await insertForApproval('ai_memories', {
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

    const memory = await insertForApproval('ai_memories', {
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

    const memory = await insertForApproval('ai_memories', {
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

  if (validAction.type === 'delete_tasks') {
    const uniqueIds = Array.from(new Set(validAction.payload.task_ids));
    const existingTargets = (
      await Promise.all(uniqueIds.map((id) => repo.getById('tasks', userId, id)))
    ).filter((t): t is NonNullable<typeof t> => Boolean(t));

    if (existingTargets.length === 0) {
      throw new Error('Target task not found or access unauthorized.');
    }

    const allSubtasks = await repo.list('task_subtasks', userId);
    const deletedSnapshots: NonNullable<
      NonNullable<TaskSourceAttribution['undoSnapshot']>['deletedTasks']
    > = [];
    const deletedSubtasks: NonNullable<
      NonNullable<TaskSourceAttribution['undoSnapshot']>['deletedSubtasks']
    > = [];
    const deletedIds: string[] = [];

    for (const target of existingTargets) {
      const targetSubtasks = allSubtasks.filter((s) => s.task_id === target.id);
      const removed = await repo.remove('tasks', userId, target.id);
      if (removed) {
        deletedIds.push(target.id);
        deletedSnapshots.push({
          id: target.id,
          title: target.title,
          description: target.description,
          status: target.status,
          priority: target.priority,
          due_date: target.due_date,
          start_date: target.start_date,
          is_top_three: target.is_top_three,
          project_id: target.project_id,
          goal_id: target.goal_id,
          subject_id: target.subject_id,
          chapter_id: target.chapter_id,
          topic_id: target.topic_id,
          recurrence: target.recurrence,
          reminder_at: target.reminder_at,
          estimated_minutes: target.estimated_minutes,
          actual_minutes: target.actual_minutes,
          completed_at: target.completed_at,
        });
        for (const sub of targetSubtasks) {
          deletedSubtasks.push({
            oldTaskId: target.id,
            title: sub.title,
            completed: sub.completed,
            sort_order: sub.sort_order,
          });
        }
      }
    }

    if (deletedIds.length === 0) {
      throw new Error('Failed to delete matching tasks from storage.');
    }

    const snapshot: TaskSourceAttribution = {
      taskId: deletedIds[0],
      domain: 'Personal',
      sourceKind: options.sourceKind || 'ai_chat',
      sourceExcerpt: options.sourceExcerpt || validAction.summary,
      confidence: 'high',
      undoSnapshot: {
        operation: 'deleted',
        table: 'tasks',
        createdIds: deletedIds,
        deletedTasks: deletedSnapshots,
        deletedSubtasks,
      },
      recordedAt: new Date().toISOString(),
    };

    const memory = await insertForApproval('ai_memories', {
      category: 'task_attribution',
      content: JSON.stringify(snapshot),
      source_type: options.sourceKind || 'ai_chat',
      source_id: deletedIds[0],
    });

    const summaryLabel =
      deletedSnapshots.length === 1
        ? `Deleted task "${deletedSnapshots[0].title}".`
        : `Deleted ${deletedSnapshots.length} tasks.`;

    return {
      message: summaryLabel,
      createdIds: deletedIds,
      undoId: memory.id,
      attribution: snapshot,
    };
  }

  if (validAction.type === 'create_note') {
    const note = await insertForApproval('notes', {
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

    const memory = await insertForApproval('ai_memories', {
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

  if (validAction.type === 'create_revision') {
    const rev = await insertForApproval('revisions', {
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

    const memory = await insertForApproval('ai_memories', {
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

  if (validAction.type === 'create_google_calendar_event') {
    const p = validAction.payload;
    const { event, deduplicated } = await createGoogleCalendarEvent(
      repo,
      userId,
      {
        calendarId: p.calendar_id,
        summary: p.summary,
        description: p.description,
        location: p.location,
        isAllDay: p.is_all_day,
        startDate: p.start_date,
        endDate: p.end_date,
        startTime: p.start_time,
        endTime: p.end_time,
        durationMinutes: p.duration_minutes,
        timeZone: options.timeZone || p.time_zone,
        attendees: p.attendees,
        requestId: p.request_id,
        sourceAttribution: options.sourceKind === 'command' ? 'arc_command' : 'arc_chat',
      },
      options.timeZone || p.time_zone
    );

    return {
      message: deduplicated
        ? `Google Calendar event "${event.summary}" (${event.start_date}) was already created for this request (duplicate prevented).`
        : `Created Google Calendar event "${event.summary}" on ${event.start_date} (Google ID: ${event.google_event_id}).`,
      createdIds: [event.id],
      undoId: null,
      attribution: null,
    };
  }

  if (validAction.type === 'update_google_calendar_event') {
    const p = validAction.payload;
    const updated = await updateGoogleCalendarEvent(
      repo,
      userId,
      p.event_record_id,
      {
        summary: p.summary,
        description: p.description,
        location: p.location,
        isAllDay: p.is_all_day,
        startDate: p.start_date,
        endDate: p.end_date,
        startTime: p.start_time,
        endTime: p.end_time,
        durationMinutes: p.duration_minutes,
        timeZone: options.timeZone || p.time_zone,
        attendees: p.attendees,
        expectedEtag: p.expected_etag,
      },
      options.timeZone || p.time_zone
    );

    return {
      message: `Updated Google Calendar event "${updated.summary}" (${updated.start_date}).`,
      createdIds: [updated.id],
      undoId: null,
      attribution: null,
    };
  }

  if (validAction.type === 'execute_computer_command') {
    const cmd = validAction.payload.command;
    const prefState = await getAgentPreferencesSafe(repo, userId);
    if (prefState.preferences.emergency_stop) {
      throw new Error('ARC Guard Emergency Stop is active. Clear Emergency Stop before desktop execution.');
    }

    const bridge = new LocalAgentBridge({ ownerUserId: userId });
    const agentStatus = await bridge.getChatStatus();
    if (!agentStatus.reachable) {
      throw new Error('Windows Local Agent is offline on 127.0.0.1.');
    }
    if (!agentStatus.paired) {
      throw new Error(
        agentStatus.lastError ||
          'ARC_LOCAL_AGENT_TOKEN is missing or does not match the running local-agent process.'
      );
    }
    const {planCommand}=await import('@/core/universal');
    const planned=planCommand(cmd);
    if (!agentStatus.freefallInstalled && planned.kind!=='launch' && !(planned.kind==='search' && planned.chrome)) {
      throw new Error('Freefall desktop runtime is not installed on Windows Local Agent.');
    }

    if (!options.approvalMessageId) throw new Error('Confirm this desktop action in the original ARC chat.');
    const approvalKey = `arc-chat-${options.approvalMessageId}`;
    const browserSearch=planned.kind==='search'&&planned.chrome;
    if (browserSearch && (prefState.preferences.privacy_mode==='local_only' ||
        planned.sources.some(source=>!['web','github','reddit','youtube','docs','papers','news'].includes(source)) ||
        /\b(?:my|private|passwords?|tokens?|secret|credentials?|api key)\b|@|[\\/]|[A-Za-z0-9_-]{36,}/i.test(planned.query))) {
      throw new Error('This search cannot be sent to a public browser. Choose a public topic or search inside ARC.');
    }
    if (browserSearch && !/^[\p{L}\p{M}\p{N} ,'+().-]{1,180}$/u.test(planned.query)) {
      throw new Error('Use a short public search phrase for Chrome.');
    }
    const expectedTarget = extractDesktopOpenTarget(cmd);
    const executed = stageTimer('agent execution');
    const res = await bridge.executeFreefallCommand({
      actionType: 'freefall.run_task',
      approvalId: approvalKey,
      payload: {
        command: browserSearch?'Open Chrome and search for '+planned.query:cmd,
        mode: 'background',
        ...(expectedTarget ? { expectedTarget, skipVisionVerify: true } : {}),
      },
    });
    executed();
    const outObj =
      res.output && typeof res.output === 'object'
        ? (res.output as { verified?: boolean; summary?: string; observed?: string; error?: string })
        : null;
    if (!res.ok || outObj?.verified !== true) {
      throw new Error(
        res.error ||
          outObj?.error ||
          outObj?.summary ||
          'Freefall computer execution could not be verified on screen.'
      );
    }
    if(browserSearch && planned.kind==='search'){
      const {searchArc}=await import('@/core/search-engine');
      const found=await searchArc(planned,repo,userId,AbortSignal.timeout(45000));
      return {message:[outObj.summary,found.content,...found.sources.map(s=>s.id)].join('\n\n'),createdIds:[],undoId:null,attribution:null};
    }
    return {
      message: outObj.summary || `Executed and verified "${cmd}" via Windows Local Agent (Freefall MCP).`,
      createdIds: [],
      undoId: null,
      attribution: null,
    };
  }

  // delete_google_calendar_event
  const delPayload = validAction.payload;
  const delResult = await deleteGoogleCalendarEvent(
    repo,
    userId,
    delPayload.event_record_id
  );
  return {
    message: delResult.alreadyDeletedOnGoogle
      ? `Event "${delResult.summary}" was already deleted on Google Calendar; removed from ARC cache.`
      : `Deleted Google Calendar event "${delResult.summary}".`,
    createdIds: [],
    undoId: null,
    attribution: null,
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
  } else if (snap.operation === 'deleted' && snap.deletedTasks) {
    const idMap = new Map<string, string>();
    for (const savedTask of snap.deletedTasks) {
      const restored = await repo.insert('tasks', userId, {
        title: savedTask.title,
        description: savedTask.description,
        status: savedTask.status,
        priority: savedTask.priority,
        due_date: savedTask.due_date,
        start_date: savedTask.start_date,
        is_top_three: savedTask.is_top_three,
        project_id: savedTask.project_id,
        goal_id: savedTask.goal_id,
        subject_id: savedTask.subject_id,
        chapter_id: savedTask.chapter_id,
        topic_id: savedTask.topic_id,
        recurrence: savedTask.recurrence,
        reminder_at: savedTask.reminder_at,
        estimated_minutes: savedTask.estimated_minutes,
        actual_minutes: savedTask.actual_minutes,
        completed_at: savedTask.completed_at,
      });
      idMap.set(savedTask.id, restored.id);
      undoneCount += 1;
    }
    if (snap.deletedSubtasks && snap.deletedSubtasks.length > 0) {
      const toInsert = snap.deletedSubtasks
        .map((sub) => {
          const newTaskId = idMap.get(sub.oldTaskId);
          return newTaskId
            ? {
                task_id: newTaskId,
                title: sub.title,
                completed: sub.completed,
                sort_order: sub.sort_order,
              }
            : null;
        })
        .filter((s): s is NonNullable<typeof s> => Boolean(s));
      if (toInsert.length > 0) {
        await repo.insertMany('task_subtasks', userId, toInsert);
      }
    }
  }

  await repo.remove('ai_memories', userId, memory.id);

  return {
    undoneCount,
    message:
      snap.operation === 'created'
        ? `Undid creation (${undoneCount} item${undoneCount === 1 ? '' : 's'} removed).`
        : snap.operation === 'deleted'
          ? `Restored ${undoneCount} deleted task(s).`
          : `Restored previous state on ${undoneCount} task(s).`,
  };
}
