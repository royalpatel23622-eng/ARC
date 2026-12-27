import { describe, expect, it } from 'vitest';
import {
  computeTaskCounts,
  extractTaskDisplayMeta,
  groupTasksForWorkspace,
  sortTasksForWorkspace,
} from '@/lib/domain/plan-workspace';
import type { Task } from '@/lib/types';

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || 't1',
    user_id: 'u1',
    title: overrides.title || 'Task',
    description: overrides.description ?? '',
    status: overrides.status || 'todo',
    priority: overrides.priority || 'medium',
    due_date: overrides.due_date ?? null,
    start_date: null,
    is_top_three: overrides.is_top_three ?? false,
    project_id: overrides.project_id ?? null,
    goal_id: null,
    subject_id: overrides.subject_id ?? null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: overrides.estimated_minutes ?? null,
    actual_minutes: null,
    completed_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

describe('plan-workspace domain helpers', () => {
  it('strips internal study markers while surfacing clean source chips', () => {
    const t = makeTask({
      title: 'Planned Mock: Full Mock 7',
      description: 'Planned mock test. Log score after attempting.\n[ARC Study · Mock Plan]',
    });
    const meta = extractTaskDisplayMeta(t, []);
    expect(meta.visibleDescription).toBe('Planned mock test. Log score after attempting.');
    expect(meta.sourceLabel).toBe('ARC Study');
    expect(meta.isMockTask).toBe(true);
  });

  it('sorts actionable tasks: overdue first, then upcoming, then undated; preserves duplicate titles', () => {
    const tasks = [
      makeTask({ id: 'u', title: 'Undated', due_date: null, priority: 'urgent' }),
      makeTask({ id: 'f1', title: 'Same title', due_date: '2026-12-30' }),
      makeTask({ id: 'f2', title: 'Same title', due_date: '2026-12-30' }),
      makeTask({ id: 'o', title: 'Overdue', due_date: '2026-12-20' }),
      makeTask({ id: 't', title: 'Today', due_date: '2026-12-27' }),
    ];

    const sorted = sortTasksForWorkspace(tasks, 'actionable', '2026-12-27');
    expect(sorted.map((x) => x.id)).toEqual(['o', 't', 'f1', 'f2', 'u']);
  });

  it('computes exact real counts and groups overdue/today/future/undated cleanly', () => {
    const tasks = [
      makeTask({ id: '1', due_date: '2026-12-20' }),
      makeTask({ id: '2', due_date: '2026-12-27' }),
      makeTask({ id: '3', due_date: '2027-01-13' }),
      makeTask({ id: '4', due_date: null }),
      makeTask({ id: '5', status: 'done', due_date: '2026-12-20' }),
    ];

    const counts = computeTaskCounts(tasks, '2026-12-27', {
      start: '2026-12-21',
      end: '2026-12-27',
    });
    expect(counts).toEqual({ open: 4, today: 1, week: 1, overdue: 1, done: 1 });

    const groups = groupTasksForWorkspace({
      tasks: sortTasksForWorkspace(tasks.slice(0, 4), 'actionable', '2026-12-27'),
      groupMode: 'due_date',
      projects: [],
      todayStr: '2026-12-27',
    });
    expect(groups.map((g) => g.label)).toEqual(['Overdue', 'Today · Dec 27', 'Jan 13', 'Undated']);
  });
});
