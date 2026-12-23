import crypto from 'node:crypto';
import { STUDY_TASK_MARKER } from '@/lib/domain/study-tasks';
import { resolveSafeTimeZone } from '@/lib/integrations/calendar-time';
import type {
  ExpandedPlan,
  PlannedChapterUpdate,
  PlannedRevisionItem,
  PlannedTaskItem,
  PlannerAssignment,
  PlannerDaySummary,
  PlannerMock,
  PlannerSpec,
  PlannerTemplate,
  PlannerTemplateBlock,
} from '@/lib/planner/spec';

export const PLANNED_MOCK_MARKER = '[arc:mock]';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeRangesOverlap(
  aStart: string | null,
  aEnd: string | null,
  bStart: string | null,
  bEnd: string | null
): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  const as = hhmmToMinutes(aStart);
  const ae = hhmmToMinutes(aEnd);
  const bs = hhmmToMinutes(bStart);
  const be = hhmmToMinutes(bEnd);
  return as < be && bs < ae;
}

/**
 * UTC-pure YYYY-MM-DD arithmetic (zero dependence on host timezone or DST).
 */
export function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getWeekdayIndexUtc(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function enumerateDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  if (endDate < startDate) return dates;
  let cursor = startDate;
  for (let i = 0; i < 121 && cursor <= endDate; i++) {
    dates.push(cursor);
    cursor = addDaysUtc(cursor, 1);
  }
  return dates;
}

export function slugifyKey(input: string): string {
  const clean = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'item';
}

/**
 * Produces a deterministic UUID-shaped identifier for a plan so retries and
 * `ai_memories.source_id` (uuid column in Postgres) both stay valid and stable.
 */
export function createDeterministicPlanId(seed: string): string {
  const hash = crypto.createHash('sha256').update(seed).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `${((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)}${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

function normalizeName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickTemplateForDate(
  date: string,
  spec: PlannerSpec,
  hasMock: boolean,
  hasAssignments: boolean
): { templateId: string; blocks: PlannerTemplateBlock[] } {
  const override = spec.date_overrides.find((o) => o.date === date);
  if (override?.blocks && override.blocks.length > 0) {
    return {
      templateId: override.template_id || `override-${date}`,
      blocks: override.blocks,
    };
  }
  if (override?.template_id) {
    const chosen = spec.templates.find((t) => t.id === override.template_id);
    if (chosen) return { templateId: chosen.id, blocks: chosen.blocks };
  }

  const dow = getWeekdayIndexUtc(date);
  const isWeekend = dow === 0 || dow === 6;

  if (hasMock) {
    const mockTpl = spec.templates.find((t) => t.applies_to === 'mock_day');
    if (mockTpl) return { templateId: mockTpl.id, blocks: mockTpl.blocks };
  }
  if (!hasAssignments) {
    const revTpl = spec.templates.find((t) => t.applies_to === 'revision_day');
    if (revTpl && !isWeekend) return { templateId: revTpl.id, blocks: revTpl.blocks };
  }
  if (isWeekend) {
    const weekendTpl = spec.templates.find((t) => t.applies_to === 'weekend');
    if (weekendTpl) return { templateId: weekendTpl.id, blocks: weekendTpl.blocks };
  } else {
    const weekdayTpl = spec.templates.find((t) => t.applies_to === 'weekday');
    if (weekdayTpl) return { templateId: weekdayTpl.id, blocks: weekdayTpl.blocks };
  }

  const def: PlannerTemplate =
    spec.templates.find((t) => t.applies_to === 'default') || spec.templates[0];
  return { templateId: def.id, blocks: def.blocks };
}

function buildTaskDescription(params: {
  baseNotes?: string;
  planTitle: string;
  planId: string;
  kind: PlannedTaskItem['kind'];
  subject?: string | null;
  chapter?: string | null;
  isMock?: boolean;
}): string {
  const lines: string[] = [];
  if (params.baseNotes?.trim()) lines.push(params.baseNotes.trim());
  const meta: string[] = [];
  if (params.subject) meta.push(params.subject);
  if (params.chapter) meta.push(params.chapter);
  if (meta.length > 0) lines.push(`Topic: ${meta.join(' · ')}`);
  lines.push(`Block: ${params.kind}`);
  lines.push(`[ARC Study · plan:${params.planId.slice(0, 8)} · ${params.planTitle}]`);
  lines.push(STUDY_TASK_MARKER);
  if (params.isMock) lines.push(PLANNED_MOCK_MARKER);
  return lines.join('\n').trim();
}

function applyMockBlocks(
  date: string,
  baseBlocks: PlannerTemplateBlock[],
  mocks: PlannerMock[]
): { blocks: PlannerTemplateBlock[]; mockMetaByBlockIndex: Map<number, PlannerMock> } {
  const blocks: PlannerTemplateBlock[] = baseBlocks.map((b) => ({ ...b }));
  const mockMetaByBlockIndex = new Map<number, PlannerMock>();

  for (const mock of mocks) {
    const ms = mock.start_time || '09:00';
    const me =
      mock.end_time ||
      minutesToHhmm(hhmmToMinutes(ms) + (mock.duration_minutes || 180));

    // Remove or replace template blocks that collide with an explicit mock window
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (timeRangesOverlap(blocks[i].start_time, blocks[i].end_time, ms, me)) {
        blocks.splice(i, 1);
      }
    }

    const mockBlock: PlannerTemplateBlock = {
      start_time: ms,
      end_time: me,
      title: `Planned Mock: ${mock.name}`,
      kind: 'mock',
      subject: null,
      priority: 'urgent',
      notes: [
        'Planned mock test (result not recorded yet — log score after attempting).',
        mock.max_marks ? `Max marks: ${mock.max_marks}` : '',
        mock.syllabus ? `Syllabus: ${mock.syllabus}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
    blocks.push(mockBlock);
    mockMetaByBlockIndex.set(blocks.length - 1, mock);

    if (mock.analysis_start_time && mock.analysis_end_time) {
      for (let i = blocks.length - 1; i >= 0; i--) {
        const candidate = blocks[i];
        if (candidate === mockBlock) continue;
        if (
          timeRangesOverlap(
            candidate.start_time,
            candidate.end_time,
            mock.analysis_start_time,
            mock.analysis_end_time
          )
        ) {
          blocks.splice(i, 1);
        }
      }
      blocks.push({
        start_time: mock.analysis_start_time,
        end_time: mock.analysis_end_time,
        title: `Mock Analysis: ${mock.name}`,
        kind: 'analysis',
        subject: null,
        priority: 'high',
        notes: 'Analyze errors and log real mistakes after completing the mock test.',
      });
    }
  }

  // Re-sort chronologically and rebuild mock metadata map by object identity
  const indexed = blocks.map((b, idx) => ({ b, mock: mockMetaByBlockIndex.get(idx) || null }));
  indexed.sort((a, b) => hhmmToMinutes(a.b.start_time) - hhmmToMinutes(b.b.start_time));

  const nextMap = new Map<number, PlannerMock>();
  const sortedBlocks = indexed.map((entry, idx) => {
    if (entry.mock) nextMap.set(idx, entry.mock);
    return entry.b;
  });

  return { blocks: sortedBlocks, mockMetaByBlockIndex: nextMap };
}

/**
 * Pure deterministic expansion from a compact `PlannerSpec` into dated tasks,
 * planned mocks (stored as tasks, never fabricated mock_tests results),
 * spaced revisions (1/3/7 days), and chapter updates.
 */
export function expandPlannerSpec(
  spec: PlannerSpec,
  options?: { planId?: string }
): ExpandedPlan {
  const safeTz = resolveSafeTimeZone(spec.timezone || 'Asia/Kolkata');
  const planId =
    options?.planId ||
    createDeterministicPlanId(
      `${spec.title}|${spec.date_range.start_date}|${spec.date_range.end_date}|${safeTz}`
    );

  const dates = enumerateDateRange(spec.date_range.start_date, spec.date_range.end_date);
  const warnings: string[] = [];
  const validationErrors: string[] = [];
  const unsupportedItems = [...(spec.unsupported_items || [])];

  if (spec.revision_rule.include_mistakes_on_log_only) {
    const note =
      'Mistake-based revisions are NOT generated in advance; ARC creates them when you actually log a mistake.';
    if (!unsupportedItems.some((u) => u.toLowerCase().includes('mistake'))) {
      unsupportedItems.push(note);
    }
  }
  if (spec.mocks.length > 0) {
    const note =
      'Planned mocks are stored as scheduled study tasks (no invented scores). Log actual marks in Study -> Mock Tests after taking each mock.';
    if (!unsupportedItems.some((u) => u.toLowerCase().includes('planned mock'))) {
      unsupportedItems.push(note);
    }
  }

  // Track intentionally skipped chapters
  const skippedChapterKeys = new Set<string>();
  const skippedChapters: Array<{ subject: string; name: string }> = [];
  const chapterUpdates: PlannedChapterUpdate[] = [];
  const seenChapterUpdateKeys = new Set<string>();

  for (const ch of spec.chapters) {
    const normKey = `${normalizeName(ch.subject)}::${normalizeName(ch.name)}`;
    if (ch.status === 'skipped') {
      skippedChapterKeys.add(normKey);
      skippedChapters.push({ subject: ch.subject, name: ch.name });
      warnings.push(`Excluded intentionally skipped chapter: ${ch.subject} — ${ch.name}.`);
    }
    if (ch.status !== 'unknown' && !seenChapterUpdateKeys.has(normKey)) {
      seenChapterUpdateKeys.add(normKey);
      chapterUpdates.push({
        key: `ch:${slugifyKey(ch.subject)}:${slugifyKey(ch.name)}`,
        subject_name: ch.subject,
        chapter_name: ch.name,
        status: ch.status,
        confidence: ch.confidence ?? null,
        notes:
          ch.status === 'skipped'
            ? [ch.notes, 'Intentionally skipped in planner.'].filter(Boolean).join(' ')
            : ch.notes || '',
      });
    }
  }

  // Group assignments and mocks by date
  const avoidDates = new Set(spec.constraints.avoid_dates || []);
  const assignmentsByDate = new Map<string, PlannerAssignment[]>();
  const noNewChaptersFrom = spec.constraints.no_new_chapters_from || null;

  for (const a of spec.assignments) {
    const normKey = `${normalizeName(a.subject)}::${normalizeName(a.chapter)}`;
    if (skippedChapterKeys.has(normKey)) {
      warnings.push(
        `Skipped assignment on ${a.date} for intentionally skipped chapter "${a.chapter}" (${a.subject}).`
      );
      continue;
    }
    if (noNewChaptersFrom && a.date >= noNewChaptersFrom && a.kind === 'new_chapter') {
      warnings.push(
        `Blocked new chapter "${a.chapter}" (${a.subject}) on ${a.date} due to no-new-chapters rule starting ${noNewChaptersFrom}.`
      );
      continue;
    }
    const list = assignmentsByDate.get(a.date) || [];
    list.push(a);
    assignmentsByDate.set(a.date, list);
  }

  const mocksByDate = new Map<string, PlannerMock[]>();
  for (const m of spec.mocks) {
    const list = mocksByDate.get(m.date) || [];
    list.push(m);
    mocksByDate.set(m.date, list);
  }

  const allTasks: PlannedTaskItem[] = [];
  const allRevisions: PlannedRevisionItem[] = [];
  const seenTaskKeys = new Set<string>();
  const seenRevisionKeys = new Set<string>();
  const days: PlannerDaySummary[] = [];

  for (const date of dates) {
    const weekday = WEEKDAY_NAMES[getWeekdayIndexUtc(date)];
    const dayWarnings: string[] = [];

    if (avoidDates.has(date)) {
      days.push({
        date,
        weekday,
        template_id: 'rest-day',
        total_minutes: 0,
        tasks: [],
        revisions: [],
        warnings: ['Marked as rest/avoid date.'],
      });
      continue;
    }

    const dayAssignments = [...(assignmentsByDate.get(date) || [])];
    const dayMocks = mocksByDate.get(date) || [];

    const picked = pickTemplateForDate(date, spec, dayMocks.length > 0, dayAssignments.length > 0);
    const { blocks: rawBlocks, mockMetaByBlockIndex } = applyMockBlocks(
      date,
      picked.blocks,
      dayMocks
    );

    const activeBlocks = rawBlocks.filter((b) => b.kind !== 'break');

    // Validate block time ordering and zero overlaps on this day
    for (let i = 0; i < activeBlocks.length; i++) {
      const a = activeBlocks[i];
      if (hhmmToMinutes(a.end_time) <= hhmmToMinutes(a.start_time)) {
        const msg = `${date}: Invalid block "${a.title}" (${a.start_time}–${a.end_time}); end_time must be after start_time.`;
        validationErrors.push(msg);
        dayWarnings.push(msg);
      }
      for (let j = i + 1; j < activeBlocks.length; j++) {
        const b = activeBlocks[j];
        if (timeRangesOverlap(a.start_time, a.end_time, b.start_time, b.end_time)) {
          const msg = `${date}: Overlapping blocks "${a.title}" (${a.start_time}–${a.end_time}) and "${b.title}" (${b.start_time}–${b.end_time}).`;
          validationErrors.push(msg);
          dayWarnings.push(msg);
        }
      }
    }

    // Match day assignments onto template slots (first by slot_hint, then by subject + kind)
    const remainingAssignments = [...dayAssignments];
    const dayTasks: PlannedTaskItem[] = [];

    for (let idx = 0; idx < activeBlocks.length; idx++) {
      const block = activeBlocks[idx];
      const duration = Math.max(1, hhmmToMinutes(block.end_time) - hhmmToMinutes(block.start_time));
      const isMockBlock = block.kind === 'mock';
      const mockMeta = mockMetaByBlockIndex.get(idx);

      let matchedAssignment: PlannerAssignment | undefined;
      if (!isMockBlock && block.kind !== 'analysis' && block.kind !== 'buffer') {
        const hintIdx = remainingAssignments.findIndex(
          (a) => a.slot_hint && block.title.toLowerCase().includes(a.slot_hint.toLowerCase())
        );
        if (hintIdx >= 0) {
          matchedAssignment = remainingAssignments.splice(hintIdx, 1)[0];
        } else if (block.subject) {
          const subjNorm = normalizeName(block.subject);
          const subjIdx = remainingAssignments.findIndex(
            (a) => normalizeName(a.subject) === subjNorm
          );
          if (subjIdx >= 0) {
            matchedAssignment = remainingAssignments.splice(subjIdx, 1)[0];
          }
        } else if (remainingAssignments.length > 0 && block.kind === 'study') {
          matchedAssignment = remainingAssignments.shift();
        }
      }

      const subjectName = matchedAssignment?.subject || block.subject || null;
      const chapterName = matchedAssignment?.chapter || null;
      const isNewChapter = matchedAssignment?.kind === 'new_chapter';

      const effectiveTitle = isMockBlock && mockMeta
        ? `Planned Mock: ${mockMeta.name}`
        : matchedAssignment
          ? `${matchedAssignment.subject}: ${matchedAssignment.chapter} (${block.title})`
          : noNewChaptersFrom && date >= noNewChaptersFrom && block.kind === 'study'
            ? `${block.title} — Revision & Practice`
            : block.title;

      const baseNotes = [block.notes, matchedAssignment?.notes].filter(Boolean).join(' ');
      const description = buildTaskDescription({
        baseNotes,
        planTitle: spec.title,
        planId,
        kind: block.kind,
        subject: subjectName,
        chapter: chapterName,
        isMock: isMockBlock,
      });

      const keyBase = `task:${date}:${block.start_time}-${block.end_time}:${slugifyKey(effectiveTitle)}`;
      let key = keyBase;
      let suffix = 2;
      while (seenTaskKeys.has(key)) {
        key = `${keyBase}-${suffix++}`;
      }
      seenTaskKeys.add(key);

      const taskItem: PlannedTaskItem = {
        key,
        due_date: date,
        start_time: block.start_time,
        end_time: block.end_time,
        estimated_minutes: duration,
        title: effectiveTitle.slice(0, 240),
        description,
        priority: block.priority || 'high',
        kind: block.kind,
        subject_name: subjectName,
        chapter_name: chapterName,
        is_planned_mock: isMockBlock,
        is_new_chapter: Boolean(isNewChapter),
      };
      dayTasks.push(taskItem);
      allTasks.push(taskItem);
    }

    // Warn about any unplaced assignments on this date instead of silently dropping them
    for (const leftover of remainingAssignments) {
      const msg = `${date}: Assignment "${leftover.subject} — ${leftover.chapter}" had no matching slot in template "${picked.templateId}".`;
      dayWarnings.push(msg);
      warnings.push(msg);
    }

    const totalMinutes = dayTasks.reduce((sum, t) => sum + t.estimated_minutes, 0);
    if (spec.constraints.max_daily_minutes && totalMinutes > spec.constraints.max_daily_minutes) {
      const msg = `${date}: Total planned time (${totalMinutes}m) exceeds max_daily_minutes (${spec.constraints.max_daily_minutes}m).`;
      dayWarnings.push(msg);
      warnings.push(msg);
    }

    days.push({
      date,
      weekday,
      template_id: picked.templateId,
      total_minutes: totalMinutes,
      tasks: dayTasks,
      revisions: [],
      warnings: dayWarnings,
    });
  }

  // Generate spaced revisions deterministically (1/3/7 days by default)
  const intervals = [...new Set(spec.revision_rule.intervals_days)].sort((a, b) => a - b);
  const daysByDate = new Map(days.map((d) => [d.date, d]));
  const prefix = spec.revision_rule.title_prefix || 'Revise';

  if (spec.revision_rule.include_new_chapters) {
    for (const task of allTasks) {
      if (!task.is_new_chapter || !task.chapter_name) continue;
      for (const offset of intervals) {
        const dueDate = addDaysUtc(task.due_date, offset);
        if (dueDate > spec.date_range.end_date) continue;
        const revKey = `rev:${slugifyKey(task.subject_name || 'study')}:${slugifyKey(
          task.chapter_name
        )}:from-${task.due_date}:d+${offset}`;
        if (seenRevisionKeys.has(revKey)) continue;
        seenRevisionKeys.add(revKey);

        const revItem: PlannedRevisionItem = {
          key: revKey,
          due_date: dueDate,
          interval_days: offset,
          custom_intervals: intervals,
          title: `${prefix} (D+${offset}): ${task.subject_name ? `${task.subject_name} — ` : ''}${
            task.chapter_name
          }`.slice(0, 240),
          subject_name: task.subject_name,
          chapter_name: task.chapter_name,
          source_date: task.due_date,
        };
        allRevisions.push(revItem);
        daysByDate.get(dueDate)?.revisions.push(revItem);
      }
    }
  }

  if (spec.revision_rule.include_mocks) {
    for (const mock of spec.mocks) {
      for (const offset of intervals) {
        const dueDate = addDaysUtc(mock.date, offset);
        if (dueDate > spec.date_range.end_date) continue;
        const revKey = `rev:mock:${slugifyKey(mock.name)}:from-${mock.date}:d+${offset}`;
        if (seenRevisionKeys.has(revKey)) continue;
        seenRevisionKeys.add(revKey);

        const revItem: PlannedRevisionItem = {
          key: revKey,
          due_date: dueDate,
          interval_days: offset,
          custom_intervals: intervals,
          title: `Mock Review (D+${offset}): ${mock.name}`.slice(0, 240),
          subject_name: null,
          chapter_name: null,
          source_date: mock.date,
        };
        allRevisions.push(revItem);
        daysByDate.get(dueDate)?.revisions.push(revItem);
      }
    }
  }

  const dailyMinutes = days.map((d) => d.total_minutes);
  const totalMinutesAll = dailyMinutes.reduce((s, m) => s + m, 0);
  const plannedMocksCount = allTasks.filter((t) => t.is_planned_mock).length;

  return {
    plan_id: planId,
    title: spec.title,
    timezone: safeTz,
    date_range: { ...spec.date_range },
    total_days: dates.length,
    daily_study_goal_minutes: spec.daily_study_goal_minutes ?? null,
    exam: spec.exam ?? null,
    briefings: spec.briefings ?? null,
    constraints: spec.constraints,
    subjects: spec.subjects,
    chapter_updates: chapterUpdates,
    skipped_chapters: skippedChapters,
    tasks: allTasks,
    revisions: allRevisions,
    days,
    stats: {
      total_tasks: allTasks.length,
      planned_mocks: plannedMocksCount,
      total_revisions: allRevisions.length,
      total_chapter_updates: chapterUpdates.length,
      total_minutes: totalMinutesAll,
      avg_daily_minutes: days.length > 0 ? Math.round(totalMinutesAll / days.length) : 0,
      min_daily_minutes: dailyMinutes.length > 0 ? Math.min(...dailyMinutes) : 0,
      max_daily_minutes: dailyMinutes.length > 0 ? Math.max(...dailyMinutes) : 0,
    },
    warnings,
    validation_errors: validationErrors,
    unsupported_items: unsupportedItems,
  };
}
