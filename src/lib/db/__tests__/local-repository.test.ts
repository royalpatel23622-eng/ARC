import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import { executeConfirmedAiAction, parseProposedActionFromText } from '@/lib/ai/actions';
import { ensureQuotesSeeded } from '@/lib/domain/quotes';

describe('LocalRepository & AI Action Confirmation Flow', () => {
  it('isolates records by user_id, persists CRUD updates, and cascades deletes', async () => {
    const tmpFile = path.join(os.tmpdir(), `arc-test-${Date.now()}.json`);
    const repo = new LocalRepository(tmpFile);
    const uid = 'test-user-' + Date.now();
    const otherUid = 'other-user-' + Date.now();

    const task = await repo.insert('tasks', uid, {
      title: 'Test ARC persistence',
      description: 'Verify CRUD',
      status: 'todo',
      priority: 'high',
      due_date: '2026-12-10',
      start_date: null,
      is_top_three: true,
      project_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes: 30,
      actual_minutes: null,
      completed_at: null,
    });

    await repo.insert('task_subtasks', uid, {
      task_id: task.id,
      title: 'Subtask 1',
      completed: false,
      sort_order: 0,
    });

    const userTasks = await repo.list('tasks', uid);
    const otherTasks = await repo.list('tasks', otherUid);
    expect(userTasks).toHaveLength(1);
    expect(otherTasks).toHaveLength(0);

    const parsed = parseProposedActionFromText(
      `Here is a suggested task.\n\`\`\`arc-action\n{"type":"create_task","summary":"Create follow-up task","payload":{"title":"AI Confirmed Task","priority":"high","due_date":"2026-12-11"}}\n\`\`\``
    );
    expect(parsed.pendingAction?.type).toBe('create_task');

    const exec = await executeConfirmedAiAction(repo, uid, parsed.pendingAction!);
    expect(exec.createdIds).toHaveLength(1);

    // Cleanup
    await repo.remove('tasks', uid, task.id);
    await repo.remove('tasks', uid, exec.createdIds[0]);
    const remainingSubtasks = await repo.list('task_subtasks', uid, { eq: { task_id: task.id } });
    expect(remainingSubtasks).toHaveLength(0);
    await fs.unlink(tmpFile).catch(() => {});
  });

  it('auto-populates curated quotes when empty and preserves favorites/additions across reads', async () => {
    const tmpFile = path.join(os.tmpdir(), `arc-quotes-${Date.now()}.json`);
    const repo = new LocalRepository(tmpFile);
    const uid = 'quotes-user-' + Date.now();

    const initial = await ensureQuotesSeeded(repo, uid);
    expect(initial.length).toBeGreaterThanOrEqual(15);

    const first = initial[0];
    await repo.update('quotes', uid, first.id, { is_favorite: true });

    const reloaded = await ensureQuotesSeeded(repo, uid);
    expect(reloaded.length).toBe(initial.length);
    expect(reloaded.find((q) => q.id === first.id)?.is_favorite).toBe(true);

    await fs.unlink(tmpFile).catch(() => {});
  });
});
