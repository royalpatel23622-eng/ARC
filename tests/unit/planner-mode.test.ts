import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planCommand } from '@/core/universal';
import { isTaskDeletionIntent } from '@/lib/ai/task-deletion';
import { LocalRepository } from '@/lib/db/local-repository';
import { calculateSyllabusProgress } from '@/lib/domain/calculations';
import {
  CHAT_MESSAGE_MAX_CHARS,
  isLongPlanningInstruction,
  isPlannerDraftReply,
} from '@/lib/planner/intent';
import {
  expandPlannerSpec,
  hhmmToMinutes,
  timeRangesOverlap,
} from '@/lib/planner/expander';
import {
  compilePlannerSpecWithRetry,
  computePlannerMaxTokens,
  parseRetryAfterSeconds,
  PlannerLlmError,
} from '@/lib/planner/llm';
import {
  approveAndSavePlan,
  compileAndSavePlannerDraft,
  getActivePlannerDraft,
  replanUnfinishedPlanTasks,
  undoSavedPlan,
} from '@/lib/planner/service';
import type { PlannerSpec } from '@/lib/planner/spec';

const tempDirs: string[] = [];

async function makeTempRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-planner-test-'));
  tempDirs.push(dir);
  const repo = new LocalRepository(path.join(dir, 'arc-store.json'));
  const userId = '00000000-0000-4000-8000-000000000001';
  const profile = await repo.getOrCreateProfile(userId, 'tester@arc.local');
  return { repo, userId, profile };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function buildJee28DaySpec(overrides?: Partial<PlannerSpec>): PlannerSpec {
  return {
    title: 'JEE Main 28-Day Preparation Plan',
    summary: 'Full month prep 24 Dec 2026 to 20 Jan 2027 (Asia/Kolkata)',
    exam: {
      name: 'JEE Main 2027 Session 1',
      preset_type: 'jee',
      exam_date: '2027-01-22',
      target_score: 240,
      max_score: 300,
      notes: 'Target 99.5+ percentile',
    },
    date_range: {
      start_date: '2026-12-24',
      end_date: '2027-01-20',
    },
    timezone: 'Asia/Kolkata',
    daily_study_goal_minutes: 690,
    constraints: {
      no_new_chapters_from: '2027-01-01',
      max_daily_minutes: 720,
      buffer_minutes_between_blocks: 15,
      avoid_dates: [],
      notes: ['Never remove completed records', 'No new chapters from 1 Jan 2027'],
    },
    briefings: {
      morning_time: '06:15',
      nightly_time: '21:15',
    },
    subjects: [
      { name: 'Physics', code: 'PHY', color: '#2563EB', target_hours: 120 },
      { name: 'Chemistry', code: 'CHE', color: '#10B981', target_hours: 110 },
      { name: 'Mathematics', code: 'MAT', color: '#FF6D1F', target_hours: 120 },
    ],
    chapters: [
      { subject: 'Physics', name: 'Electrostatics', status: 'in_progress', confidence: 3, notes: '' },
      { subject: 'Chemistry', name: 'Thermodynamics', status: 'not_started', confidence: 2, notes: '' },
      { subject: 'Mathematics', name: 'Metallurgy', status: 'skipped', confidence: null, notes: 'Removed from syllabus' },
    ],
    templates: [
      {
        id: 'standard-day',
        label: 'Standard JEE Day (11.5h)',
        applies_to: 'default',
        blocks: [
          {
            start_time: '06:30',
            end_time: '09:30',
            title: 'Physics Deep Study',
            kind: 'study',
            subject: 'Physics',
            priority: 'high',
            notes: '',
          },
          {
            start_time: '10:00',
            end_time: '12:30',
            title: 'Chemistry Study',
            kind: 'study',
            subject: 'Chemistry',
            priority: 'high',
            notes: '',
          },
          {
            start_time: '14:00',
            end_time: '17:00',
            title: 'Mathematics Practice',
            kind: 'practice',
            subject: 'Mathematics',
            priority: 'high',
            notes: '',
          },
          {
            start_time: '17:30',
            end_time: '19:30',
            title: 'Daily Revision Block',
            kind: 'revision',
            subject: null,
            priority: 'high',
            notes: '',
          },
          {
            start_time: '20:00',
            end_time: '21:00',
            title: 'Error Log & Recap',
            kind: 'buffer',
            subject: null,
            priority: 'medium',
            notes: '',
          },
        ],
      },
    ],
    date_overrides: [],
    assignments: [
      { date: '2026-12-24', subject: 'Physics', chapter: 'Electrostatics', kind: 'new_chapter', slot_hint: null, notes: '' },
      { date: '2026-12-25', subject: 'Chemistry', chapter: 'Thermodynamics', kind: 'new_chapter', slot_hint: null, notes: '' },
      // Should be excluded because Metallurgy is marked 'skipped'
      { date: '2026-12-26', subject: 'Mathematics', chapter: 'Metallurgy', kind: 'new_chapter', slot_hint: null, notes: '' },
      // Should be blocked because no_new_chapters_from is 2027-01-01
      { date: '2027-01-02', subject: 'Physics', chapter: 'Optics', kind: 'new_chapter', slot_hint: null, notes: '' },
    ],
    mocks: [
      {
        date: '2026-12-28',
        name: 'Full Syllabus Mock #1',
        start_time: '09:00',
        end_time: '12:00',
        analysis_start_time: '14:00',
        analysis_end_time: '15:30',
        max_marks: 300,
        duration_minutes: 180,
        syllabus: 'Full JEE Main',
      },
      {
        date: '2027-01-10',
        name: 'Full Syllabus Mock #2',
        start_time: '09:00',
        end_time: '12:00',
        analysis_start_time: '14:00',
        analysis_end_time: '15:30',
        max_marks: 300,
        duration_minutes: 180,
        syllabus: 'Full JEE Main',
      },
    ],
    revision_rule: {
      intervals_days: [1, 3, 7],
      include_new_chapters: true,
      include_mocks: false,
      include_mistakes_on_log_only: true,
      title_prefix: 'Revise',
    },
    open_questions: [],
    unsupported_items: [],
    ...overrides,
  };
}

describe('Planner Mode routing & intent guards', () => {
  it('routes a long 8,000+ char JEE instruction containing "remove" and "task" to planner, not deletion', () => {
    const padding = 'Physics Electrostatics PYQs, Chemistry Thermodynamics NCERT, Maths Calculus drill.\n'.repeat(100);
    const longInstruction = `JEE Main 2027 Preparation Timetable (24 Dec 2026 to 20 Jan 2027, Asia/Kolkata)
Daily study goal: 690 minutes (11.5 hours).
Constraints:
- Never remove completed records from my task list.
- Do not delete any existing tasks.
- No new chapters from 1 Jan 2027.
- Revision cycle: 1/3/7 days.
- Morning briefing 06:15 IST, Nightly review 21:15 IST.
- Mock test dates: 28 Dec 2026, 10 Jan 2027.
Daily slots: 06:30-09:30 Physics, 10:00-12:30 Chemistry, 14:00-17:00 Maths, 17:30-19:30 Revision.
${padding}`;

    expect(longInstruction.length).toBeGreaterThan(8000);
    expect(longInstruction.length).toBeLessThan(CHAT_MESSAGE_MAX_CHARS);
    expect(isLongPlanningInstruction(longInstruction)).toBe(true);
    expect(isTaskDeletionIntent(longInstruction)).toBe(false);
  });

  it('never treats negated deletion clauses as deletion requests', () => {
    expect(isTaskDeletionIntent('Never remove completed records or tasks')).toBe(false);
    expect(isTaskDeletionIntent("Don't delete any task from December")).toBe(false);
    expect(isTaskDeletionIntent('Please do not clear my study tasks')).toBe(false);
  });

  it('keeps short commands (add task, delete task, open app) working as before', () => {
    expect(isLongPlanningInstruction('Add task finish electrostatics notes tomorrow')).toBe(false);
    expect(isLongPlanningInstruction('Delete my Groq Integration Test task')).toBe(false);
    expect(isLongPlanningInstruction('Open Chrome')).toBe(false);

    expect(isTaskDeletionIntent('Delete my Groq Integration Test task')).toBe(true);
    expect(isTaskDeletionIntent('Remove all completed tasks')).toBe(true);
    expect(isTaskDeletionIntent('Clear done tasks')).toBe(true);

    expect(planCommand('Open Chrome')).toEqual({ kind: 'launch', app: 'Chrome' });
    expect(isPlannerDraftReply('Open Chrome', true)).toBe(false);
    expect(isPlannerDraftReply('Delete my old task', true)).toBe(false);
    expect(isPlannerDraftReply('Mark Electrostatics as completed and skip Metallurgy', true)).toBe(true);
  });
});

describe('Deterministic 28-day expander', () => {
  it('expands 2026-12-24 to 2027-01-20 into all 28 IST days with zero overlapping blocks', () => {
    const spec = buildJee28DaySpec();
    const expanded = expandPlannerSpec(spec);

    expect(expanded.total_days).toBe(28);
    expect(expanded.days.length).toBe(28);
    expect(expanded.days[0].date).toBe('2026-12-24');
    expect(expanded.days[27].date).toBe('2027-01-20');
    expect(expanded.validation_errors).toEqual([]);

    // Verify zero overlapping time blocks on every single day
    for (const day of expanded.days) {
      for (let i = 0; i < day.tasks.length; i++) {
        const a = day.tasks[i];
        expect(hhmmToMinutes(a.end_time!)).toBeGreaterThan(hhmmToMinutes(a.start_time!));
        for (let j = i + 1; j < day.tasks.length; j++) {
          const b = day.tasks[j];
          expect(timeRangesOverlap(a.start_time, a.end_time, b.start_time, b.end_time)).toBe(false);
        }
      }
    }

    // Well over 100 tasks across 28 days
    expect(expanded.stats.total_tasks).toBeGreaterThan(100);
    // Planned mocks stored as tasks (2 mocks)
    expect(expanded.stats.planned_mocks).toBe(2);
    expect(expanded.tasks.filter((t) => t.is_planned_mock).map((t) => t.due_date)).toEqual([
      '2026-12-28',
      '2027-01-10',
    ]);

    // 1/3/7 day revisions created for Electrostatics (2026-12-24) and Thermodynamics (2026-12-25)
    expect(expanded.revisions.map((r) => r.due_date).sort()).toEqual([
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-31',
      '2027-01-01',
    ]);

    // Skipped chapter Metallurgy excluded from tasks & revisions
    expect(expanded.tasks.some((t) => t.chapter_name === 'Metallurgy')).toBe(false);
    expect(expanded.revisions.some((r) => r.chapter_name === 'Metallurgy')).toBe(false);

    // No new chapters allowed from 2027-01-01 (Optics blocked)
    expect(expanded.tasks.some((t) => t.chapter_name === 'Optics')).toBe(false);
    expect(expanded.warnings.some((w) => w.includes('Optics'))).toBe(true);

    // Mistake revisions deferred until mistakes are logged
    expect(expanded.unsupported_items.some((u) => u.toLowerCase().includes('mistake'))).toBe(true);
  });

  it('catches overlapping blocks in validation_errors', () => {
    const spec = buildJee28DaySpec({
      templates: [
        {
          id: 'bad',
          label: 'Overlapping',
          applies_to: 'default',
          blocks: [
            { start_time: '09:00', end_time: '11:00', title: 'Block A', kind: 'study', subject: 'Physics', priority: 'high', notes: '' },
            { start_time: '10:30', end_time: '12:00', title: 'Block B', kind: 'study', subject: 'Chemistry', priority: 'high', notes: '' },
          ],
        },
      ],
    });
    const expanded = expandPlannerSpec(spec);
    expect(expanded.validation_errors.length).toBeGreaterThan(0);
  });

  it('excludes skipped chapters from syllabus completion denominator', () => {
    const subj = [{ id: 's1', user_id: 'u', exam_id: null, name: 'Physics', code: 'PHY', color: '#000', target_hours: 10, sort_order: 0, created_at: '' }];
    const chapters = [
      { id: 'c1', user_id: 'u', subject_id: 's1', name: 'Ch1', status: 'completed' as const, confidence: 4, last_studied_at: null, notes: '', sort_order: 0, created_at: '', updated_at: '' },
      { id: 'c2', user_id: 'u', subject_id: 's1', name: 'Ch2', status: 'skipped' as const, confidence: 1, last_studied_at: null, notes: '', sort_order: 1, created_at: '', updated_at: '' },
    ];
    const progress = calculateSyllabusProgress(subj, chapters, []);
    expect(progress.totalCount).toBe(1);
    expect(progress.overallPercent).toBe(100);
  });
});

describe('Idempotent saving, partial failure retry, undo & replan', () => {
  it('reuses existing subjects/chapters, saves drafts across reload, creates zero duplicates on double approval, never invents mock scores, and warns on 06:15 quiet hours', async () => {
    const { repo, userId, profile } = await makeTempRepo();

    // Seed existing subject & chapter
    const existingPhysics = await repo.insert('subjects', userId, {
      exam_id: null,
      name: 'Physics',
      code: 'PHY',
      color: '#2563EB',
      target_hours: 100,
      sort_order: 0,
    });
    await repo.insert('chapters', userId, {
      subject_id: existingPhysics.id,
      name: 'Electrostatics',
      status: 'not_started',
      confidence: 2,
      last_studied_at: null,
      notes: '',
      sort_order: 0,
    });

    const spec = buildJee28DaySpec();
    const draft = await compileAndSavePlannerDraft({
      repo,
      userId,
      profile,
      conversationId: 'conv-1',
      message: 'Schedule my JEE month',
      compileImpl: async () => ({ spec, model: 'test-model', attempts: 1 }),
    });

    // Draft survives reload
    const reloaded = await getActivePlannerDraft(repo, userId, 'conv-1');
    expect(reloaded?.plan_id).toBe(draft.plan_id);
    expect(
      reloaded?.expanded.unsupported_items.some((u) => u.includes('06:15') && u.includes('quiet hours'))
    ).toBe(true);

    // Nothing written to tasks/revisions/mock_tests before approval
    expect((await repo.list('tasks', userId)).length).toBe(0);
    expect((await repo.list('mock_tests', userId)).length).toBe(0);

    // First approval
    const first = await approveAndSavePlan({
      repo,
      userId,
      profile,
      planId: draft.plan_id,
    });
    expect(first.status).toBe('saved');
    expect(first.counts.tasks_created).toBe(draft.expanded.stats.total_tasks);
    expect(first.counts.revisions_created).toBe(draft.expanded.stats.total_revisions);
    expect(first.counts.tasks_failed).toBe(0);
    expect(first.verified_readback.tasks_present).toBe(draft.expanded.stats.total_tasks);

    // Daily goal updated to 690
    const updatedProfile = await repo.getOrCreateProfile(userId, 'tester@arc.local');
    expect(updatedProfile.daily_study_goal_minutes).toBe(690);

    // Physics reused (not duplicated)
    const subjects = await repo.list('subjects', userId);
    expect(subjects.filter((s) => s.name === 'Physics').length).toBe(1);

    // Never invented mock_tests rows
    expect((await repo.list('mock_tests', userId)).length).toBe(0);

    // Second approval creates ZERO duplicates
    const second = await approveAndSavePlan({
      repo,
      userId,
      profile: updatedProfile,
      planId: draft.plan_id,
    });
    expect(second.counts.tasks_created).toBe(0);
    expect(second.counts.tasks_skipped).toBe(draft.expanded.stats.total_tasks);
    expect(second.counts.revisions_created).toBe(0);
    expect(second.counts.revisions_skipped).toBe(draft.expanded.stats.total_revisions);
    expect((await repo.list('tasks', userId)).length).toBe(draft.expanded.stats.total_tasks);

    // Mark one task done before undo -> must be preserved!
    const allTasks = await repo.list('tasks', userId);
    await repo.update('tasks', userId, allTasks[0].id, {
      status: 'done',
      completed_at: new Date().toISOString(),
    });

    const undoRes = await undoSavedPlan(repo, userId, draft.plan_id);
    expect(undoRes.preserved_modified).toBe(1);
    expect(undoRes.removed_tasks).toBe(draft.expanded.stats.total_tasks - 1);
    expect(undoRes.restored_goal).toBe(true);
    expect((await repo.list('tasks', userId)).length).toBe(1);
  });

  it('reports partial save failure honestly and succeeds cleanly on retry without duplicates', async () => {
    const { repo, userId, profile } = await makeTempRepo();
    const spec = buildJee28DaySpec({
      date_range: { start_date: '2026-12-24', end_date: '2026-12-25' },
      mocks: [],
    });

    const draft = await compileAndSavePlannerDraft({
      repo,
      userId,
      profile,
      conversationId: 'conv-fail',
      message: 'Short 2-day plan',
      compileImpl: async () => ({ spec, model: 'test-model', attempts: 1 }),
    });

    const origInsertMany = repo.insertMany.bind(repo);
    const origInsert = repo.insert.bind(repo);
    let failOnce = true;

    repo.insertMany = async (table, uid, records) => {
      if (table === 'tasks' && failOnce && records.length > 1) {
        throw new Error('Transient batch error');
      }
      return origInsertMany(table, uid, records);
    };
    repo.insert = async (table, uid, record) => {
      if (table === 'tasks' && failOnce && (record as { plan_item_key?: string }).plan_item_key === draft.expanded.tasks[2].key) {
        failOnce = false;
        throw new Error('Transient single-row write failure');
      }
      return origInsert(table, uid, record);
    };

    const partial = await approveAndSavePlan({
      repo,
      userId,
      profile,
      planId: draft.plan_id,
    });
    expect(partial.status).toBe('partial');
    expect(partial.counts.tasks_failed).toBe(1);
    expect(partial.failed_items.length).toBe(1);
    expect(partial.verified_readback.tasks_present).toBe(draft.expanded.stats.total_tasks - 1);

    // Retry — should only insert the 1 failed task and skip the rest
    repo.insertMany = origInsertMany;
    repo.insert = origInsert;

    const retried = await approveAndSavePlan({
      repo,
      userId,
      profile,
      planId: draft.plan_id,
    });
    expect(retried.status).toBe('saved');
    expect(retried.counts.tasks_created).toBe(1);
    expect(retried.counts.tasks_skipped).toBe(draft.expanded.stats.total_tasks - 1);
    expect(retried.counts.tasks_failed).toBe(0);
    expect(retried.verified_readback.tasks_present).toBe(draft.expanded.stats.total_tasks);
  });

  it('replans unfinished tasks without double-booking and enforces no_new_chapters_from', async () => {
    const { repo, userId, profile } = await makeTempRepo();
    const spec = buildJee28DaySpec({
      date_range: { start_date: '2026-12-30', end_date: '2027-01-02' },
      mocks: [],
      assignments: [
        { date: '2026-12-30', subject: 'Physics', chapter: 'Electrostatics', kind: 'new_chapter', slot_hint: null, notes: '' },
      ],
    });

    const draft = await compileAndSavePlannerDraft({
      repo,
      userId,
      profile,
      conversationId: 'conv-replan',
      message: 'Replan test',
      compileImpl: async () => ({ spec, model: 'test-model', attempts: 1 }),
    });
    await approveAndSavePlan({ repo, userId, profile, planId: draft.plan_id });

    // Pretend today is 2027-01-01 -> Electrostatics (new chapter) from 2026-12-30 must be blocked
    const result = await replanUnfinishedPlanTasks({
      repo,
      userId,
      profile,
      planId: draft.plan_id,
      fromDate: '2027-01-01',
    });

    expect(
      result.blocked_by_constraint.some((b) => b.title.includes('Electrostatics'))
    ).toBe(true);
    expect(result.moved.length).toBeGreaterThan(0);

    // Every moved task must not overlap any existing task on its destination date
    const tasksAfter = await repo.list('tasks', userId);
    for (const m of result.moved) {
      const sameDay = tasksAfter.filter((t) => t.due_date === m.to_date && t.id !== m.id);
      for (const other of sameDay) {
        expect(timeRangesOverlap(m.start_time, m.end_time, other.start_time || null, other.end_time || null)).toBe(false);
      }
    }
  });
});

describe('Planner LLM compiler retry handling', () => {
  it('retries on 429 and truncated output and never returns a half-parsed plan', async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = 'test-key-' + crypto.randomBytes(6).toString('hex');
    try {
      const validSpec = buildJee28DaySpec();
      const responses = [
        new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } }),
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'length', message: { content: '{"title": "cut off' } }],
          }),
          { status: 200 }
        ),
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(validSpec) } }],
            model: 'openai/gpt-oss-120b',
          }),
          { status: 200 }
        ),
      ];
      let call = 0;
      const result = await compilePlannerSpecWithRetry({
        instruction: 'Plan my JEE month',
        context: {
          todayDate: '2026-12-23',
          timezone: 'Asia/Kolkata',
          dailyStudyGoalMinutes: 360,
          exams: [],
          subjects: [],
          chapters: [],
        },
        sleepMs: async () => undefined,
        fetchImpl: async () => responses[call++],
      });
      expect(result.attempts).toBe(3);
      expect(result.spec.title).toBe(validSpec.title);

      // Always invalid JSON -> throws clean PlannerLlmError (no partial plan)
      await expect(
        compilePlannerSpecWithRetry({
          instruction: 'Plan my JEE month',
          context: {
            todayDate: '2026-12-23',
            timezone: 'Asia/Kolkata',
            dailyStudyGoalMinutes: 360,
            exams: [],
            subjects: [],
            chapters: [],
          },
          maxAttempts: 2,
          sleepMs: async () => undefined,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                choices: [{ finish_reason: 'stop', message: { content: 'not json at all' } }],
              }),
              { status: 200 }
            ),
        })
      ).rejects.toThrow(PlannerLlmError);
    } finally {
      if (prevKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevKey;
    }
  });

  it('caps Groq max_completion_tokens inside 8000 TPM and rotates to fallback models on HTTP 429', async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = 'test-key-' + crypto.randomBytes(6).toString('hex');
    try {
      expect(computePlannerMaxTokens({ isGroq: true, promptTokensEstimate: 2000 })).toBe(4096);
      expect(computePlannerMaxTokens({ isGroq: true, promptTokensEstimate: 5000 })).toBe(2400);
      expect(computePlannerMaxTokens({ isGroq: true, promptTokensEstimate: 7000 })).toBe(1536);
      expect(parseRetryAfterSeconds(null, 'Please try again in 4.2s.', 2)).toBe(5);
      expect(parseRetryAfterSeconds(null, 'Please try again in 650ms.', 2)).toBe(1);

      const seenModels: string[] = [];
      const seenMaxTokens: number[] = [];
      const validSpec = buildJee28DaySpec();
      const result = await compilePlannerSpecWithRetry({
        instruction: 'Plan my JEE revision week',
        context: {
          todayDate: '2026-12-30',
          timezone: 'Asia/Kolkata',
          dailyStudyGoalMinutes: 360,
          exams: [],
          subjects: [],
          chapters: [],
        },
        sleepMs: async () => undefined,
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body || '{}')) as {
            model: string;
            max_completion_tokens?: number;
          };
          seenModels.push(body.model);
          if (body.max_completion_tokens) seenMaxTokens.push(body.max_completion_tokens);
          if (seenModels.length === 1) {
            return new Response(
              JSON.stringify({ error: { message: 'Rate limit reached. Please try again in 15.2s.' } }),
              { status: 429 }
            );
          }
          return new Response(
            JSON.stringify({
              choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(validSpec) } }],
              model: body.model,
            }),
            { status: 200 }
          );
        },
      });

      expect(result.attempts).toBe(2);
      expect(seenModels[0]).not.toBe(seenModels[1]);
      expect(seenMaxTokens.every((n) => n <= 4096)).toBe(true);
      expect(result.model).toBe(seenModels[1]);
    } finally {
      if (prevKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevKey;
    }
  });
});
