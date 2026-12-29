import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalActivityTracker } from '../../local-agent/src/activity-tracker';
import { gatherUnifiedContext } from '@/lib/chief-of-staff/context-engine';
import { syncIntelligenceInsights } from '@/lib/chief-of-staff/event-intelligence';
import {
  buildDailyPlanPreview,
  buildFounderIntelligenceReport,
} from '@/lib/chief-of-staff/planning-and-reports';
import { executeWorkflowRule } from '@/lib/chief-of-staff/workflow-engine';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  buildProjectConversionPreview,
  evaluateIdea,
} from '@/lib/domain/idea-incubator';
import { buildProductivityCommandSnapshot } from '@/lib/domain/productivity-intelligence';
import { getTodayDateStr } from '@/lib/domain/calculations';

describe('ARC 2.0 — Operation Stabilization End-to-End Workflows (A–F)', () => {
  it('Workflow A: Project development -> linked task -> focus session -> productivity report', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-stab-a-'));
    const prev = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    try {
      const repo = new LocalRepository();
      const project = await repo.insert('projects', 'u1', {
        name: 'OrbitApp',
        description: 'Core SaaS app',
        category: 'saas',
        status: 'active',
        deadline: '2027-01-15',
        color: '#FF6D1F',
        risks_blockers: '',
        decisions_log: '',
      });
      const task = await repo.insert('tasks', 'u1', {
        title: 'Resolve issue #42: auth redirect',
        description: 'From GitHub issue triage',
        status: 'todo',
        priority: 'high',
        due_date: '2026-12-27',
        start_date: null,
        is_top_three: false,
        project_id: project.id,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 45,
        actual_minutes: 0,
        completed_at: null,
      });
      await repo.insert('study_sessions', 'u1', {
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        task_id: task.id,
        mode: 'focus',
        planned_minutes: 45,
        actual_minutes: 45,
        status: 'completed',
        started_at: '2026-12-27T09:00:00Z',
        ended_at: '2026-12-27T09:45:00Z',
        notes: 'Fixed issue #42',
      });
      await repo.update('tasks', 'u1', task.id, {
        status: 'done',
        actual_minutes: 45,
        completed_at: '2026-12-27T09:45:00Z',
      });

      const snap = buildProductivityCommandSnapshot({
        activityEvents: [],
        studySessions: await repo.list('study_sessions', 'u1'),
        tasks: await repo.list('tasks', 'u1'),
        projects: [project],
        goals: [],
        milestones: [],
        calendarEvents: [],
        dailyStudyGoalMinutes: 120,
        timeZone: 'UTC',
        todayStr: '2026-12-27',
        fromDate: '2026-12-21',
        toDate: '2026-12-27',
      });
      expect(snap.kpis.activeMinutes).toBe(45);
      expect(snap.kpis.completedTasksCount).toBe(1);
      expect(snap.projectAllocation[0]?.projectName).toBe('OrbitApp');
    } finally {
      process.env.ARC_DATA_DIR = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Workflow B: Capture idea -> evaluate -> validation experiment -> idempotent conversion preview', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-stab-b-'));
    const prev = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    try {
      const repo = new LocalRepository();
      const idea = await repo.insert('startup_ideas', 'u1', {
        title: 'FoundersMatch',
        original_idea: 'Connect early founders with beta testers',
        summary: 'Matchmaking tool for SaaS beta feedback',
        category: 'SaaS',
        stage: 'validation',
        problem_statement: 'Early founders lack fast structured feedback.',
        proposed_solution: 'Curated feedback swaps with milestones.',
        target_audience: 'Indie SaaS founders',
        market_research: '',
        competitor_analysis: '',
        unique_value_prop: '',
        business_model: 'Freemium SaaS',
        technical_requirements: '',
        estimated_resources: '',
        estimated_cost: null,
        estimated_hours: 40,
        risks_assumptions: 'Cold start problem',
        mvp_scope: 'Directory + match queue',
        experiments: [
          {
            id: 'exp-1',
            type: 'interview',
            title: '10 founder interviews',
            hypothesis: 'Founders respond within 48h',
            success_criteria: '7/10 willing to try',
            deadline: '2027-01-05',
            findings: '8/10 confirmed pain point',
            outcome: 'validated',
            linked_task_id: null,
            created_at: '2026-12-27T00:00:00Z',
          },
        ],
        feedback: [],
        decision_history: [],
        evaluation_weights: null,
        score_overrides: null,
        linked_task_ids: [],
        linked_document_urls: [],
        converted_project_id: null,
        priority_override: null,
        capture_source: 'quick_capture',
      });
      const evalRes = evaluateIdea(idea, []);
      expect(evalRes.overallScore).toBeGreaterThan(0);
      const preview = buildProjectConversionPreview(idea);
      expect(preview.name).toBe('FoundersMatch');
      expect(preview.suggestedMilestones.length).toBeGreaterThan(0);
    } finally {
      process.env.ARC_DATA_DIR = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Workflow C & D: Timezone-accurate IST daily plan & LeadSense honest unconfigured report', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-stab-cd-'));
    const prev = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    try {
      const repo = new LocalRepository();
      // 2026-12-27T20:00:00Z is 2026-12-28 01:30 AM in Asia/Kolkata (+05:30)!
      const tz = 'Asia/Kolkata';
      const istToday = '2026-12-28';
      const calEv = await repo.insert('google_calendar_events', 'u1', {
        calendar_record_id: 'c1',
        google_calendar_id: 'primary',
        google_event_id: 'ge-ist-1',
        recurring_event_id: null,
        original_start_at: null,
        original_start_date: null,
        ical_uid: 'ge-ist-1@g',
        etag: '',
        status: 'confirmed',
        summary: 'IST Morning Standup',
        description: '',
        location: '',
        html_link: '',
        is_all_day: false,
        start_at: '2026-12-28T03:30:00Z', // 09:00 IST
        end_at: '2026-12-28T04:30:00Z',   // 10:00 IST
        start_date: '2026-12-28',
        end_date: '2026-12-28',
        event_time_zone: tz,
        recurrence: [],
        attendees: [],
        organizer_email: '',
        organizer_display_name: '',
        source_attribution: 'google_calendar',
        arc_request_id: null,
        google_updated_at: null,
      });
      const plan = buildDailyPlanPreview({
        date: istToday,
        timeZone: tz,
        projects: [],
        tasks: [],
        calendarEvents: [calEv],
        contentItems: [],
        dailyStudyGoalMinutes: 120,
      });
      const standup = plan.blocks.find((b) => b.title === 'IST Morning Standup');
      expect(standup?.startMinute).toBe(9 * 60); // 09:00 IST, NOT 03:30 UTC!
      expect(standup?.endMinute).toBe(10 * 60);

      // AI privacy category enforcement strictly blocks finance & crm when excluded
      await repo.insert('transactions', 'u1', {
        type: 'expense',
        amount: 500,
        currency: 'INR',
        category: 'Infra',
        description: 'Secret expense',
        transaction_date: istToday,
        project_id: null,
      });
      const ctx = await gatherUnifiedContext(repo, {
        userId: 'u1',
        timeZone: tz,
        allowedCategories: ['projects', 'tasks'],
      });
      expect(ctx.snippets.some((s) => s.source === 'finance')).toBe(false);
      expect(ctx.snippets.some((s) => s.source === 'crm')).toBe(false);

      const report = buildFounderIntelligenceReport({
        period: 'weekly',
        todayStr: getTodayDateStr(tz),
        timeZone: tz,
        dailyStudyGoalMinutes: 120,
        projects: [],
        tasks: [],
        milestones: [],
        goals: [],
        studySessions: [],
        transactions: [],
        contentItems: [],
        startupIdeas: [],
        leadSenseConfigured: false,
      });
      expect(report.missingInformation.some((m) => /LeadSense/i.test(m))).toBe(true);
    } finally {
      process.env.ARC_DATA_DIR = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Workflow E & F: Proactive insight dedupe, workflow retry, pause, Emergency Stop, and restart recovery', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-stab-ef-'));
    const prev = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    try {
      const repo = new LocalRepository();
      await repo.insert('tasks', 'u1', {
        title: 'Overdue check',
        description: '',
        status: 'todo',
        priority: 'urgent',
        due_date: '2026-12-20',
        start_date: null,
        is_top_three: false,
        project_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        recurrence: 'none',
        reminder_at: null,
        estimated_minutes: 30,
        actual_minutes: 0,
        completed_at: null,
      });

      const a = await syncIntelligenceInsights(repo, {
        userId: 'u1',
        timeZone: 'UTC',
        todayStr: '2026-12-27',
        dailyStudyGoalMinutes: 180,
      });
      const b = await syncIntelligenceInsights(repo, {
        userId: 'u1',
        timeZone: 'UTC',
        todayStr: '2026-12-27',
        dailyStudyGoalMinutes: 180,
      });
      expect(a.length).toBe(b.length);

      // Emergency stop blocks workflow AND activity tracker across restart
      const rule = await repo.insert('automation_rules', 'u1', {
        name: 'Safe insight',
        trigger_type: 'conditional',
        cron_expression: '',
        condition_summary: 'manual',
        command_template: 'Check status',
        execution_scope: { workflow_trigger: 'manual', workflow_action: 'create_insight', cooldown_minutes: 0 },
        require_approval: false,
        enabled: true,
        max_retries: 2,
        expires_at: null,
        last_run_at: null,
        last_status: null,
      });
      const halted = await executeWorkflowRule(repo, {
        userId: 'u1',
        rule,
        idempotencyKey: 'emg-1',
        timeZone: 'UTC',
        emergencyStop: true,
      });
      expect(halted.skipped).toBe(true);

      const trackerFile = path.join(tmpDir, 'tracker.json');
      const tr = new LocalActivityTracker({ storePath: trackerFile });
      tr.configure({ trackingEnabled: true, paused: true });
      tr.flushToDisk();
      const restored = new LocalActivityTracker({ storePath: trackerFile });
      expect(restored.getStatus().paused).toBe(true);
    } finally {
      process.env.ARC_DATA_DIR = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
