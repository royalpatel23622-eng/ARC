import { describe, expect, it } from 'vitest';
import {
  buildFounderCommandSummary,
  calculateProjectHealth,
  calculateProjectMetrics,
  getEnabledSectionsForTemplate,
  inferProjectTemplate,
  prioritizeNextTasks,
} from '@/lib/domain/project-intelligence';
import type { Milestone, Project, StudySession, Task, Transaction } from '@/lib/types';

const BASE_TIME = '2026-12-20T09:00:00.000Z';

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    user_id: 'u1',
    name: 'LeadSense',
    description: 'B2B outreach SaaS platform',
    category: 'Venture',
    status: 'active',
    deadline: null,
    color: '#FF6D1F',
    risks_blockers: '',
    decisions_log: '',
    created_at: BASE_TIME,
    updated_at: '2026-12-25T09:00:00.000Z',
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    user_id: 'u1',
    title: 'Ship API audit',
    description: '',
    status: 'todo',
    priority: 'medium',
    due_date: null,
    start_date: null,
    is_top_three: false,
    project_id: 'p1',
    goal_id: null,
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: 45,
    actual_minutes: null,
    completed_at: null,
    created_at: BASE_TIME,
    updated_at: BASE_TIME,
    ...overrides,
  };
}

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'm1',
    user_id: 'u1',
    goal_id: null,
    project_id: 'p1',
    title: 'Beta launch',
    description: '',
    due_date: '2026-12-30',
    completed: false,
    completed_at: null,
    sort_order: 0,
    created_at: BASE_TIME,
    ...overrides,
  };
}

describe('ARC 2.0 Project Intelligence Engine', () => {
  const todayStr = '2026-12-27';

  it('infers workspace templates and configures section visibility by project type', () => {
    expect(inferProjectTemplate(makeProject({ name: 'LeadSense', category: 'Venture' }))).toBe('saas_startup');
    expect(inferProjectTemplate(makeProject({ name: 'Startup Diaries', category: 'Content', description: 'YouTube podcast' }))).toBe('content_creation');
    expect(inferProjectTemplate(makeProject({ name: 'ARC Local Agent', category: 'App', description: 'CLI tool' }))).toBe('software_dev');
    expect(inferProjectTemplate(makeProject({ name: 'Solar Notes', category: 'Research', description: 'Thesis paper' }))).toBe('research');
    expect(inferProjectTemplate(makeProject({ name: 'Home Gym', category: 'Personal', description: 'Fitness plan' }))).toBe('personal');
    expect(inferProjectTemplate(makeProject({ name: 'Misc', category: 'Other', description: 'Something else' }))).toBe('custom');

    const saasSections = getEnabledSectionsForTemplate('saas_startup');
    const contentSections = getEnabledSectionsForTemplate('content_creation');
    expect(saasSections).toContain('engineering');
    expect(saasSections).toContain('business_metrics');
    expect(contentSections).not.toContain('engineering');
  });

  it('classifies all 6 explainable project health states with evidence and nextAction', () => {
    const completed = calculateProjectHealth({
      project: makeProject({ status: 'completed' }),
      tasks: [makeTask({ status: 'done' })],
      milestones: [makeMilestone({ completed: true })],
      todayStr,
    });
    expect(completed.status).toBe('completed');
    expect(completed.evidence.length).toBeGreaterThan(0);

    const onHold = calculateProjectHealth({
      project: makeProject({ status: 'on_hold', risks_blockers: 'Waiting for domain transfer' }),
      tasks: [makeTask()],
      milestones: [],
      todayStr,
    });
    expect(onHold.status).toBe('on_hold');
    expect(onHold.hasBlockerNote).toBe(true);

    const insufficient = calculateProjectHealth({
      project: makeProject({ deadline: null }),
      tasks: [],
      milestones: [],
      todayStr,
    });
    expect(insufficient.status).toBe('insufficient_data');

    const noAlerts = calculateProjectHealth({
      project: makeProject({ deadline: '2027-01-20' }),
      tasks: [makeTask({ due_date: '2027-01-05' })],
      milestones: [makeMilestone({ due_date: '2027-01-10' })],
      todayStr,
    });
    expect(noAlerts.status).toBe('no_alerts');
    expect(noAlerts.overdueTasksCount).toBe(0);

    const atRisk = calculateProjectHealth({
      project: makeProject({ risks_blockers: 'Rate limit on crawler' }),
      tasks: [makeTask({ due_date: '2026-12-26' })],
      milestones: [],
      todayStr,
    });
    expect(atRisk.status).toBe('at_risk');
    expect(atRisk.evidence.some((e) => e.sourceType === 'blocker')).toBe(true);

    const needsAttention = calculateProjectHealth({
      project: makeProject(),
      tasks: [
        makeTask({ id: 't1', due_date: '2026-12-20' }),
        makeTask({ id: 't2', due_date: '2026-12-22' }),
      ],
      milestones: [makeMilestone({ due_date: '2026-12-24' })],
      todayStr,
    });
    expect(needsAttention.status).toBe('needs_attention');
    expect(needsAttention.overdueTasksCount).toBe(2);
    expect(needsAttention.overdueMilestonesCount).toBe(1);
    expect(needsAttention.nextAction).toContain('Beta launch');
  });

  it('deterministically prioritizes next tasks with explanations, blocked penalty, and user override', () => {
    const project = makeProject();
    const blockedTask = makeTask({
      id: 'blocked',
      title: 'Send deck',
      description: 'Waiting on designer assets',
      priority: 'high',
      due_date: '2026-12-27',
      estimated_minutes: 30,
    });
    const urgentOverdue = makeTask({
      id: 'urgent',
      title: 'Fix auth redirect bug',
      priority: 'urgent',
      due_date: '2026-12-25',
      is_top_three: true,
      estimated_minutes: 30,
    });
    const lowUndated = makeTask({
      id: 'low',
      title: 'Tidy changelog',
      priority: 'low',
      due_date: null,
      estimated_minutes: 15,
    });

    const ranked = prioritizeNextTasks({
      tasks: [blockedTask, lowUndated, urgentOverdue],
      projects: [project],
      milestones: [makeMilestone()],
      todayStr,
      availableMinutes: 40,
    });

    expect(ranked[0].task.id).toBe('urgent');
    expect(ranked[0].explanation).toMatch(/Overdue/i);
    expect(ranked.find((r) => r.task.id === 'blocked')?.reasons.some((r) => /waiting\/blocked/i.test(r))).toBe(true);

    const overridden = prioritizeNextTasks({
      tasks: [blockedTask, lowUndated, urgentOverdue],
      projects: [project],
      milestones: [makeMilestone()],
      todayStr,
      overrideTaskId: 'low',
    });
    expect(overridden[0].task.id).toBe('low');
    expect(overridden[0].isOverride).toBe(true);
  });

  it('computes project-wise recorded productivity and finance metrics accurately', () => {
    const project = makeProject();
    const tasks = [
      makeTask({ id: 't1', status: 'done', actual_minutes: 60 }),
      makeTask({ id: 't2', status: 'todo', actual_minutes: 15 }),
    ];
    const sessions: StudySession[] = [
      {
        id: 's1',
        user_id: 'u1',
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        task_id: 't2',
        mode: 'focus',
        planned_minutes: 45,
        actual_minutes: 45,
        status: 'completed',
        started_at: '2026-12-27T06:00:00.000Z',
        ended_at: '2026-12-27T06:45:00.000Z',
        notes: '',
        created_at: '2026-12-27T06:00:00.000Z',
      },
      {
        id: 's2',
        user_id: 'u1',
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        task_id: 't2',
        mode: 'focus',
        planned_minutes: 30,
        actual_minutes: 30,
        status: 'abandoned',
        started_at: '2026-12-27T07:00:00.000Z',
        ended_at: null,
        notes: '',
        created_at: '2026-12-27T07:00:00.000Z',
      },
    ];
    const transactions: Transaction[] = [
      {
        id: 'tx1',
        user_id: 'u1',
        type: 'income',
        amount: 5000,
        currency: 'INR',
        category: 'Client',
        description: 'Pilot',
        transaction_date: '2026-12-20',
        is_business: true,
        project_id: 'p1',
        created_at: BASE_TIME,
      },
      {
        id: 'tx2',
        user_id: 'u1',
        type: 'expense',
        amount: 1200.5,
        currency: 'INR',
        category: 'Infra',
        description: 'Hosting',
        transaction_date: '2026-12-21',
        is_business: true,
        project_id: 'p1',
        created_at: BASE_TIME,
      },
    ];

    const metrics = calculateProjectMetrics({
      project,
      milestones: [makeMilestone()],
      tasks,
      transactions,
      studySessions: sessions,
    });
    expect(metrics.recordedTaskMinutes).toBe(75);
    expect(metrics.recordedSessionMinutes).toBe(45);
    expect(metrics.totalRecordedMinutes).toBe(120);
    expect(metrics.totalIncome).toBe(5000);
    expect(metrics.totalExpense).toBe(1200.5);
    expect(metrics.netCashflow).toBe(3799.5);

    const { summary } = buildFounderCommandSummary({
      projects: [project],
      milestones: [makeMilestone({ due_date: '2026-12-29' })],
      tasks,
      transactions,
      studySessions: sessions,
      todayStr,
    });
    expect(summary.totalActiveProjects).toBe(1);
    expect(summary.upcomingMilestones).toHaveLength(1);
    expect(summary.totalRecordedProjectMinutes).toBe(120);
  });
});
