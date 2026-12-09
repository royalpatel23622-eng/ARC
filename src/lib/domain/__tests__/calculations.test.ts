import { describe, expect, it } from 'vitest';
import {
  calculateCompletedStudyMinutes,
  calculateFinanceSummary,
  calculateMistakePatterns,
  calculateMockTestAnalytics,
  calculateNextRecurrenceDate,
  calculateNextRevisionSchedule,
  calculateProjectProgress,
  calculateSyllabusProgress,
  findDuplicateTask,
  formatCurrency,
} from '@/lib/domain/calculations';
import type {
  Chapter,
  Milestone,
  Mistake,
  MockTest,
  MockTestResult,
  Project,
  StudySession,
  Subject,
  Task,
  Topic,
  Transaction,
} from '@/lib/types';

describe('ARC Domain Calculations', () => {
  it('counts ONLY completed study sessions and excludes active, paused, or abandoned sessions', () => {
    const sessions: StudySession[] = [
      {
        id: '1',
        user_id: 'u1',
        subject_id: 's1',
        chapter_id: null,
        topic_id: null,
        task_id: null,
        mode: 'focus',
        planned_minutes: 50,
        actual_minutes: 50,
        status: 'completed',
        started_at: '2026-12-09T09:00:00.000Z',
        ended_at: '2026-12-09T09:50:00.000Z',
        notes: '',
        created_at: '2026-12-09T09:00:00.000Z',
      },
      {
        id: '2',
        user_id: 'u1',
        subject_id: 's1',
        chapter_id: null,
        topic_id: null,
        task_id: null,
        mode: 'focus',
        planned_minutes: 25,
        actual_minutes: 15,
        status: 'paused',
        started_at: '2026-12-09T10:00:00.000Z',
        ended_at: null,
        notes: '',
        created_at: '2026-12-09T10:00:00.000Z',
      },
      {
        id: '3',
        user_id: 'u1',
        subject_id: 's1',
        chapter_id: null,
        topic_id: null,
        task_id: null,
        mode: 'pomodoro',
        planned_minutes: 25,
        actual_minutes: 20,
        status: 'abandoned',
        started_at: '2026-12-09T11:00:00.000Z',
        ended_at: '2026-12-09T11:20:00.000Z',
        notes: '',
        created_at: '2026-12-09T11:00:00.000Z',
      },
    ];

    expect(calculateCompletedStudyMinutes(sessions)).toBe(50);
  });

  it('calculates revision intervals and due dates accurately without UTC shift', () => {
    const first = calculateNextRevisionSchedule('2026-12-09', 0, [1, 3, 7, 14, 30]);
    expect(first).toEqual({ nextIntervalDays: 1, nextDueDate: '2026-12-10' });

    const third = calculateNextRevisionSchedule('2026-12-09', 2, [1, 3, 7, 14, 30]);
    expect(third).toEqual({ nextIntervalDays: 7, nextDueDate: '2026-12-16' });

    const capped = calculateNextRevisionSchedule('2026-12-09', 10, [1, 3, 7, 14, 30]);
    expect(capped).toEqual({ nextIntervalDays: 30, nextDueDate: '2027-01-08' });
  });

  it('calculates mock test score percentage and accuracy only when attempted data is available', () => {
    const tests: MockTest[] = [
      {
        id: 't1',
        user_id: 'u1',
        exam_id: null,
        name: 'FST 1',
        test_date: '2026-12-01',
        max_marks: 300,
        total_marks: 210,
        total_questions: 75,
        attempted_questions: 60,
        correct_answers: 54,
        incorrect_answers: 6,
        duration_minutes: 180,
        time_used_minutes: 170,
        notes: '',
        created_at: '2026-12-01T10:00:00Z',
      },
      {
        id: 't2',
        user_id: 'u1',
        exam_id: null,
        name: 'FST 2 (marks only)',
        test_date: '2026-12-08',
        max_marks: 300,
        total_marks: 240,
        total_questions: null,
        attempted_questions: null,
        correct_answers: null,
        incorrect_answers: null,
        duration_minutes: null,
        time_used_minutes: null,
        notes: '',
        created_at: '2026-12-08T10:00:00Z',
      },
    ];
    const results: MockTestResult[] = [
      {
        id: 'r1',
        user_id: 'u1',
        mock_test_id: 't1',
        subject_id: null,
        subject_name: 'Physics',
        marks_obtained: 80,
        max_marks: 100,
        attempted: 22,
        correct: 20,
        incorrect: 2,
        weak_topics: ['Rotational Motion'],
        created_at: '2026-12-01T10:00:00Z',
      },
    ];

    const analytics = calculateMockTestAnalytics(tests, results);
    expect(analytics.progression[0].scorePercent).toBe(70);
    expect(analytics.progression[0].accuracyPercent).toBe(90);
    expect(analytics.progression[1].scorePercent).toBe(80);
    expect(analytics.progression[1].accuracyPercent).toBeNull();
    expect(analytics.avgScorePercent).toBe(75);
    expect(analytics.avgAccuracyPercent).toBe(90);
    expect(analytics.subjectPerformance[0].weakTopics).toEqual(['Rotational Motion']);
  });

  it('calculates syllabus progress and mistake patterns', () => {
    const subjects: Subject[] = [
      { id: 's1', user_id: 'u1', exam_id: null, name: 'Physics', code: 'PHY', color: '#2563EB', target_hours: 100, sort_order: 0, created_at: '' },
    ];
    const chapters: Chapter[] = [
      { id: 'c1', user_id: 'u1', subject_id: 's1', name: 'Kinematics', status: 'completed', confidence: 4, last_studied_at: null, notes: '', sort_order: 0, created_at: '', updated_at: '' },
      { id: 'c2', user_id: 'u1', subject_id: 's1', name: 'Optics', status: 'in_progress', confidence: 2, last_studied_at: null, notes: '', sort_order: 1, created_at: '', updated_at: '' },
    ];
    const topics: Topic[] = [];
    const syl = calculateSyllabusProgress(subjects, chapters, topics);
    expect(syl.overallPercent).toBe(50);

    const mistakes: Mistake[] = [
      { id: 'm1', user_id: 'u1', question_id: null, subject_id: 's1', chapter_id: 'c2', topic_id: null, source: 'PYQ', question_summary: 'Lens sign', reason: 'conceptual_gap', user_explanation: '', correct_concept: '', retested: true, retest_passed: true, created_at: '', updated_at: '' },
      { id: 'm2', user_id: 'u1', question_id: null, subject_id: 's1', chapter_id: 'c2', topic_id: null, source: 'PYQ', question_summary: 'Mirror formula', reason: 'conceptual_gap', user_explanation: '', correct_concept: '', retested: true, retest_passed: false, created_at: '', updated_at: '' },
    ];
    const mp = calculateMistakePatterns(mistakes);
    expect(mp.topReason).toBe('conceptual_gap');
    expect(mp.retestPassRate).toBe(50);
  });

  it('calculates project progress, task recurrence, and duplicate detection', () => {
    const project: Project = {
      id: 'p1',
      user_id: 'u1',
      name: 'LeadSense',
      description: '',
      category: 'SaaS',
      status: 'active',
      deadline: null,
      color: '#2563EB',
      risks_blockers: '',
      decisions_log: '',
      created_at: '',
      updated_at: '',
    };
    const milestones: Milestone[] = [
      { id: 'm1', user_id: 'u1', goal_id: null, project_id: 'p1', title: 'MVP', description: '', due_date: null, completed: true, completed_at: null, sort_order: 0, created_at: '' },
      { id: 'm2', user_id: 'u1', goal_id: null, project_id: 'p1', title: 'Beta', description: '', due_date: null, completed: false, completed_at: null, sort_order: 1, created_at: '' },
    ];
    const tasks: Task[] = [
      { id: 't1', user_id: 'u1', title: 'Ship landing page', description: '', status: 'done', priority: 'high', due_date: '2026-12-09', start_date: null, is_top_three: true, project_id: 'p1', goal_id: null, subject_id: null, chapter_id: null, topic_id: null, recurrence: 'none', reminder_at: null, estimated_minutes: 60, actual_minutes: null, completed_at: null, created_at: '', updated_at: '' },
      { id: 't2', user_id: 'u1', title: 'Add Stripe', description: '', status: 'todo', priority: 'medium', due_date: '2026-12-10', start_date: null, is_top_three: false, project_id: 'p1', goal_id: null, subject_id: null, chapter_id: null, topic_id: null, recurrence: 'none', reminder_at: null, estimated_minutes: 90, actual_minutes: null, completed_at: null, created_at: '', updated_at: '' },
    ];

    expect(calculateProjectProgress(project, milestones, tasks).percent).toBe(50);
    expect(calculateNextRecurrenceDate('2026-12-09', 'weekly', '2026-12-09')).toBe('2026-12-16');
    expect(findDuplicateTask(tasks, '  add stripe ', '2026-12-10')?.id).toBe('t2');
    expect(findDuplicateTask(tasks, 'Ship landing page', '2026-12-09')).toBeUndefined(); // done tasks don't block
  });

  it('calculates monthly finance summary and currency formatting precisely', () => {
    const txs: Transaction[] = [
      { id: '1', user_id: 'u1', type: 'income', amount: 50000.5, currency: 'INR', category: 'Client', description: 'Retainer', transaction_date: '2026-12-02', project_id: 'p1', is_business: true, created_at: '' },
      { id: '2', user_id: 'u1', type: 'expense', amount: 12000.25, currency: 'INR', category: 'Infra', description: 'Cloud', transaction_date: '2026-12-05', project_id: 'p1', is_business: true, created_at: '' },
      { id: '3', user_id: 'u1', type: 'expense', amount: 3000, currency: 'INR', category: 'Food', description: 'Groceries', transaction_date: '2026-12-06', project_id: null, is_business: false, created_at: '' },
      { id: '4', user_id: 'u1', type: 'savings', amount: 10000, currency: 'INR', category: 'Emergency', description: 'Transfer', transaction_date: '2026-12-07', project_id: null, is_business: false, created_at: '' },
    ];
    const summary = calculateFinanceSummary(
      txs,
      [{ id: 'b1', user_id: 'u1', month: '2026-12', category: 'Overall', limit_amount: 30000, currency: 'INR', created_at: '' }],
      '2026-12'
    );

    expect(summary.income).toBe(50000.5);
    expect(summary.expense).toBe(15000.25);
    expect(summary.savings).toBe(10000);
    expect(summary.netCashflow).toBe(35000.25);
    expect(summary.businessRevenue).toBe(50000.5);
    expect(summary.budgetUtilizationPercent).toBe(50);
    expect(formatCurrency(1500, 'INR')).toContain('1,500');
  });
});
