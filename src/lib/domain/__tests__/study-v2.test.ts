import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  computeTimerTick,
  createIdleTimerState,
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  FOCUS_PRESET_MINUTES,
  pauseTimerState,
  reconcileTimerFromServer,
  resumeTimerState,
  startTimerStateFromServer,
  validateFocusDurationInput,
} from '@/lib/domain/focus-timer';
import {
  startStudySessionOnRepo,
  updateStudySessionOnRepo,
} from '@/lib/domain/focus-timer-service';
import {
  encodeStudyTaskDescription,
  getVisibleStudyTaskNotes,
  isStudyTask,
  partitionStudyTasks,
  STUDY_TASK_MARKER,
} from '@/lib/domain/study-tasks';
import {
  applyOptimisticTaskPatch,
  restoreTaskSnapshot,
  TaskMutationTracker,
} from '@/lib/domain/task-optimistic';
import type { Task } from '@/lib/types';

async function createTempRepo() {
  const tmpFile = path.join(
    os.tmpdir(),
    `arc-study-v2-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );
  const repo = new LocalRepository(tmpFile);
  const userId = 'study-v2-user';
  await repo.getOrCreateProfile(userId, 'study@arc.local');
  return { tmpFile, repo, userId };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    user_id: overrides.user_id || 'u-1',
    title: overrides.title || 'Sample Task',
    description: overrides.description ?? '',
    status: overrides.status || 'todo',
    priority: overrides.priority || 'medium',
    due_date: overrides.due_date ?? null,
    start_date: null,
    is_top_three: false,
    project_id: overrides.project_id ?? null,
    goal_id: null,
    subject_id: overrides.subject_id ?? null,
    chapter_id: overrides.chapter_id ?? null,
    topic_id: overrides.topic_id ?? null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: null,
    actual_minutes: null,
    completed_at: overrides.completed_at ?? null,
    created_at: overrides.created_at || '2026-12-11T09:00:00.000Z',
    updated_at: overrides.updated_at || '2026-12-11T09:00:00.000Z',
  };
}

describe('ARC Study v2 — Background-Aware Focus Timer & Reconciliation', () => {
  it('validates 1–180 minute custom durations and presets accurately', () => {
    expect(FOCUS_PRESET_MINUTES).toEqual([15, 25, 30, 45, 50, 60, 90]);
    expect(validateFocusDurationInput(FOCUS_MIN_MINUTES)).toEqual({ ok: true, minutes: 1 });
    expect(validateFocusDurationInput(FOCUS_MAX_MINUTES)).toEqual({ ok: true, minutes: 180 });
    expect(validateFocusDurationInput('12')).toEqual({ ok: true, minutes: 12 });
    expect(validateFocusDurationInput('0').ok).toBe(false);
    expect(validateFocusDurationInput('181').ok).toBe(false);
    expect(validateFocusDurationInput('12.5').ok).toBe(false);
    expect(validateFocusDurationInput('').ok).toBe(false);
  });

  it('tracks countdown from absolute endAt timestamp accurately across background jumps, pause & resume', () => {
    const startMs = Date.UTC(2026, 11, 11, 10, 0, 0);
    const serverSession = {
      id: 'sess-1',
      user_id: 'u-1',
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      task_id: null,
      mode: 'focus' as const,
      planned_minutes: 60,
      actual_minutes: 0,
      status: 'active' as const,
      started_at: new Date(startMs).toISOString(),
      ended_at: null,
      notes: '',
      created_at: new Date(startMs).toISOString(),
    };

    const running = startTimerStateFromServer(serverSession, startMs);
    expect(running.endAtMs).toBe(startMs + 60 * 60_000);

    // Tab switched away for 14m 30s without any setInterval firing
    const afterBg = computeTimerTick(running, startMs + (14 * 60 + 30) * 1000);
    expect(afterBg.remainingSeconds).toBe(45 * 60 + 30);
    expect(afterBg.elapsedSeconds).toBe(14 * 60 + 30);
    expect(afterBg.expired).toBe(false);

    // Pause freezes remaining time accurately
    const paused = pauseTimerState(running, startMs + 15 * 60_000);
    expect(paused.status).toBe('paused');
    const whilePaused = computeTimerTick(paused, startMs + 50 * 60_000);
    expect(whilePaused.remainingSeconds).toBe(45 * 60);

    // Resume projects fresh endAt = resumeNow + remaining
    const resumeMs = startMs + 50 * 60_000;
    const resumed = resumeTimerState(paused, resumeMs);
    expect(resumed.status).toBe('running');
    expect(resumed.endAtMs).toBe(resumeMs + 45 * 60_000);
    const expiredTick = computeTimerTick(resumed, resumeMs + 45 * 60_000 + 100);
    expect(expiredTick.remainingSeconds).toBe(0);
    expect(expiredTick.expired).toBe(true);
  });

  it('reconciles server-authoritative sessions across reloads, expirations, remote abandons & device conflicts', () => {
    const t0 = Date.UTC(2026, 11, 11, 10, 0, 0);

    // 1. Page reload with empty localStorage restores server active session
    const activeOutcome = reconcileTimerFromServer({
      serverSessions: [
        {
          id: 'srv-1',
          user_id: 'u-1',
          subject_id: null,
          chapter_id: null,
          topic_id: null,
          task_id: null,
          mode: 'pomodoro',
          planned_minutes: 15,
          actual_minutes: 0,
          status: 'active',
          started_at: new Date(t0).toISOString(),
          ended_at: null,
          notes: '',
          created_at: new Date(t0).toISOString(),
        },
      ],
      localCache: null,
      preferredMinutes: 25,
      preferredMode: 'focus',
      nowMs: t0 + 16 * 60_000, // expired while closed
    });
    expect(activeOutcome.state.sessionId).toBe('srv-1');
    expect(activeOutcome.state.plannedMinutes).toBe(15);
    expect(activeOutcome.autoCompleteSession).toBe(true);

    // 2. Remote abandonment overrides stale local running cache back to idle
    const staleLocal = {
      ...createIdleTimerState(45, 'focus'),
      status: 'running' as const,
      sessionId: 'srv-abandoned',
      endAtMs: t0 + 45 * 60_000,
    };
    const abandonedOutcome = reconcileTimerFromServer({
      serverSessions: [
        {
          id: 'srv-abandoned',
          user_id: 'u-1',
          subject_id: null,
          chapter_id: null,
          topic_id: null,
          task_id: null,
          mode: 'focus',
          planned_minutes: 45,
          actual_minutes: 10,
          status: 'abandoned',
          started_at: new Date(t0).toISOString(),
          ended_at: new Date(t0 + 10 * 60_000).toISOString(),
          notes: '',
          created_at: new Date(t0).toISOString(),
        },
      ],
      localCache: staleLocal,
      preferredMinutes: 45,
      preferredMode: 'focus',
      nowMs: t0 + 12 * 60_000,
    });
    expect(abandonedOutcome.state.status).toBe('idle');
    expect(abandonedOutcome.state.sessionId).toBeNull();
    expect(abandonedOutcome.notice).toContain('abandoned');

    // 3. Conflicting local session yields to newer active server session
    const conflictOutcome = reconcileTimerFromServer({
      serverSessions: [
        {
          id: 'srv-new',
          user_id: 'u-1',
          subject_id: null,
          chapter_id: null,
          topic_id: null,
          task_id: null,
          mode: 'focus',
          planned_minutes: 90,
          actual_minutes: 0,
          status: 'active',
          started_at: new Date(t0 + 1000).toISOString(),
          ended_at: null,
          notes: '',
          created_at: new Date(t0 + 1000).toISOString(),
        },
      ],
      localCache: {
        ...createIdleTimerState(25, 'focus'),
        status: 'running',
        sessionId: 'local-stale',
        endAtMs: t0 + 25 * 60_000,
      },
      preferredMinutes: 25,
      preferredMode: 'focus',
      nowMs: t0 + 5000,
    });
    expect(conflictOutcome.state.sessionId).toBe('srv-new');
    expect(conflictOutcome.state.plannedMinutes).toBe(90);
    expect(conflictOutcome.notice).toContain('Reconciled');
  });

  it('prevents duplicate active sessions and makes completion idempotent and user-isolated on server', async () => {
    const { tmpFile, repo, userId } = await createTempRepo();
    try {
      const start1 = await startStudySessionOnRepo(repo, userId, {
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        task_id: null,
        mode: 'focus',
        planned_minutes: 10,
      });
      expect(start1.status).toBe(201);
      expect(start1.session?.id).toBeTruthy();

      // Recovery/other tab trying to start duplicate active session gets 409 + existingSession
      const startDup = await startStudySessionOnRepo(repo, userId, {
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        task_id: null,
        mode: 'focus',
        planned_minutes: 30,
      });
      expect(startDup.status).toBe(409);
      expect(startDup.existingSession?.id).toBe(start1.session!.id);

      // Cross-user isolation: another user cannot modify this session
      const crossUser = await updateStudySessionOnRepo(repo, 'other-user', {
        id: start1.session!.id,
        status: 'completed',
        actual_minutes: 10,
      });
      expect(crossUser.status).toBe(404);

      // First completion logs clamped minutes; second completion is idempotent
      const comp1 = await updateStudySessionOnRepo(repo, userId, {
        id: start1.session!.id,
        status: 'completed',
        actual_minutes: 500, // simulates left open overnight -> clamped to planned_minutes (10)
      });
      expect(comp1.status).toBe(200);
      expect(comp1.session?.actual_minutes).toBe(10);
      expect(comp1.alreadyCompleted).toBeUndefined();

      const comp2 = await updateStudySessionOnRepo(repo, userId, {
        id: start1.session!.id,
        status: 'completed',
        actual_minutes: 5,
      });
      expect(comp2.status).toBe(200);
      expect(comp2.alreadyCompleted).toBe(true);
      expect(comp2.session?.actual_minutes).toBe(10);
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });
});

describe('ARC Study v2 — Deterministic Study To-Do Classification & Concurrency', () => {
  it('classifies only explicit study tasks and never misclassifies Business/Personal keyword matches', () => {
    const linked = makeTask({ id: '1', title: 'Optics numericals', subject_id: 'subj-phy' });
    const marked = makeTask({
      id: '2',
      title: 'Formula revision sheet',
      description: `Covers electrostatics\n${STUDY_TASK_MARKER}`,
    });
    const aiStudy = makeTask({
      id: '3',
      title: 'Finish thermodynamics',
      description: '[ARC Study · Derived from prompt]',
    });

    // Business/Personal tasks containing study-sounding words must NEVER classify as Study
    const bizTask = makeTask({
      id: '4',
      title: 'Study competitor pricing exam strategy',
      description: 'Read chapter 4 of SaaS market report',
      project_id: 'proj-leadsense',
    });
    const personalTask = makeTask({
      id: '5',
      title: 'Book physics museum tickets for Sunday',
      description: 'Review homework logistics with family',
    });

    expect(isStudyTask(linked)).toBe(true);
    expect(isStudyTask(marked)).toBe(true);
    expect(isStudyTask(aiStudy)).toBe(true);
    expect(isStudyTask(bizTask)).toBe(false);
    expect(isStudyTask(personalTask)).toBe(false);

    const { pending, completed } = partitionStudyTasks([
      linked,
      makeTask({ ...marked, status: 'done', completed_at: '2026-12-11T12:00:00Z' }),
      aiStudy,
      bizTask,
      personalTask,
    ]);
    expect(pending.map((t) => t.id).sort()).toEqual(['1', '3']);
    expect(completed.map((t) => t.id)).toEqual(['2']);
  });

  it('strips internal study markers from visible UI notes while preserving markers on edits', () => {
    const encodedGeneral = encodeStudyTaskDescription('Check HC Verma Q1-20', {
      hasSyllabusLink: false,
    });
    expect(encodedGeneral).toContain(STUDY_TASK_MARKER);
    expect(getVisibleStudyTaskNotes(encodedGeneral)).toBe('Check HC Verma Q1-20');

    const aiDesc = 'Focus on ray optics\n[ARC Study · User command]';
    expect(getVisibleStudyTaskNotes(aiDesc)).toBe('Focus on ray optics');
    const reEncoded = encodeStudyTaskDescription('Focus on wave optics', {
      hasSyllabusLink: false,
      existingDescription: aiDesc,
    });
    expect(reEncoded).toContain('[ARC Study · User command]');
    expect(getVisibleStudyTaskNotes(reEncoded)).toBe('Focus on wave optics');
  });

  it('prevents duplicate in-flight requests, rolls back on latest failure, and ignores stale failures', () => {
    const tracker = new TaskMutationTracker();
    const initialList: Task[] = [
      makeTask({ id: 't1', title: 'Electrostatics PYQs', status: 'todo' }),
      makeTask({ id: 't2', title: 'Organic Mechanisms', status: 'todo' }),
    ];

    // Rapid double toggle for same task -> second click rejected while first in-flight
    const toggle1 = tracker.begin('t1', 'toggle', initialList[0]);
    const toggleDup = tracker.begin('t1', 'toggle', initialList[0]);
    expect(toggle1.accepted).toBe(true);
    expect(toggleDup.accepted).toBe(false);

    // Concurrent edit succeeds with higher sequence number while earlier toggle fails late
    const optimisticAfterToggle = applyOptimisticTaskPatch(initialList, 't1', { status: 'done' });
    const edit2 = tracker.begin('t1', 'edit', optimisticAfterToggle[0]);
    expect(edit2.accepted).toBe(true);
    expect(edit2.seq).toBeGreaterThan(toggle1.seq);

    const optimisticAfterEdit = applyOptimisticTaskPatch(optimisticAfterToggle, 't1', {
      title: 'Electrostatics PYQs Updated',
    });
    expect(tracker.finishSuccess('t1', 'edit', edit2.seq)).toBe(true);

    // Older toggle fails -> shouldRollback MUST be false so newer edit is preserved
    const staleErr = tracker.finishError('t1', 'toggle', toggle1.seq);
    expect(staleErr.shouldRollback).toBe(false);

    // Latest delete fails -> shouldRollback is true and restores exact previous task & position
    const del3 = tracker.begin('t1', 'delete', optimisticAfterEdit[0]);
    expect(del3.accepted).toBe(true);
    const withoutT1 = optimisticAfterEdit.filter((t) => t.id !== 't1');
    const delErr = tracker.finishError('t1', 'delete', del3.seq);
    expect(delErr.shouldRollback).toBe(true);
    const restored = restoreTaskSnapshot(withoutT1, del3.snapshot!, 0);
    expect(restored[0].id).toBe('t1');
    expect(restored[0].title).toBe('Electrostatics PYQs Updated');
  });
});
