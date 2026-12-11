import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  executeConfirmedAiAction,
  parseProposedActionFromText,
  undoExecutedAction,
} from '@/lib/ai/actions';
import {
  interpretNaturalCommand,
  recommendDailyPriorities,
} from '@/lib/ai/command-engine';
import { extractTemporalInfo } from '@/lib/ai/date-parser';
import { isValidCalendarDate } from '@/lib/ai/schemas';
import { LocalRepository } from '@/lib/db/local-repository';
import { getTodayDateStr, getWeekBounds } from '@/lib/domain/calculations';
import type { Profile } from '@/lib/types';

async function setupTestRepo() {
  const tmpFile = path.join(
    os.tmpdir(),
    `arc-phase2-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );
  const repo = new LocalRepository(tmpFile);
  const userId = 'phase2-test-user';
  const profile: Profile = await repo.getOrCreateProfile(userId, 'test@arc.local');
  return { tmpFile, repo, userId, profile };
}

describe('ARC Phase 2 Intelligence & Automatic Task Engine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('rejects impossible calendar dates cleanly and parses relative deadlines accurately', () => {
    expect(isValidCalendarDate('2026-02-28')).toBe(true);
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);

    const badIso = extractTemporalInfo('Submit report on 2026-02-30', '2026-12-11', 'Asia/Kolkata');
    expect(badIso.invalidDateToken).toBe('2026-02-30');
    expect(badIso.dueDate).toBeNull();

    const badMonth = extractTemporalInfo('Revise notes Feb 30', '2026-12-11', 'Asia/Kolkata');
    expect(badMonth.invalidDateToken).toBe('feb 30');

    const tmrw = extractTemporalInfo('I have a meeting tomorrow at 4 PM', '2026-12-11', 'Asia/Kolkata');
    expect(tmrw.dueDate).toBe('2026-12-12');
    expect(tmrw.time24).toBe('16:00');
    expect(tmrw.timeLabel).toBe('4:00 PM');
    expect(tmrw.reminderAt).toBeTruthy();
  });

  it('handles "I need to finish three physics chapters this week." -> Study, subtasks, attribution & Undo', async () => {
    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const physics = await repo.insert('subjects', userId, {
        exam_id: null,
        name: 'Physics',
        code: 'PHY',
        color: '#2563EB',
        target_hours: 100,
        sort_order: 0,
      });

      const interp = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'I need to finish three physics chapters this week.',
        useAiEnhancement: false,
      });

      expect(interp.outcome).toBe('auto_create');
      expect(interp.domain).toBe('Study');
      expect(interp.matchedEntities.subjectId).toBe(physics.id);
      expect(interp.proposedAction?.type).toBe('create_task');
      if (interp.proposedAction?.type === 'create_task') {
        const expectedWeekEnd = getWeekBounds(getTodayDateStr(profile.timezone)).end;
        expect(interp.proposedAction.payload.due_date).toBe(expectedWeekEnd);
        expect(interp.proposedAction.payload.subtasks).toHaveLength(3);
      }

      const exec = await executeConfirmedAiAction(repo, userId, interp.proposedAction!, {
        sourceKind: 'command',
        sourceExcerpt: 'I need to finish three physics chapters this week.',
        domain: interp.domain,
      });

      expect(exec.createdIds).toHaveLength(1);
      expect(exec.undoId).toBeTruthy();

      const tasksAfter = await repo.list('tasks', userId);
      expect(tasksAfter).toHaveLength(1);
      expect(tasksAfter[0].subject_id).toBe(physics.id);
      expect(tasksAfter[0].description).toContain('[ARC Source · Study · command');

      const subtasks = await repo.list('task_subtasks', userId);
      expect(subtasks).toHaveLength(3);

      // Verify Undo cleanly removes created task and subtasks
      const undo = await undoExecutedAction(repo, userId, exec.undoId!);
      expect(undo.undoneCount).toBe(1);
      expect(await repo.list('tasks', userId)).toHaveLength(0);
      expect(await repo.list('task_subtasks', userId)).toHaveLength(0);
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('handles "Contact the LeadSense prospect on Monday." and blocks fuzzy duplicates', async () => {
    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const leadsense = await repo.insert('projects', userId, {
        name: 'LeadSense',
        description: 'B2B lead intelligence',
        category: 'Venture',
        status: 'active',
        deadline: null,
        color: '#FF6D1F',
        risks_blockers: '',
        decisions_log: '',
      });

      const first = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Contact the LeadSense prospect on Monday.',
        useAiEnhancement: false,
      });
      expect(first.outcome).toBe('auto_create');
      expect(first.domain).toBe('Business');
      expect(first.matchedEntities.projectId).toBe(leadsense.id);

      await executeConfirmedAiAction(repo, userId, first.proposedAction!, {
        sourceKind: 'command',
        sourceExcerpt: 'Contact the LeadSense prospect on Monday.',
        domain: 'Business',
      });

      // Fuzzy duplicate phrasing on same resolved Monday
      const second = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Contact LeadSense prospect on Monday',
        useAiEnhancement: false,
      });
      expect(second.outcome).toBe('duplicate');
      expect(second.duplicateTask?.title).toContain('LeadSense');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('triggers clarification for "Prepare for my upcoming Allen test." when unscheduled, and needs approval when exam exists', async () => {
    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const missingExam = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Prepare for my upcoming Allen test.',
        useAiEnhancement: false,
      });
      expect(missingExam.outcome).toBe('clarify');
      expect(missingExam.domain).toBe('Study');
      expect(missingExam.clarificationQuestion).toContain('Allen');

      // Now save an active Allen exam with concrete date
      await repo.insert('exams', userId, {
        name: 'Allen Major Test',
        preset_type: 'custom',
        exam_date: '2026-12-20',
        target_score: 240,
        max_score: 300,
        notes: '',
        is_active: true,
      });

      const savedExam = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Prepare for my upcoming Allen test.',
        useAiEnhancement: false,
      });
      expect(savedExam.outcome).toBe('needs_approval');
      expect(savedExam.matchedEntities.examDate).toBe('2026-12-20');
      expect(savedExam.proposedAction?.type).toBe('create_task');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('handles "I have a meeting tomorrow at 4 PM." with valid reminder_at and clarifies "Remind me to review my expenses."', async () => {
    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const meeting = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'I have a meeting tomorrow at 4 PM.',
        useAiEnhancement: false,
      });
      expect(meeting.outcome).toBe('auto_create');
      expect(meeting.domain).toBe('Personal');
      if (meeting.proposedAction?.type === 'create_task') {
        expect(meeting.proposedAction.payload.title).toContain('4:00 PM');
        expect(meeting.proposedAction.payload.reminder_at).toBeTruthy();
      }

      const expenses = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Remind me to review my expenses.',
        useAiEnhancement: false,
      });
      expect(expenses.outcome).toBe('clarify');
      expect(expenses.domain).toBe('Finance');
      expect(expenses.clarificationOptions.length).toBeGreaterThanOrEqual(3);

      // Answering clarification option resolves cleanly
      const clarified = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: expenses.clarificationOptions[0].resolvedCommand,
        useAiEnhancement: false,
      });
      expect(clarified.outcome).toBe('auto_create');
      expect(clarified.domain).toBe('Finance');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('validates AI action JSON strictly, blocks arbitrary operations, and degrades safely when Groq fails', async () => {
    const arbitrary = parseProposedActionFromText(
      'Done\n```arc-action\n{"type":"drop_database","summary":"Oops","payload":{"table":"tasks"}}\n```'
    );
    expect(arbitrary.pendingAction).toBeNull();
    expect(arbitrary.validationError).toBeTruthy();

    const badDateAction = parseProposedActionFromText(
      'Done\n```arc-action\n{"type":"create_task","summary":"Bad date","payload":{"title":"Test","due_date":"2026-02-30"}}\n```'
    );
    expect(badDateAction.pendingAction).toBeNull();
    expect(badDateAction.validationError).toContain('Invalid calendar date');

    const malformedJson = parseProposedActionFromText(
      'Done\n```arc-action\n{not valid json\n```'
    );
    expect(malformedJson.pendingAction).toBeNull();
    expect(malformedJson.validationError).toContain('malformed');

    // Simulate configured Groq failing with HTTP 500
    vi.stubEnv('GROQ_API_KEY', 'test-key-never-real');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Internal Error', { status: 500 })
    );

    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const res = await interpretNaturalCommand({
        repo,
        userId,
        profile,
        rawCommand: 'Contact the LeadSense prospect on Monday.',
        useAiEnhancement: true,
      });
      expect(res.engineUsed).toBe('deterministic-fallback');
      expect(res.outcome).toBe('auto_create');
      expect(res.aiWarning).toContain('AI enhancement skipped');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('ranks daily priorities from saved records, updates Top 3 on approval, and supports Undo', async () => {
    const { tmpFile, repo, userId, profile } = await setupTestRepo();
    try {
      const todayStr = getTodayDateStr(profile.timezone);
      const tLow = await repo.insert('tasks', userId, {
        title: 'Organize bookmarks',
        description: '',
        status: 'todo',
        priority: 'low',
        due_date: null,
        start_date: null,
        is_top_three: true,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 15,
        actual_minutes: null,
        completed_at: null,
      });

      const tUrgent = await repo.insert('tasks', userId, {
        title: 'Fix payment webhook bug',
        description: '',
        status: 'todo',
        priority: 'urgent',
        due_date: todayStr,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 45,
        actual_minutes: null,
        completed_at: null,
      });

      const recs = await recommendDailyPriorities(repo, userId, profile);
      expect(recs[0].taskId).toBe(tUrgent.id);

      const exec = await executeConfirmedAiAction(repo, userId, {
        type: 'set_daily_priorities',
        summary: 'Pin top priorities',
        payload: { task_ids: [tUrgent.id] },
      });

      const afterUrgent = await repo.getById('tasks', userId, tUrgent.id);
      const afterLow = await repo.getById('tasks', userId, tLow.id);
      expect(afterUrgent?.is_top_three).toBe(true);
      expect(afterLow?.is_top_three).toBe(false);

      // Undo restores original Top 3 state
      await undoExecutedAction(repo, userId, exec.undoId!);
      expect((await repo.getById('tasks', userId, tUrgent.id))?.is_top_three).toBe(false);
      expect((await repo.getById('tasks', userId, tLow.id))?.is_top_three).toBe(true);
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });
});
