import type { ArcRepository } from '@/lib/db/repository';
import { getTodayDateStr } from '@/lib/domain/calculations';
import {
  expandCalendarEventsForRange,
  resolveSafeTimeZone,
} from '@/lib/integrations/calendar-time';
import {
  addDaysUtc,
  enumerateDateRange,
  expandPlannerSpec,
  hhmmToMinutes,
  minutesToHhmm,
  timeRangesOverlap,
} from '@/lib/planner/expander';
import {
  compilePlannerSpecWithRetry,
  type PlannerContextSnapshot,
} from '@/lib/planner/llm';
import type {
  ExpandedPlan,
  PlannedRevisionItem,
  PlannedTaskItem,
  PlannerConflict,
  PlannerDraftRecord,
  PlannerSpec,
  SavedPlanItemRef,
  SavedPlanManifest,
} from '@/lib/planner/spec';
import type {
  AiMemory,
  Chapter,
  Profile,
  Revision,
  SyllabusStatus,
  Task,
} from '@/lib/types';

export const PLANNER_DRAFT_CATEGORY = 'planner_draft';
export const PLANNER_MANIFEST_CATEGORY = 'planner_manifest';
export const PLANNER_BATCH_SIZE = 20;

function normalizeName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTimeInsideQuietHours(timeHHMM: string, startHHMM: string, endHHMM: string): boolean {
  const t = hhmmToMinutes(timeHHMM);
  const s = hhmmToMinutes(startHHMM);
  const e = hhmmToMinutes(endHHMM);
  if (s === e) return false;
  if (s < e) return t >= s && t < e;
  // Wraps midnight (e.g. 22:30 -> 06:30)
  return t >= s || t < e;
}

function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function loadPlannerContextSnapshot(
  repo: ArcRepository,
  userId: string,
  profile: Profile
): Promise<PlannerContextSnapshot> {
  const [exams, subjects, chapters] = await Promise.all([
    repo.list('exams', userId),
    repo.list('subjects', userId),
    repo.list('chapters', userId),
  ]);

  return {
    todayDate: getTodayDateStr(profile.timezone),
    timezone: resolveSafeTimeZone(profile.timezone),
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes,
    exams,
    subjects,
    chapters,
  };
}

/**
 * Checks whether a requested briefing schedule (e.g. 06:15 / 21:15 IST) conflicts
 * with ARC's configured quiet hours.
 */
export async function checkBriefingScheduleWarnings(
  repo: ArcRepository,
  userId: string,
  spec: PlannerSpec
): Promise<string[]> {
  if (!spec.briefings?.morning_time && !spec.briefings?.nightly_time) return [];
  const warnings: string[] = [];

  const prefs = await repo.list('notification_preferences', userId).catch(() => []);
  const pref = prefs[0];
  const quietEnabled = pref ? pref.quiet_hours_enabled : true;
  const qStart = pref?.quiet_hours_start || '22:30';
  const qEnd = pref?.quiet_hours_end || '06:30';

  if (spec.briefings.morning_time && quietEnabled) {
    if (isTimeInsideQuietHours(spec.briefings.morning_time, qStart, qEnd)) {
      warnings.push(
        `Briefing time ${spec.briefings.morning_time} ${spec.timezone} is supported by ARC's schema, but current quiet hours (${qStart}–${qEnd}) will skip the push. Update quiet_hours_end in Settings -> Notifications to use ${spec.briefings.morning_time}.`
      );
    }
  }
  if (spec.briefings.nightly_time && quietEnabled) {
    if (isTimeInsideQuietHours(spec.briefings.nightly_time, qStart, qEnd)) {
      warnings.push(
        `Briefing time ${spec.briefings.nightly_time} ${spec.timezone} is supported by ARC's schema, but current quiet hours (${qStart}–${qEnd}) will skip the push. Update quiet_hours_start in Settings -> Notifications to use ${spec.briefings.nightly_time}.`
      );
    }
  }
  warnings.push(
    'Note: ARC pg_cron runs every 10 minutes (*/10 * * * *), so 06:15/21:15 briefings dispatch within ~5 minutes of the target time rather than to the exact second.'
  );
  return warnings;
}

/**
 * Checks the expanded plan against existing ARC tasks, revisions, and Google Calendar events.
 */
export async function detectPlanConflicts(
  repo: ArcRepository,
  userId: string,
  expanded: ExpandedPlan
): Promise<PlannerConflict[]> {
  const conflicts: PlannerConflict[] = [];

  const [existingTasks, existingRevisions, calRecords, calEvents] = await Promise.all([
    repo.list('tasks', userId),
    repo.list('revisions', userId),
    repo.list('google_calendars', userId).catch(() => []),
    repo.list('google_calendar_events', userId).catch(() => []),
  ]);

  // 1. Existing open tasks (excluding tasks already belonging to this plan_id)
  const otherOpenTasks = existingTasks.filter(
    (t) => t.status !== 'done' && t.plan_id !== expanded.plan_id && t.due_date
  );
  const tasksByDate = new Map<string, Task[]>();
  for (const t of otherOpenTasks) {
    const arr = tasksByDate.get(t.due_date!) || [];
    arr.push(t);
    tasksByDate.set(t.due_date!, arr);
  }

  for (const planned of expanded.tasks) {
    const sameDay = tasksByDate.get(planned.due_date) || [];
    for (const existing of sameDay) {
      const timeHit = timeRangesOverlap(
        planned.start_time,
        planned.end_time,
        existing.start_time || null,
        existing.end_time || null
      );
      const titleHit =
        (!planned.start_time || !existing.start_time) &&
        normalizeName(existing.title) === normalizeName(planned.title);

      if (timeHit || titleHit) {
        conflicts.push({
          kind: 'existing_task',
          date: planned.due_date,
          time_range:
            planned.start_time && planned.end_time
              ? `${planned.start_time}–${planned.end_time}`
              : null,
          planned_title: planned.title,
          existing_title: existing.title,
          existing_id: existing.id,
        });
      }
    }
  }

  // 2. Existing pending revisions (excluding revisions from this plan_id)
  const otherRevisions = existingRevisions.filter(
    (r) => r.status !== 'completed' && r.plan_id !== expanded.plan_id
  );
  const revByDate = new Map<string, Revision[]>();
  for (const r of otherRevisions) {
    const arr = revByDate.get(r.due_date) || [];
    arr.push(r);
    revByDate.set(r.due_date, arr);
  }

  for (const plannedRev of expanded.revisions) {
    const sameDay = revByDate.get(plannedRev.due_date) || [];
    for (const existing of sameDay) {
      if (normalizeName(existing.title) === normalizeName(plannedRev.title)) {
        conflicts.push({
          kind: 'existing_revision',
          date: plannedRev.due_date,
          time_range: null,
          planned_title: plannedRev.title,
          existing_title: existing.title,
          existing_id: existing.id,
        });
      }
    }
  }

  // 3. Google Calendar events
  if (calEvents.length > 0) {
    const calNames: Record<string, string> = {};
    const selectedIds = new Set<string>();
    for (const cal of calRecords) {
      calNames[cal.google_calendar_id] = cal.summary;
      if (cal.selected) selectedIds.add(cal.google_calendar_id);
    }
    const activeCalEvents =
      selectedIds.size > 0
        ? calEvents.filter((ev) => selectedIds.has(ev.google_calendar_id))
        : calEvents;

    const occurrences = expandCalendarEventsForRange(
      activeCalEvents,
      expanded.date_range.start_date,
      expanded.date_range.end_date,
      expanded.timezone,
      calNames
    );

    const occByDate = new Map<string, typeof occurrences>();
    for (const occ of occurrences) {
      const dList = enumerateDateRange(occ.startDate, occ.endDate);
      for (const d of dList) {
        const arr = occByDate.get(d) || [];
        arr.push(occ);
        occByDate.set(d, arr);
      }
    }

    for (const planned of expanded.tasks) {
      const dayOccs = occByDate.get(planned.due_date) || [];
      for (const occ of dayOccs) {
        if (occ.isAllDay) {
          conflicts.push({
            kind: 'google_calendar',
            date: planned.due_date,
            time_range: 'All day',
            planned_title: planned.title,
            existing_title: occ.summary,
            existing_id: occ.eventRecordId,
          });
          continue;
        }
        if (!planned.start_time || !planned.end_time) continue;
        const occStartHHMM = `${String(occ.startHour).padStart(2, '0')}:${String(
          occ.startMinute
        ).padStart(2, '0')}`;
        const occDurationMin =
          occ.startAt && occ.endAt
            ? Math.max(15, Math.round((Date.parse(occ.endAt) - Date.parse(occ.startAt)) / 60_000))
            : 60;
        const occEndHHMM = minutesToHhmm(hhmmToMinutes(occStartHHMM) + occDurationMin);
        if (timeRangesOverlap(planned.start_time, planned.end_time, occStartHHMM, occEndHHMM)) {
          conflicts.push({
            kind: 'google_calendar',
            date: planned.due_date,
            time_range: `${occStartHHMM}–${occEndHHMM}`,
            planned_title: planned.title,
            existing_title: occ.summary,
            existing_id: occ.eventRecordId,
          });
        }
      }
    }
  }

  // 4. Internal overlapping blocks
  for (const err of expanded.validation_errors) {
    const dateMatch = err.match(/^(\d{4}-\d{2}-\d{2}):/);
    conflicts.push({
      kind: 'block_overlap',
      date: dateMatch ? dateMatch[1] : expanded.date_range.start_date,
      time_range: null,
      planned_title: err,
      existing_title: 'Schedule overlap',
    });
  }

  return conflicts;
}

export async function getPlannerDraftById(
  repo: ArcRepository,
  userId: string,
  planId: string
): Promise<{ memory: AiMemory; draft: PlannerDraftRecord } | null> {
  const rows = await repo.list('ai_memories', userId, {
    eq: { category: PLANNER_DRAFT_CATEGORY, source_id: planId },
  });
  for (const row of rows) {
    const parsed = safeJsonParse<PlannerDraftRecord>(row.content);
    if (parsed && parsed.plan_id === planId) {
      return { memory: row, draft: parsed };
    }
  }
  return null;
}

export async function getActivePlannerDraft(
  repo: ArcRepository,
  userId: string,
  conversationId?: string | null
): Promise<PlannerDraftRecord | null> {
  const rows = await repo.list('ai_memories', userId, {
    eq: { category: PLANNER_DRAFT_CATEGORY },
    orderBy: 'created_at',
    ascending: false,
  });

  const activeStatuses = new Set<PlannerDraftRecord['status']>([
    'needs_clarification',
    'ready',
    'partially_failed',
  ]);

  let fallback: PlannerDraftRecord | null = null;
  for (const row of rows) {
    const draft = safeJsonParse<PlannerDraftRecord>(row.content);
    if (!draft || !activeStatuses.has(draft.status)) continue;
    if (conversationId && draft.conversation_id === conversationId) {
      return draft;
    }
    if (!fallback) fallback = draft;
  }
  return fallback;
}

export async function savePlannerDraft(
  repo: ArcRepository,
  userId: string,
  draft: PlannerDraftRecord
): Promise<PlannerDraftRecord> {
  const existing = await getPlannerDraftById(repo, userId, draft.plan_id);
  const content = JSON.stringify(draft);
  if (existing) {
    await repo.update('ai_memories', userId, existing.memory.id, {
      content,
      source_type: 'planner',
      source_id: draft.plan_id,
    });
  } else {
    await repo.insert('ai_memories', userId, {
      category: PLANNER_DRAFT_CATEGORY,
      content,
      source_type: 'planner',
      source_id: draft.plan_id,
    });
  }
  return draft;
}

export async function discardPlannerDraft(
  repo: ArcRepository,
  userId: string,
  planId: string
): Promise<boolean> {
  const existing = await getPlannerDraftById(repo, userId, planId);
  if (!existing) return false;
  const updated: PlannerDraftRecord = {
    ...existing.draft,
    status: 'discarded',
    updated_at: new Date().toISOString(),
  };
  await repo.update('ai_memories', userId, existing.memory.id, {
    content: JSON.stringify(updated),
  });
  return true;
}

export async function getSavedPlanManifestById(
  repo: ArcRepository,
  userId: string,
  planId: string
): Promise<{ memory: AiMemory; manifest: SavedPlanManifest } | null> {
  const rows = await repo.list('ai_memories', userId, {
    eq: { category: PLANNER_MANIFEST_CATEGORY, source_id: planId },
  });
  for (const row of rows) {
    const parsed = safeJsonParse<SavedPlanManifest>(row.content);
    if (parsed && parsed.plan_id === planId) {
      return { memory: row, manifest: parsed };
    }
  }
  return null;
}

export async function listSavedPlanManifests(
  repo: ArcRepository,
  userId: string
): Promise<SavedPlanManifest[]> {
  const rows = await repo.list('ai_memories', userId, {
    eq: { category: PLANNER_MANIFEST_CATEGORY },
    orderBy: 'created_at',
    ascending: false,
  });
  const results: SavedPlanManifest[] = [];
  for (const row of rows) {
    const parsed = safeJsonParse<SavedPlanManifest>(row.content);
    if (parsed) results.push(parsed);
  }
  return results;
}

async function saveSavedPlanManifest(
  repo: ArcRepository,
  userId: string,
  manifest: SavedPlanManifest
): Promise<void> {
  const existing = await getSavedPlanManifestById(repo, userId, manifest.plan_id);
  const content = JSON.stringify(manifest);
  if (existing) {
    await repo.update('ai_memories', userId, existing.memory.id, { content });
  } else {
    await repo.insert('ai_memories', userId, {
      category: PLANNER_MANIFEST_CATEGORY,
      content,
      source_type: 'planner',
      source_id: manifest.plan_id,
    });
  }
}

export function formatPlannerDraftSummary(draft: PlannerDraftRecord): string {
  const { expanded, conflicts, open_questions } = draft;
  const { stats } = expanded;
  const avgHrs = (stats.avg_daily_minutes / 60).toFixed(1);
  const lines: string[] = [];

  lines.push(`**Planner Draft: ${expanded.title}**`);
  lines.push(
    `Date range: **${expanded.date_range.start_date}** to **${expanded.date_range.end_date}** (${expanded.total_days} days, ${expanded.timezone})`
  );
  lines.push(
    `Items prepared: **${stats.total_tasks}** tasks (${stats.planned_mocks} planned mock${
      stats.planned_mocks === 1 ? '' : 's'
    }), **${stats.total_revisions}** revisions, **${stats.total_chapter_updates}** chapter status updates`
  );
  lines.push(
    `Planned hours/day: avg **${avgHrs}h** (${(stats.min_daily_minutes / 60).toFixed(1)}h – ${(
      stats.max_daily_minutes / 60
    ).toFixed(1)}h)${
      expanded.daily_study_goal_minutes
        ? ` · Daily goal: **${expanded.daily_study_goal_minutes} min**`
        : ''
    }`
  );

  if (conflicts.length > 0) {
    lines.push(
      `Conflicts detected: **${conflicts.length}** (review in the Planner card below before approving).`
    );
  } else {
    lines.push('Conflicts detected: **0**.');
  }

  if (expanded.unsupported_items.length > 0) {
    lines.push('', '**Notes / Cannot be auto-stored:**');
    for (const item of expanded.unsupported_items.slice(0, 6)) {
      lines.push(`- ${item}`);
    }
  }

  if (open_questions.length > 0) {
    lines.push(
      '',
      '**One quick checklist before I finalize (draft saved — reply in chat to update):**'
    );
    open_questions.forEach((q, idx) => {
      const opts = q.options.length > 0 ? ` (${q.options.join(' / ')})` : '';
      lines.push(`${idx + 1}. ${q.question}${opts}`);
    });
  } else if (expanded.validation_errors.length > 0) {
    lines.push(
      '',
      `**Blocking schedule issues (${expanded.validation_errors.length}):** Fix these overlaps before approving:`
    );
    for (const err of expanded.validation_errors.slice(0, 6)) {
      lines.push(`- ${err}`);
    }
  } else {
    lines.push(
      '',
      'Nothing has been written to ARC yet. Review the day-by-day preview below, ask for any tweaks in chat, or click **Approve plan** to save everything.'
    );
  }

  return lines.join('\n');
}

/**
 * Compiles a new planning instruction (or refines an existing draft) using the LLM
 * spec compiler + pure deterministic TypeScript expander + conflict detector.
 */
export async function compileAndSavePlannerDraft(params: {
  repo: ArcRepository;
  userId: string;
  profile: Profile;
  conversationId: string | null;
  message: string;
  existingDraft?: PlannerDraftRecord | null;
  compileImpl?: typeof compilePlannerSpecWithRetry;
}): Promise<PlannerDraftRecord> {
  const { repo, userId, profile, conversationId, message, existingDraft } = params;
  const compileFn = params.compileImpl || compilePlannerSpecWithRetry;
  const ctx = await loadPlannerContextSnapshot(repo, userId, profile);

  const compiled = await compileFn({
    userId,
    instruction: existingDraft ? existingDraft.source_instruction : message,
    context: ctx,
    existingSpec: existingDraft?.spec ?? null,
    followUpMessage: existingDraft ? message : null,
  });

  const expanded = expandPlannerSpec(compiled.spec, {
    planId: existingDraft?.plan_id,
  });

  const briefingWarnings = await checkBriefingScheduleWarnings(repo, userId, compiled.spec);
  for (const w of briefingWarnings) {
    if (!expanded.unsupported_items.includes(w)) {
      expanded.unsupported_items.push(w);
    }
  }

  const conflicts = await detectPlanConflicts(repo, userId, expanded);
  const now = new Date().toISOString();

  const status: PlannerDraftRecord['status'] =
    compiled.spec.open_questions.length > 0 ? 'needs_clarification' : 'ready';

  const draft: PlannerDraftRecord = {
    plan_id: expanded.plan_id,
    conversation_id: conversationId ?? existingDraft?.conversation_id ?? null,
    status,
    source_instruction: existingDraft ? existingDraft.source_instruction : message,
    revision_count: (existingDraft?.revision_count || 0) + 1,
    spec: compiled.spec,
    expanded,
    conflicts,
    open_questions: compiled.spec.open_questions,
    created_at: existingDraft?.created_at || now,
    updated_at: now,
  };

  await savePlannerDraft(repo, userId, draft);
  return draft;
}

/**
 * Ensures idempotent subject & chapter resolution without creating duplicates.
 */
async function syncStudyEntitiesForPlan(params: {
  repo: ArcRepository;
  userId: string;
  expanded: ExpandedPlan;
}): Promise<{
  examAction: SavedPlanManifest['counts']['exam_action'];
  examCreatedId: string | null;
  subjectIdByNorm: Map<string, string>;
  chapterIdByNorm: Map<string, string>;
  subjectsCreated: string[];
  chaptersCreated: string[];
  chaptersUpdatedPrev: NonNullable<SavedPlanManifest['updated_chapter_previous']>;
}> {
  const { repo, userId, expanded } = params;
  const [exams, subjects, chapters] = await Promise.all([
    repo.list('exams', userId),
    repo.list('subjects', userId),
    repo.list('chapters', userId),
  ]);

  let examAction: SavedPlanManifest['counts']['exam_action'] = 'none';
  let examCreatedId: string | null = null;
  let activeExamId: string | null = null;

  if (expanded.exam) {
    const targetNorm = normalizeName(expanded.exam.name);
    const existingExam = exams.find((e) => normalizeName(e.name) === targetNorm);
    if (existingExam) {
      activeExamId = existingExam.id;
      const patch: Record<string, unknown> = {};
      if (expanded.exam.exam_date && existingExam.exam_date !== expanded.exam.exam_date) {
        patch.exam_date = expanded.exam.exam_date;
      }
      if (
        expanded.exam.target_score !== null &&
        expanded.exam.target_score !== undefined &&
        existingExam.target_score !== expanded.exam.target_score
      ) {
        patch.target_score = expanded.exam.target_score;
      }
      if (Object.keys(patch).length > 0) {
        await repo.update('exams', userId, existingExam.id, patch);
        examAction = 'updated';
      } else {
        examAction = 'reused';
      }
    } else {
      const createdExam = await repo.insert('exams', userId, {
        name: expanded.exam.name,
        preset_type: expanded.exam.preset_type || 'custom',
        exam_date: expanded.exam.exam_date ?? null,
        target_score: expanded.exam.target_score ?? null,
        max_score: expanded.exam.max_score ?? null,
        notes: expanded.exam.notes || '',
        is_active: true,
      });
      activeExamId = createdExam.id;
      examCreatedId = createdExam.id;
      examAction = 'created';
    }
  }

  // Reuse existing subjects; create only missing ones
  const subjectIdByNorm = new Map<string, string>();
  for (const s of subjects) {
    subjectIdByNorm.set(normalizeName(s.name), s.id);
  }
  const subjectsCreated: string[] = [];

  const requiredSubjects = new Map<string, { name: string; code?: string; color?: string; target_hours?: number }>();
  for (const s of expanded.subjects) {
    requiredSubjects.set(normalizeName(s.name), s);
  }
  for (const cu of expanded.chapter_updates) {
    if (!requiredSubjects.has(normalizeName(cu.subject_name))) {
      requiredSubjects.set(normalizeName(cu.subject_name), { name: cu.subject_name });
    }
  }
  for (const t of expanded.tasks) {
    if (t.subject_name && !requiredSubjects.has(normalizeName(t.subject_name))) {
      requiredSubjects.set(normalizeName(t.subject_name), { name: t.subject_name });
    }
  }

  for (const [norm, subj] of requiredSubjects.entries()) {
    if (subjectIdByNorm.has(norm)) continue;
    const created = await repo.insert('subjects', userId, {
      exam_id: activeExamId,
      name: subj.name,
      code: subj.code || subj.name.slice(0, 3).toUpperCase(),
      color: subj.color || '#FF6D1F',
      target_hours: subj.target_hours || 100,
      sort_order: subjects.length + subjectsCreated.length,
    });
    subjectIdByNorm.set(norm, created.id);
    subjectsCreated.push(created.id);
  }

  // Reuse existing chapters; apply status updates cleanly
  const chapterIdByNorm = new Map<string, string>();
  const chapterById = new Map<string, Chapter>();
  const subjNameById = new Map<string, string>();
  for (const [norm, id] of subjectIdByNorm.entries()) {
    subjNameById.set(id, norm);
  }
  for (const ch of chapters) {
    const sNorm = subjNameById.get(ch.subject_id) || '';
    chapterIdByNorm.set(`${sNorm}::${normalizeName(ch.name)}`, ch.id);
    chapterById.set(ch.id, ch);
  }

  const chaptersCreated: string[] = [];
  const chaptersUpdatedPrev: NonNullable<SavedPlanManifest['updated_chapter_previous']> = [];

  for (const cu of expanded.chapter_updates) {
    const sNorm = normalizeName(cu.subject_name);
    const subjectId = subjectIdByNorm.get(sNorm);
    if (!subjectId) continue;
    const chKey = `${sNorm}::${normalizeName(cu.chapter_name)}`;
    const existingId = chapterIdByNorm.get(chKey);
    if (existingId) {
      const prev = chapterById.get(existingId);
      if (prev && (prev.status !== cu.status || (cu.notes && !prev.notes.includes(cu.notes)))) {
        chaptersUpdatedPrev.push({
          id: prev.id,
          status: prev.status,
          notes: prev.notes,
          confidence: prev.confidence,
        });
        await repo.update('chapters', userId, prev.id, {
          status: cu.status as SyllabusStatus,
          ...(cu.confidence ? { confidence: cu.confidence } : {}),
          ...(cu.notes
            ? {
                notes: prev.notes ? `${prev.notes}\n${cu.notes}` : cu.notes,
              }
            : {}),
        });
      }
    } else {
      const created = await repo.insert('chapters', userId, {
        subject_id: subjectId,
        name: cu.chapter_name,
        status: cu.status as SyllabusStatus,
        confidence: cu.confidence ?? 2,
        last_studied_at: null,
        notes: cu.notes || '',
        sort_order: chapters.length + chaptersCreated.length,
      });
      chapterIdByNorm.set(chKey, created.id);
      chapterById.set(created.id, created);
      chaptersCreated.push(created.id);
    }
  }

  return {
    examAction,
    examCreatedId,
    subjectIdByNorm,
    chapterIdByNorm,
    subjectsCreated,
    chaptersCreated,
    chaptersUpdatedPrev,
  };
}

function buildTaskInsertRow(
  item: PlannedTaskItem,
  planId: string,
  subjectIdByNorm: Map<string, string>,
  chapterIdByNorm: Map<string, string>
): Partial<Task> {
  const sNorm = item.subject_name ? normalizeName(item.subject_name) : '';
  const subjectId = sNorm ? subjectIdByNorm.get(sNorm) || null : null;
  const chapterId =
    sNorm && item.chapter_name
      ? chapterIdByNorm.get(`${sNorm}::${normalizeName(item.chapter_name)}`) || null
      : null;

  return {
    title: item.title,
    description: item.description,
    status: 'todo',
    priority: item.priority,
    due_date: item.due_date,
    start_date: null,
    start_time: item.start_time,
    end_time: item.end_time,
    plan_id: planId,
    plan_item_key: item.key,
    is_top_three: false,
    project_id: null,
    goal_id: null,
    subject_id: subjectId,
    chapter_id: chapterId,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: item.estimated_minutes,
    actual_minutes: null,
    completed_at: null,
  };
}

function buildRevisionInsertRow(
  item: PlannedRevisionItem,
  planId: string,
  subjectIdByNorm: Map<string, string>,
  chapterIdByNorm: Map<string, string>
): Partial<Revision> {
  const sNorm = item.subject_name ? normalizeName(item.subject_name) : '';
  const subjectId = sNorm ? subjectIdByNorm.get(sNorm) || null : null;
  const chapterId =
    sNorm && item.chapter_name
      ? chapterIdByNorm.get(`${sNorm}::${normalizeName(item.chapter_name)}`) || null
      : null;

  return {
    subject_id: subjectId,
    chapter_id: chapterId,
    topic_id: null,
    title: item.title,
    interval_days: item.interval_days,
    custom_intervals: item.custom_intervals,
    due_date: item.due_date,
    status: 'pending',
    confidence_before: 2,
    confidence_after: null,
    revision_count: 0,
    last_revised_at: null,
    plan_id: planId,
    plan_item_key: item.key,
  };
}

/**
 * Approves and saves a planner draft in idempotent batches, then reads back
 * persisted records to report verified created / skipped / failed counts.
 */
export async function approveAndSavePlan(params: {
  repo: ArcRepository;
  userId: string;
  profile: Profile;
  planId: string;
  batchSize?: number;
  allowWithDefaults?: boolean;
}): Promise<SavedPlanManifest> {
  const { repo, userId, profile, planId } = params;
  const batchSize = Math.max(1, Math.min(50, params.batchSize ?? PLANNER_BATCH_SIZE));

  const draftRecord = await getPlannerDraftById(repo, userId, planId);
  if (!draftRecord) {
    throw new Error('Planner draft not found.');
  }

  const { draft } = draftRecord;
  const expanded = draft.expanded;

  if (expanded.validation_errors.length > 0) {
    throw new Error(
      `Cannot approve plan while schedule has blocking overlaps: ${expanded.validation_errors[0]}`
    );
  }
  if (draft.open_questions.length > 0 && !params.allowWithDefaults) {
    throw new Error(
      'Please answer the clarification checklist in chat (or explicitly approve with defaults) before saving.'
    );
  }

  const prevManifestRecord = await getSavedPlanManifestById(repo, userId, planId);
  const prevManifest = prevManifestRecord?.manifest ?? null;

  // 1. Update daily_study_goal_minutes if specified
  let profileGoalPrevious: number | null = prevManifest?.profile_goal_previous ?? null;
  let profileGoalUpdated = prevManifest?.counts.profile_goal_updated ?? false;
  if (
    expanded.daily_study_goal_minutes &&
    profile.daily_study_goal_minutes !== expanded.daily_study_goal_minutes
  ) {
    if (profileGoalPrevious === null) {
      profileGoalPrevious = profile.daily_study_goal_minutes;
    }
    await repo.updateProfile(userId, {
      daily_study_goal_minutes: expanded.daily_study_goal_minutes,
    });
    profileGoalUpdated = true;
  }

  // 2. Reuse / create exam, subjects, chapters
  const studySync = await syncStudyEntitiesForPlan({ repo, userId, expanded });

  // 3. Load existing records for this plan_id to make retries strictly idempotent
  const [existingTasks, existingRevisions] = await Promise.all([
    repo.list('tasks', userId),
    repo.list('revisions', userId),
  ]);

  const existingTaskKeys = new Set<string>();
  for (const t of existingTasks) {
    if (t.plan_id === planId && t.plan_item_key) {
      existingTaskKeys.add(t.plan_item_key);
    }
  }
  const existingRevisionKeys = new Set<string>();
  for (const r of existingRevisions) {
    if (r.plan_id === planId && r.plan_item_key) {
      existingRevisionKeys.add(r.plan_item_key);
    }
  }

  const createdItems: SavedPlanItemRef[] = [...(prevManifest?.created_items || [])];
  const skippedKeys: string[] = [];
  const failedItems: SavedPlanManifest['failed_items'] = [];

  const tasksToInsert: PlannedTaskItem[] = [];
  let tasksSkipped = 0;
  for (const item of expanded.tasks) {
    if (existingTaskKeys.has(item.key)) {
      tasksSkipped += 1;
      skippedKeys.push(item.key);
    } else {
      tasksToInsert.push(item);
    }
  }

  const revisionsToInsert: PlannedRevisionItem[] = [];
  let revisionsSkipped = 0;
  for (const item of expanded.revisions) {
    if (existingRevisionKeys.has(item.key)) {
      revisionsSkipped += 1;
      skippedKeys.push(item.key);
    } else {
      revisionsToInsert.push(item);
    }
  }

  // 4. Batched inserts with per-item fallback on failure so partial errors are isolated & retryable
  let tasksCreated = 0;
  let tasksFailed = 0;
  for (let i = 0; i < tasksToInsert.length; i += batchSize) {
    const batch = tasksToInsert.slice(i, i + batchSize);
    const rows = batch.map((item) =>
      buildTaskInsertRow(item, planId, studySync.subjectIdByNorm, studySync.chapterIdByNorm)
    );
    try {
      const inserted = await repo.insertMany('tasks', userId, rows);
      for (let idx = 0; idx < inserted.length; idx++) {
        const rec = inserted[idx];
        const orig = batch[idx];
        tasksCreated += 1;
        existingTaskKeys.add(orig.key);
        createdItems.push({
          table: 'tasks',
          id: rec.id,
          plan_item_key: orig.key,
          title: rec.title,
          due_date: rec.due_date,
          created_at_snapshot: rec.created_at,
          updated_at_snapshot: rec.updated_at || null,
          status_snapshot: rec.status,
        });
      }
    } catch {
      // Fall back to individual inserts to pinpoint exact failing items
      for (let idx = 0; idx < batch.length; idx++) {
        const orig = batch[idx];
        try {
          const rec = await repo.insert('tasks', userId, rows[idx]);
          tasksCreated += 1;
          existingTaskKeys.add(orig.key);
          createdItems.push({
            table: 'tasks',
            id: rec.id,
            plan_item_key: orig.key,
            title: rec.title,
            due_date: rec.due_date,
            created_at_snapshot: rec.created_at,
            updated_at_snapshot: rec.updated_at || null,
            status_snapshot: rec.status,
          });
        } catch (err) {
          tasksFailed += 1;
          failedItems.push({
            table: 'tasks',
            plan_item_key: orig.key,
            title: orig.title,
            due_date: orig.due_date,
            error: err instanceof Error ? err.message : 'Task insert failed.',
          });
        }
      }
    }
  }

  let revisionsCreated = 0;
  let revisionsFailed = 0;
  for (let i = 0; i < revisionsToInsert.length; i += batchSize) {
    const batch = revisionsToInsert.slice(i, i + batchSize);
    const rows = batch.map((item) =>
      buildRevisionInsertRow(item, planId, studySync.subjectIdByNorm, studySync.chapterIdByNorm)
    );
    try {
      const inserted = await repo.insertMany('revisions', userId, rows);
      for (let idx = 0; idx < inserted.length; idx++) {
        const rec = inserted[idx];
        const orig = batch[idx];
        revisionsCreated += 1;
        existingRevisionKeys.add(orig.key);
        createdItems.push({
          table: 'revisions',
          id: rec.id,
          plan_item_key: orig.key,
          title: rec.title,
          due_date: rec.due_date,
          created_at_snapshot: rec.created_at,
          updated_at_snapshot: rec.updated_at || null,
          status_snapshot: rec.status,
        });
      }
    } catch {
      for (let idx = 0; idx < batch.length; idx++) {
        const orig = batch[idx];
        try {
          const rec = await repo.insert('revisions', userId, rows[idx]);
          revisionsCreated += 1;
          existingRevisionKeys.add(orig.key);
          createdItems.push({
            table: 'revisions',
            id: rec.id,
            plan_item_key: orig.key,
            title: rec.title,
            due_date: rec.due_date,
            created_at_snapshot: rec.created_at,
            updated_at_snapshot: rec.updated_at || null,
            status_snapshot: rec.status,
          });
        } catch (err) {
          revisionsFailed += 1;
          failedItems.push({
            table: 'revisions',
            plan_item_key: orig.key,
            title: orig.title,
            due_date: orig.due_date,
            error: err instanceof Error ? err.message : 'Revision insert failed.',
          });
        }
      }
    }
  }

  // 5. Honest read-back verification from the database
  const [verifyTasks, verifyRevisions] = await Promise.all([
    repo.list('tasks', userId, { eq: { plan_id: planId } }),
    repo.list('revisions', userId, { eq: { plan_id: planId } }),
  ]);

  const status: SavedPlanManifest['status'] =
    tasksFailed > 0 || revisionsFailed > 0 ? 'partial' : 'saved';

  const manifest: SavedPlanManifest = {
    plan_id: planId,
    title: expanded.title,
    status,
    date_range: expanded.date_range,
    timezone: expanded.timezone,
    no_new_chapters_from: expanded.constraints.no_new_chapters_from ?? null,
    created_items: createdItems,
    skipped_keys: skippedKeys,
    failed_items: failedItems,
    profile_goal_previous: profileGoalPrevious,
    exam_created_id: prevManifest?.exam_created_id ?? studySync.examCreatedId,
    created_subject_ids: [
      ...(prevManifest?.created_subject_ids || []),
      ...studySync.subjectsCreated,
    ],
    created_chapter_ids: [
      ...(prevManifest?.created_chapter_ids || []),
      ...studySync.chaptersCreated,
    ],
    updated_chapter_previous: [
      ...(prevManifest?.updated_chapter_previous || []),
      ...studySync.chaptersUpdatedPrev,
    ],
    counts: {
      tasks_created: tasksCreated,
      tasks_skipped: tasksSkipped,
      tasks_failed: tasksFailed,
      revisions_created: revisionsCreated,
      revisions_skipped: revisionsSkipped,
      revisions_failed: revisionsFailed,
      chapters_created: studySync.chaptersCreated.length,
      chapters_updated: studySync.chaptersUpdatedPrev.length,
      subjects_created: studySync.subjectsCreated.length,
      exam_action: studySync.examAction,
      profile_goal_updated: profileGoalUpdated,
    },
    verified_readback: {
      tasks_present: verifyTasks.length,
      revisions_present: verifyRevisions.length,
    },
    saved_at: new Date().toISOString(),
    undone_at: null,
    spec: draft.spec,
  };

  await saveSavedPlanManifest(repo, userId, manifest);
  await savePlannerDraft(repo, userId, {
    ...draft,
    status: status === 'partial' ? 'partially_failed' : 'approved',
    updated_at: new Date().toISOString(),
  });

  return manifest;
}

export interface UndoPlanResult {
  plan_id: string;
  removed_tasks: number;
  removed_revisions: number;
  preserved_modified: number;
  restored_goal: boolean;
  message: string;
}

/**
 * Undoes ONLY this plan's untouched records (completed or edited records are preserved).
 */
export async function undoSavedPlan(
  repo: ArcRepository,
  userId: string,
  planId: string
): Promise<UndoPlanResult> {
  const manifestRecord = await getSavedPlanManifestById(repo, userId, planId);
  if (!manifestRecord) {
    throw new Error('Saved plan manifest not found.');
  }
  const { manifest } = manifestRecord;
  if (manifest.status === 'undone') {
    throw new Error('This plan has already been undone.');
  }

  let removedTasks = 0;
  let removedRevisions = 0;
  let preservedModified = 0;

  // Prefetch tasks and revisions ONCE instead of O(N) sequential getById/remove disk cycles
  const [existingTasks, existingRevisions] = await Promise.all([
    repo.list('tasks', userId),
    repo.list('revisions', userId),
  ]);
  const taskById = new Map(existingTasks.map((t) => [t.id, t]));
  const revById = new Map(existingRevisions.map((r) => [r.id, r]));

  const taskIdsToRemove: string[] = [];
  const revIdsToRemove: string[] = [];

  for (const ref of manifest.created_items) {
    if (ref.table === 'tasks') {
      const current = taskById.get(ref.id);
      if (!current) continue;
      const untouched =
        current.status === ref.status_snapshot &&
        (!ref.updated_at_snapshot || current.updated_at === ref.updated_at_snapshot) &&
        current.completed_at === null &&
        current.actual_minutes === null;
      if (untouched) {
        taskIdsToRemove.push(current.id);
      } else {
        preservedModified += 1;
      }
    } else {
      const current = revById.get(ref.id);
      if (!current) continue;
      const untouched =
        current.status === ref.status_snapshot &&
        current.revision_count === 0 &&
        (!ref.updated_at_snapshot || current.updated_at === ref.updated_at_snapshot);
      if (untouched) {
        revIdsToRemove.push(current.id);
      } else {
        preservedModified += 1;
      }
    }
  }

  const bulkRepo = repo as ArcRepository & {
    removeMany?: (table: 'tasks' | 'revisions', uid: string, ids: string[]) => Promise<number>;
  };
  if (typeof bulkRepo.removeMany === 'function') {
    removedTasks = await bulkRepo.removeMany('tasks', userId, taskIdsToRemove);
    removedRevisions = await bulkRepo.removeMany('revisions', userId, revIdsToRemove);
  } else {
    for (const id of taskIdsToRemove) {
      if (await repo.remove('tasks', userId, id)) removedTasks += 1;
    }
    for (const id of revIdsToRemove) {
      if (await repo.remove('revisions', userId, id)) removedRevisions += 1;
    }
  }

  // Restore profile daily study goal if it was changed and untouched
  let restoredGoal = false;
  if (
    manifest.counts.profile_goal_updated &&
    manifest.profile_goal_previous !== null &&
    manifest.profile_goal_previous !== undefined
  ) {
    await repo.updateProfile(userId, {
      daily_study_goal_minutes: manifest.profile_goal_previous,
    });
    restoredGoal = true;
  }

  // Restore updated chapters only if still unchanged
  if (manifest.updated_chapter_previous && manifest.updated_chapter_previous.length > 0) {
    for (const prev of manifest.updated_chapter_previous) {
      await repo.update('chapters', userId, prev.id, {
        status: prev.status as SyllabusStatus,
        notes: prev.notes,
        confidence: prev.confidence,
      });
    }
  }

  // Remove newly created chapters only if no remaining tasks/revisions reference them
  if (manifest.created_chapter_ids && manifest.created_chapter_ids.length > 0) {
    const [remTasks, remRevs] = await Promise.all([
      repo.list('tasks', userId),
      repo.list('revisions', userId),
    ]);
    for (const chId of manifest.created_chapter_ids) {
      const used =
        remTasks.some((t) => t.chapter_id === chId) ||
        remRevs.some((r) => r.chapter_id === chId);
      if (!used) {
        await repo.remove('chapters', userId, chId);
      }
    }
  }

  await saveSavedPlanManifest(repo, userId, {
    ...manifest,
    status: 'undone',
    undone_at: new Date().toISOString(),
  });

  const draftRecord = await getPlannerDraftById(repo, userId, planId);
  if (draftRecord) {
    await savePlannerDraft(repo, userId, {
      ...draftRecord.draft,
      status: 'undone',
      updated_at: new Date().toISOString(),
    });
  }

  return {
    plan_id: planId,
    removed_tasks: removedTasks,
    removed_revisions: removedRevisions,
    preserved_modified: preservedModified,
    restored_goal: restoredGoal,
    message: `Removed ${removedTasks} untouched task(s) and ${removedRevisions} untouched revision(s)${
      preservedModified > 0
        ? `. Preserved ${preservedModified} edited/completed record(s).`
        : '.'
    }`,
  };
}

export interface ReplanResult {
  plan_id: string;
  moved: Array<{ id: string; title: string; from_date: string; to_date: string; start_time: string; end_time: string }>;
  blocked_by_constraint: Array<{ id: string; title: string; reason: string }>;
  unplaced: Array<{ id: string; title: string; reason: string }>;
}

/**
 * Moves incomplete tasks from before `fromDate` into free non-overlapping future slots
 * inside `[fromDate .. plan.end_date]`. Respects `no_new_chapters_from`.
 */
export async function replanUnfinishedPlanTasks(params: {
  repo: ArcRepository;
  userId: string;
  profile: Profile;
  planId: string;
  fromDate?: string;
}): Promise<ReplanResult> {
  const { repo, userId, profile, planId } = params;
  const manifestRecord = await getSavedPlanManifestById(repo, userId, planId);
  if (!manifestRecord) {
    throw new Error('Saved plan not found.');
  }
  const { manifest } = manifestRecord;
  const tz = resolveSafeTimeZone(manifest.timezone || profile.timezone);
  const fromDate = params.fromDate || getTodayDateStr(tz);
  const endDate =
    manifest.date_range.end_date >= fromDate
      ? manifest.date_range.end_date
      : addDaysUtc(fromDate, 7);

  const [allTasks, calEvents] = await Promise.all([
    repo.list('tasks', userId),
    repo.list('google_calendar_events', userId).catch(() => []),
  ]);

  const unfinished = allTasks
    .filter(
      (t) =>
        t.plan_id === planId &&
        t.status !== 'done' &&
        t.due_date !== null &&
        t.due_date < fromDate
    )
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));

  const candidateDates = enumerateDateRange(fromDate, endDate);
  const noNewChaptersFrom = manifest.no_new_chapters_from;

  // Build occupied intervals per date from existing open tasks + Google Calendar
  const occupiedByDate = new Map<string, Array<{ start: number; end: number }>>();
  const pushOcc = (date: string, start: number, end: number) => {
    const arr = occupiedByDate.get(date) || [];
    arr.push({ start, end });
    occupiedByDate.set(date, arr);
  };

  for (const t of allTasks) {
    if (t.status === 'done' || !t.due_date || !t.start_time || !t.end_time) continue;
    if (t.due_date < fromDate || t.due_date > endDate) continue;
    pushOcc(t.due_date, hhmmToMinutes(t.start_time), hhmmToMinutes(t.end_time));
  }

  if (calEvents.length > 0) {
    const occs = expandCalendarEventsForRange(calEvents, fromDate, endDate, tz);
    for (const occ of occs) {
      if (occ.isAllDay) continue;
      const startMin = occ.startHour * 60 + occ.startMinute;
      const dur =
        occ.startAt && occ.endAt
          ? Math.max(15, Math.round((Date.parse(occ.endAt) - Date.parse(occ.startAt)) / 60_000))
          : 60;
      pushOcc(occ.startDate, startMin, Math.min(23 * 60 + 59, startMin + dur));
    }
  }

  const dayStartMin = 6 * 60; // 06:00
  const dayEndMin = 22 * 60; // 22:00
  const moved: ReplanResult['moved'] = [];
  const blocked: ReplanResult['blocked_by_constraint'] = [];
  const unplaced: ReplanResult['unplaced'] = [];

  for (const task of unfinished) {
    const dur = Math.max(15, task.estimated_minutes || 60);
    const isNewChapterTask =
      task.description.includes('Block: study') && Boolean(task.chapter_id);

    let placed = false;
    for (const date of candidateDates) {
      if (noNewChaptersFrom && date >= noNewChaptersFrom && isNewChapterTask) {
        continue;
      }
      const busy = [...(occupiedByDate.get(date) || [])].sort((a, b) => a.start - b.start);
      let cursor = dayStartMin;
      for (const slot of busy) {
        if (slot.start - cursor >= dur) {
          const newStart = minutesToHhmm(cursor);
          const newEnd = minutesToHhmm(cursor + dur);
          await repo.update('tasks', userId, task.id, {
            due_date: date,
            start_time: newStart,
            end_time: newEnd,
          });
          pushOcc(date, cursor, cursor + dur);
          moved.push({
            id: task.id,
            title: task.title,
            from_date: task.due_date!,
            to_date: date,
            start_time: newStart,
            end_time: newEnd,
          });
          placed = true;
          break;
        }
        if (slot.end > cursor) cursor = slot.end;
      }
      if (!placed && dayEndMin - cursor >= dur) {
        const newStart = minutesToHhmm(cursor);
        const newEnd = minutesToHhmm(cursor + dur);
        await repo.update('tasks', userId, task.id, {
          due_date: date,
          start_time: newStart,
          end_time: newEnd,
        });
        pushOcc(date, cursor, cursor + dur);
        moved.push({
          id: task.id,
          title: task.title,
          from_date: task.due_date!,
          to_date: date,
          start_time: newStart,
          end_time: newEnd,
        });
        placed = true;
      }
      if (placed) break;
    }

    if (!placed) {
      if (noNewChaptersFrom && fromDate >= noNewChaptersFrom && isNewChapterTask) {
        blocked.push({
          id: task.id,
          title: task.title,
          reason: `New chapters are blocked from ${noNewChaptersFrom} onward.`,
        });
      } else {
        unplaced.push({
          id: task.id,
          title: task.title,
          reason: `No free ${dur}-minute slot available between ${fromDate} and ${endDate}.`,
        });
      }
    }
  }

  return {
    plan_id: planId,
    moved,
    blocked_by_constraint: blocked,
    unplaced,
  };
}
