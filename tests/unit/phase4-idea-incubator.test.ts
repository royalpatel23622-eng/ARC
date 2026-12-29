import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  assessFounderWorkload,
  buildProjectConversionPreview,
  canTransitionIdeaStage,
  evaluateIdea,
  extractIdeaDraftFromText,
} from '@/lib/domain/idea-incubator';
import {
  isBlockedIpAddress,
  validateIntegrationUrl,
} from '@/lib/integrations/ssrf-guard';
import type { Project, StartupIdea, Task } from '@/lib/types';

function makeIdea(overrides: Partial<StartupIdea> = {}): StartupIdea {
  return {
    id: 'idea-1',
    user_id: 'u1',
    title: 'Founder Customer Match',
    original_idea: 'ARC, save an idea about a platform that connects startup founders with early customers.',
    summary: 'Connects founders with early customers for fast feedback.',
    category: 'SaaS / Tech',
    stage: 'captured',
    problem_statement: '',
    proposed_solution: '',
    target_audience: '',
    market_research: '',
    competitor_analysis: '',
    unique_value_prop: '',
    business_model: '',
    technical_requirements: '',
    estimated_resources: '',
    estimated_cost: null,
    estimated_hours: null,
    risks_assumptions: '',
    mvp_scope: '',
    experiments: [],
    feedback: [],
    decision_history: [],
    evaluation_weights: null,
    score_overrides: null,
    linked_task_ids: [],
    linked_document_urls: [],
    converted_project_id: null,
    priority_override: null,
    capture_source: 'manual',
    created_at: '2026-12-27T00:00:00.000Z',
    updated_at: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

describe('ARC 2.0 Phase 4 — Idea Incubator & SSRF Hardening', () => {
  it('extracts structured idea fields while preserving exact original input', () => {
    const raw = 'ARC, save an idea about a platform that connects startup founders with early customers.';
    const draft = extractIdeaDraftFromText(raw);
    expect(draft.original_idea).toBe(raw);
    expect(draft.category).toBe('SaaS / Tech');
    expect(draft.title.toLowerCase()).toContain('platform');
  });

  it('enforces safe idea lifecycle transitions', () => {
    expect(canTransitionIdeaStage('captured', 'research')).toBe(true);
    expect(canTransitionIdeaStage('validation', 'ready_to_build')).toBe(true);
    expect(canTransitionIdeaStage('converted', 'captured')).toBe(false);
    expect(canTransitionIdeaStage('converted', 'archived')).toBe(true);
  });

  it('evaluates incomplete vs evidence-backed ideas honestly with missing-field reporting and overrides', () => {
    const sparse = evaluateIdea(makeIdea());
    expect(sparse.confidenceLevel).toBe('low');
    expect(sparse.missingFields.length).toBeGreaterThanOrEqual(5);
    expect(sparse.disclaimer).toMatch(/NOT a probability/i);

    const rich = evaluateIdea(
      makeIdea({
        problem_statement: 'Early-stage founders waste 4-6 weeks hunting for their first 10 design partners across cold DMs.',
        market_research: 'Interviewed 12 indie founders on Discord and local meetups; 9 reported cold outreach fatigue as top blocker.',
        proposed_solution: 'Opt-in matching queue pairing verified builders with beta testers.',
        technical_requirements: 'Next.js, Supabase RLS, email digest, simple scoring API.',
        unique_value_prop: 'Double opt-in matching with guaranteed feedback completion SLA.',
        business_model: 'Freemium listing; $19/mo priority matching tier.',
        estimated_cost: 0,
        estimated_hours: 35,
        experiments: [
          {
            id: 'e1',
            type: 'interview',
            title: '10 founder interviews',
            hypothesis: 'Founders will pay for verified beta testers',
            success_criteria: '6/10 express willingness to try',
            deadline: '2027-01-05',
            findings: '8/10 signed up',
            outcome: 'validated',
            linked_task_id: null,
            created_at: '2026-12-27T00:00:00.000Z',
          },
        ],
        feedback: [
          { id: 'f1', source: 'Aarav', quote: 'Would use this today', sentiment: 'positive', created_at: '2026-12-27T00:00:00.000Z' },
        ],
      })
    );
    expect(rich.confidenceLevel).toBe('high');
    expect(rich.overallScore).toBeGreaterThanOrEqual(70);

    const overridden = evaluateIdea(makeIdea({ score_overrides: { problemSeverity: 10 } }));
    expect(overridden.factors.find((f) => f.key === 'problemSeverity')?.source).toBe('override');
    expect(overridden.factors.find((f) => f.key === 'problemSeverity')?.score).toBe(10);
  });

  it('assesses founder workload and recommends parking when overloaded', () => {
    const projects: Project[] = [
      { id: 'p1', user_id: 'u1', name: 'A', description: '', category: 'SaaS', status: 'active', deadline: null, color: '#FF6D1F', risks_blockers: 'Auth bug', decisions_log: '', created_at: '', updated_at: '' },
      { id: 'p2', user_id: 'u1', name: 'B', description: '', category: 'SaaS', status: 'active', deadline: null, color: '#FF6D1F', risks_blockers: '', decisions_log: '', created_at: '', updated_at: '' },
      { id: 'p3', user_id: 'u1', name: 'C', description: '', category: 'Content', status: 'active', deadline: null, color: '#FF6D1F', risks_blockers: '', decisions_log: '', created_at: '', updated_at: '' },
    ];
    const tasks: Task[] = [
      { id: 't1', user_id: 'u1', title: 'Overdue 1', description: '', status: 'todo', priority: 'urgent', due_date: '2026-12-20', start_date: null, is_top_three: false, project_id: 'p1', goal_id: null, subject_id: null, chapter_id: null, topic_id: null, recurrence: 'none', reminder_at: null, estimated_minutes: 60, actual_minutes: null, completed_at: null, created_at: '', updated_at: '' },
      { id: 't2', user_id: 'u1', title: 'Overdue 2', description: '', status: 'todo', priority: 'high', due_date: '2026-12-21', start_date: null, is_top_three: false, project_id: 'p1', goal_id: null, subject_id: null, chapter_id: null, topic_id: null, recurrence: 'none', reminder_at: null, estimated_minutes: 60, actual_minutes: null, completed_at: null, created_at: '', updated_at: '' },
    ];
    const overloaded = assessFounderWorkload({
      projects,
      tasks,
      contentItems: [],
      dailyStudyGoalMinutes: 420,
      todayStr: '2026-12-27',
    });
    expect(overloaded.level).toBe('overloaded');
    expect(overloaded.recommendation).toBe('park_for_now');

    const light = assessFounderWorkload({
      projects: [],
      tasks: [],
      contentItems: [],
      dailyStudyGoalMinutes: 60,
      todayStr: '2026-12-27',
    });
    expect(light.level).toBe('light');
    expect(light.recommendation).toBe('ready');
  });

  it('builds project conversion preview and enforces strict user isolation in LocalRepository', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-ideas-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));

    const created = await repo.insert('startup_ideas', 'user-1', makeIdea({ mvp_scope: '- Landing page\n- Waitlist form' }));
    expect((await repo.list('startup_ideas', 'user-1')).length).toBe(1);
    expect((await repo.list('startup_ideas', 'user-2')).length).toBe(0);

    const preview = buildProjectConversionPreview(created);
    expect(preview.suggestedTemplate).toBe('saas_startup');
    expect(preview.suggestedTasks).toHaveLength(2);
    expect(preview.suggestedMilestones).toHaveLength(3);
  });

  it('blocks IPv4-mapped IPv6, NAT64, ULA, and link-local SSRF bypasses', () => {
    expect(isBlockedIpAddress('::ffff:169.254.169.254', true)).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1', false)).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1', true)).toBe(false);
    expect(isBlockedIpAddress('::ffff:7f00:0001', false)).toBe(true);
    expect(isBlockedIpAddress('64:ff9b::169.254.169.254', true)).toBe(true);
    expect(isBlockedIpAddress('fd00::1', true)).toBe(true);
    expect(isBlockedIpAddress('fe80::1', true)).toBe(true);
    expect(validateIntegrationUrl('http://[::ffff:169.254.169.254]/latest/').ok).toBe(false);
  });
});
