import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  executeConfirmedAiAction,
  undoExecutedAction,
} from '@/lib/ai/actions';
import { resolveTaskDeletionQuery } from '@/lib/ai/task-deletion';
import {
  canSubmitVoiceTranscript,
  CONTINUOUS_INACTIVITY_MS,
  extractSpeechTranscripts,
  isVoiceShutdownCommand,
  VoiceInactivityController,
} from '@/lib/ai/voice-workflow';
import { LocalRepository } from '@/lib/db/local-repository';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import type { Profile } from '@/lib/types';

async function createRepo() {
  const tmpFile = path.join(
    os.tmpdir(),
    `arc-voice-v2-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );
  const repo = new LocalRepository(tmpFile);
  const userId = 'voice-v2-user';
  const profile: Profile = await repo.getOrCreateProfile(userId, 'voice@arc.local');
  return { tmpFile, repo, userId, profile };
}

describe('ARC Voice v2 — Task Deletion & Undo Control', () => {
  it('resolves exact task deletion, requires approval, deletes cleanly, and supports Undo with subtasks', async () => {
    const { tmpFile, repo, userId, profile } = await createRepo();
    try {
      const task = await repo.insert('tasks', userId, {
        title: 'Groq Integration Test',
        description: 'Verify live Groq endpoint',
        status: 'todo',
        priority: 'high',
        due_date: null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 20,
        actual_minutes: null,
        completed_at: null,
      });

      await repo.insert('task_subtasks', userId, {
        task_id: task.id,
        title: 'Check HTTP 200 status',
        completed: true,
        sort_order: 0,
      });

      const resolved = await resolveTaskDeletionQuery(
        repo,
        userId,
        profile,
        'Delete my Groq Integration Test task.'
      );
      expect(resolved.status).toBe('matched_single');
      if (resolved.status !== 'matched_single') throw new Error('Expected single match');
      expect(resolved.pendingAction.type).toBe('delete_tasks');

      // Nothing deleted before confirmation
      expect(await repo.list('tasks', userId)).toHaveLength(1);

      const exec = await executeConfirmedAiAction(repo, userId, resolved.pendingAction);
      expect(exec.createdIds).toEqual([task.id]);
      expect(exec.undoId).toBeTruthy();
      expect(await repo.list('tasks', userId)).toHaveLength(0);
      expect(await repo.list('task_subtasks', userId)).toHaveLength(0);

      // Undo restores both task and subtasks cleanly
      const undo = await undoExecutedAction(repo, userId, exec.undoId!);
      expect(undo.undoneCount).toBe(1);
      const restoredTasks = await repo.list('tasks', userId);
      const restoredSubtasks = await repo.list('task_subtasks', userId);
      expect(restoredTasks).toHaveLength(1);
      expect(restoredTasks[0].title).toBe('Groq Integration Test');
      expect(restoredSubtasks).toHaveLength(1);
      expect(restoredSubtasks[0].title).toBe('Check HTTP 200 status');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('resolves "created yesterday", detects multiple matches, handles missing tasks, and supports bulk completed deletion', async () => {
    const { tmpFile, repo, userId, profile } = await createRepo();
    try {
      const todayStr = getTodayDateStr(profile.timezone);
      const yesterdayStr = addDaysToDateOnly(todayStr, -1);

      const tYesterday = await repo.insert('tasks', userId, {
        title: 'Draft outreach script',
        description: '',
        status: 'todo',
        priority: 'medium',
        due_date: null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: null,
        actual_minutes: null,
        completed_at: null,
      });
      // Backdate created_at in repository safely for yesterday test
      await repo.update('tasks', userId, tYesterday.id, {
        created_at: `${yesterdayStr}T10:00:00.000Z`,
      });

      const yestRes = await resolveTaskDeletionQuery(
        repo,
        userId,
        profile,
        'Remove the task I created yesterday.'
      );
      expect(yestRes.status).toBe('matched_single');
      if (yestRes.status === 'matched_single') {
        expect(yestRes.task.id).toBe(tYesterday.id);
      }

      // Multiple matching tasks -> asks user without proposing deletion
      await repo.insert('tasks', userId, {
        title: 'Physics Mock Review',
        description: '',
        status: 'done',
        priority: 'high',
        due_date: null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: null,
        actual_minutes: null,
        completed_at: new Date().toISOString(),
      });
      await repo.insert('tasks', userId, {
        title: 'Physics Chapter Summary',
        description: '',
        status: 'done',
        priority: 'medium',
        due_date: null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: null,
        actual_minutes: null,
        completed_at: new Date().toISOString(),
      });

      const multi = await resolveTaskDeletionQuery(repo, userId, profile, 'Delete my Physics task');
      expect(multi.status).toBe('multiple_matches');

      const missing = await resolveTaskDeletionQuery(repo, userId, profile, 'Delete Nonexistent Nebula Task');
      expect(missing.status).toBe('not_found');

      const bulk = await resolveTaskDeletionQuery(repo, userId, profile, 'Delete all completed tasks.');
      expect(bulk.status).toBe('matched_bulk');
      if (bulk.status !== 'matched_bulk') throw new Error('Expected bulk match');
      expect(bulk.tasks).toHaveLength(2);

      const execBulk = await executeConfirmedAiAction(repo, userId, bulk.pendingAction);
      expect(execBulk.createdIds).toHaveLength(2);
      const remaining = await repo.list('tasks', userId);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].title).toBe('Draft outreach script');
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });

  it('prevents unauthorized cross-user task deletion', async () => {
    const { tmpFile, repo, userId } = await createRepo();
    try {
      const victimTask = await repo.insert('tasks', userId, {
        title: 'Private Task',
        description: '',
        status: 'todo',
        priority: 'urgent',
        due_date: null,
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: null,
        actual_minutes: null,
        completed_at: null,
      });

      await expect(
        executeConfirmedAiAction(repo, 'attacker-user-id', {
          type: 'delete_tasks',
          summary: 'Delete private task',
          payload: { task_ids: [victimTask.id], mode: 'single' },
        })
      ).rejects.toThrow('not found or access unauthorized');

      expect(await repo.list('tasks', userId)).toHaveLength(1);
    } finally {
      await fs.unlink(tmpFile).catch(() => {});
    }
  });
});

describe('ARC Voice v2 — 40-Second Inactivity Timeout & Continuous State Machine', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('1. stops microphone after exactly 40 seconds of silence and does not auto-restart', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));

    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });

    ctrl.startListening(Date.now());
    expect(ctrl.getPhase()).toBe('active');

    vi.advanceTimersByTime(CONTINUOUS_INACTIVITY_MS - 1);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(ctrl.getPhase()).toBe('active');

    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(ctrl.getPhase()).toBe('paused_inactivity');

    // Does NOT automatically restart after timeout
    expect(
      ctrl.shouldAutoRestartAfterTts({ continuousModeEnabled: true, mounted: true })
    ).toBe(false);
  });

  it('2. resets timer on real speech activity and ignores empty or duplicate interim events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));

    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });
    ctrl.startListening(Date.now());

    // Advance 25s, emit repeated empty & duplicate interim events -> must NOT reset
    vi.advanceTimersByTime(25_000);
    expect(ctrl.recordSpeechActivity({ hasSpeech: false }, Date.now())).toBe(false);
    expect(
      ctrl.recordSpeechActivity({ hasSpeech: true, activityText: 'Check tasks' }, Date.now())
    ).toBe(true); // first genuine speech resets to +40s

    // Duplicate identical interim ping does not reset
    vi.advanceTimersByTime(10_000);
    expect(
      ctrl.recordSpeechActivity({ hasSpeech: true, activityText: 'check tasks' }, Date.now())
    ).toBe(false);

    // 10s already elapsed since first real speech; stay 1s short of the deadline -> still active
    vi.advanceTimersByTime(CONTINUOUS_INACTIVITY_MS - 10_000 - 1_000);
    expect(onTimeout).not.toHaveBeenCalled();

    // Advance final 1s (full inactivity window since last real speech) -> fires cleanly
    vi.advanceTimersByTime(1_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(ctrl.getPhase()).toBe('paused_inactivity');
  });

  it('3. interim speech does not submit a command', () => {
    const ext = extractSpeechTranscripts([
      { isFinal: false, 0: { transcript: 'Delete all completed' } },
    ]);
    expect(ext.hasFinal).toBe(false);
    expect(
      canSubmitVoiceTranscript({
        transcript: ext.interimText,
        isFinal: ext.hasFinal,
        inFlight: false,
        lastSubmittedText: '',
        lastSubmittedAtMs: 0,
      })
    ).toBe(false);
  });

  it('4 & 5. ARC TTS playback and command processing never trigger inactivity timeout', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });

    ctrl.startListening(Date.now());
    vi.advanceTimersByTime(35_000);

    // User finishes speaking -> Processing phase, then Speaking TTS for 60+ seconds
    ctrl.enterNonListeningPhase();
    vi.advanceTimersByTime(65_000);

    expect(onTimeout).not.toHaveBeenCalled();
    expect(ctrl.shouldAutoRestartAfterTts({ continuousModeEnabled: true, mounted: true })).toBe(
      true
    );
  });

  it('6. manual pause cannot be overridden by an earlier timer', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });

    ctrl.startListening(Date.now());
    vi.advanceTimersByTime(20_000);
    ctrl.pauseManual();

    vi.advanceTimersByTime(45_000);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(ctrl.getPhase()).toBe('paused_manual');
    expect(
      ctrl.shouldAutoRestartAfterTts({ continuousModeEnabled: true, mounted: true })
    ).toBe(false);
  });

  it('7 & 8. explicit Resume starts a fresh 40-second window and stale timers never stop newer sessions', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });

    const tok1 = ctrl.startListening(Date.now());
    vi.advanceTimersByTime(CONTINUOUS_INACTIVITY_MS);
    expect(onTimeout).toHaveBeenCalledWith(tok1);
    expect(ctrl.getPhase()).toBe('paused_inactivity');

    // Explicit Resume starts a fresh session token and fresh 40s deadline
    const tok2 = ctrl.startListening(Date.now());
    expect(tok2).toBeGreaterThan(tok1);
    expect(ctrl.getPhase()).toBe('active');

    vi.advanceTimersByTime(CONTINUOUS_INACTIVITY_MS - 1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(2);
    expect(onTimeout).toHaveBeenLastCalledWith(tok2);
  });
});

describe('ARC Voice Shutdown Detection & Cleanup', () => {
  it('recognizes all standalone voice shutdown phrases and natural variants', () => {
    const standalonePhrases = [
      "Thanks, that's all.",
      "That's it.",
      'Goodbye.',
      'See you later.',
      'Stop listening.',
      'End conversation.',
      'ARC, go offline.',
      'Hey ARC, thank you very much, that is all.',
      'ok bye',
      'Bye bye ARC',
      'Alright, exit voice mode please',
      "I'm all done, thanks",
      'Quit voice listening',
    ];
    for (const phrase of standalonePhrases) {
      expect(isVoiceShutdownCommand(phrase), `Expected "${phrase}" to end voice session`).toBe(
        true
      );
    }
  });

  it('never shuts down when goodbye/thanks phrases appear inside longer actionable requests or questions', () => {
    const embeddedPhrases = [
      'Okay, thanks.',
      'Thanks',
      'Okay thanks, now schedule a meeting tomorrow at 4 PM.',
      'Remind me to say goodbye to Vivek tomorrow.',
      'Thanks, what is on my calendar today?',
      'Stop listening to podcasts and add a study task.',
      "That's it for physics, now check my scheduling conflicts.",
      'See you later note for Startup Diaries',
      'Goodbye email draft to team',
      'Is that all on my schedule today?',
    ];
    for (const phrase of embeddedPhrases) {
      expect(
        isVoiceShutdownCommand(phrase),
        `Expected "${phrase}" NOT to trigger voice shutdown`
      ).toBe(false);
    }
  });

  it('disables continuous auto-restart and cancels pending inactivity timers upon shutdown while allowing a fresh session afterward', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const ctrl = new VoiceInactivityController({ onTimeout });

    ctrl.startListening(Date.now());
    ctrl.dispose();

    expect(ctrl.getPhase()).toBe('idle');
    expect(ctrl.shouldAutoRestartAfterTts({ continuousModeEnabled: false, mounted: true })).toBe(
      false
    );
    vi.advanceTimersByTime(45_000);
    expect(onTimeout).not.toHaveBeenCalled();

    // User can cleanly start a brand new voice session afterward
    const nextToken = ctrl.startListening(Date.now());
    expect(nextToken).toBeGreaterThan(0);
    expect(ctrl.getPhase()).toBe('active');
    expect(ctrl.shouldAutoRestartAfterTts({ continuousModeEnabled: true, mounted: true })).toBe(
      true
    );
  });
});
