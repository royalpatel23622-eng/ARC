import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalRepository } from '@/lib/db/local-repository';
import { ProjectIntegrationStore } from '@/lib/integrations/project-integration-store';
import { safeIntegrationFetch } from '@/lib/integrations/ssrf-guard';
import {
  dispatchWorkflowsForTrigger,
  executeWorkflowRule,
  recoverInterruptedWorkflowRuns,
  resumeApprovedWorkflowRun,
} from '@/lib/chief-of-staff/workflow-engine';
import {
  AiBudgetExceededError,
  getUsageDashboardSummary,
  routeAndCompleteModel,
} from '@/models/router';
import type { ModelProviderAdapter } from '@/models/adapters';
import type { ModelProviderId } from '@/models/types';

vi.mock('@/lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/session')>('@/lib/auth/session');
  return {
    ...actual,
    requireApiAuth: vi.fn(async () => ({
      user: { id: 'audit-user-1', email: 'audit@arc.local' },
      errorResponse: null,
    })),
  };
});

vi.mock('@/lib/config', async () => {
  const actual = await vi.importActual<typeof import('@/lib/config')>('@/lib/config');
  return {
    ...actual,
    isSupabaseConfigured: vi.fn(() => false),
  };
});

const mockSignOut = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: {
      signOut: mockSignOut,
    },
  })),
}));

let tmpDir = '';
let prevDataDir: string | undefined;

describe('ARC 2.0 — Independent Audit Corrections (P0/P1/P2 Regression Suite)', () => {
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-audit-'));
    prevDataDir = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    vi.resetModules();
    mockSignOut.mockReset();
  });

  afterEach(async () => {
    if (prevDataDir === undefined) delete process.env.ARC_DATA_DIR;
    else process.env.ARC_DATA_DIR = prevDataDir;
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('P0 #1: safeIntegrationFetch blocks disallowed loopback/metadata and strips credentials on cross-origin redirect', async () => {
    await expect(
      safeIntegrationFetch('http://127.0.0.1:9999/secret', {}, { allowLoopback: false })
    ).rejects.toThrow(/blocked/i);

    await expect(
      safeIntegrationFetch('http://169.254.169.254/latest/meta-data/', {}, { allowLoopback: true })
    ).rejects.toThrow(/blocked/i);

    let receivedHeadersAtTarget: http.IncomingHttpHeaders = {};
    const targetServer = http.createServer((req, res) => {
      receivedHeadersAtTarget = req.headers;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((r) => targetServer.listen(0, '127.0.0.1', () => r()));
    const targetAddr = targetServer.address();
    const targetPort = typeof targetAddr === 'object' && targetAddr ? targetAddr.port : 0;

    const originServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/final` });
      res.end();
    });
    await new Promise<void>((r) => originServer.listen(0, '127.0.0.1', () => r()));
    const originAddr = originServer.address();
    const originPort = typeof originAddr === 'object' && originAddr ? originAddr.port : 0;

    try {
      const res = await safeIntegrationFetch(
        `http://127.0.0.1:${originPort}/start`,
        {
          headers: {
            Authorization: 'Bearer super-secret-token',
            Cookie: 'session=abc',
            apikey: 'sb_secret_key',
            'X-Api-Key': 'another-secret',
            'X-Custom-Safe': 'keep-me',
          },
        },
        { allowLoopback: true }
      );
      expect(res.status).toBe(200);
      expect(receivedHeadersAtTarget.authorization).toBeUndefined();
      expect(receivedHeadersAtTarget.cookie).toBeUndefined();
      expect(receivedHeadersAtTarget.apikey).toBeUndefined();
      expect(receivedHeadersAtTarget['x-api-key']).toBeUndefined();
      expect(receivedHeadersAtTarget['x-custom-safe']).toBe('keep-me');
    } finally {
      await new Promise<void>((r) => originServer.close(() => r()));
      await new Promise<void>((r) => targetServer.close(() => r()));
    }
  });

  it('P0 #3: ProjectIntegrationStore fails closed when ARC_INTEGRATION_ENCRYPTION_KEY is missing', async () => {
    const prevKey = process.env.ARC_INTEGRATION_ENCRYPTION_KEY;
    delete process.env.ARC_INTEGRATION_ENCRYPTION_KEY;
    try {
      const store = new ProjectIntegrationStore(path.join(tmpDir, 'int.json'));
      await expect(
        store.upsert({
          userId: 'u1',
          projectId: 'p1',
          provider: 'github_repo',
          label: 'Repo',
          target: 'owner/repo',
          token: 'ghp_secret',
        })
      ).rejects.toThrow(/ARC_INTEGRATION_ENCRYPTION_KEY/i);
    } finally {
      if (prevKey === undefined) delete process.env.ARC_INTEGRATION_ENCRYPTION_KEY;
      else process.env.ARC_INTEGRATION_ENCRYPTION_KEY = prevKey;
    }
  });

  it('P0 #6: POST /api/auth/logout returns HTTP 502 { ok: false } when Supabase signOut errors or throws', async () => {
    const configMod = await import('@/lib/config');
    vi.mocked(configMod.isSupabaseConfigured).mockReturnValue(true);
    const { POST: logoutPost } = await import('@/app/api/auth/logout/route');

    mockSignOut.mockResolvedValueOnce({ error: { message: 'Supabase unavailable' } });
    const res1 = await logoutPost();
    expect(res1.status).toBe(502);
    const json1 = (await res1.json()) as { ok: boolean; error: string };
    expect(json1.ok).toBe(false);
    expect(json1.error).toContain('Supabase unavailable');

    mockSignOut.mockRejectedValueOnce(new Error('network reset'));
    const res2 = await logoutPost();
    expect(res2.status).toBe(502);
    const json2 = (await res2.json()) as { ok: boolean; error: string };
    expect(json2.ok).toBe(false);
    expect(json2.error).toContain('network reset');

    mockSignOut.mockResolvedValueOnce({ error: null });
    const res3 = await logoutPost();
    expect(res3.status).toBe(200);
    const json3 = (await res3.json()) as { ok: boolean };
    expect(json3.ok).toBe(true);
  });

  it('P0 #7: concurrent idea conversion creates exactly one project and rolls back cleanly on mid-flight error', async () => {
    const { getRepository } = await import('@/lib/db');
    const repo = getRepository();
    const idea = await repo.insert('startup_ideas', 'audit-user-1', {
      title: 'Concurrent Idea',
      original_idea: 'Test idea',
      stage: 'ready_to_build',
      category: 'saas',
      converted_project_id: null,
      decision_history: [],
    });

    const { POST: convertPost } = await import('@/app/api/ideas/[id]/convert/route');
    const mkReq = () =>
      new Request(`http://localhost/api/ideas/${idea.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ createMilestones: true, createTasks: true }),
      });

    const [r1, r2] = await Promise.all([
      convertPost(mkReq(), { params: Promise.resolve({ id: idea.id }) }),
      convertPost(mkReq(), { params: Promise.resolve({ id: idea.id }) }),
    ]);
    const j1 = (await r1.json()) as { duplicate: boolean };
    const j2 = (await r2.json()) as { duplicate: boolean };
    expect([j1.duplicate, j2.duplicate].filter((d) => !d)).toHaveLength(1);
    expect([j1.duplicate, j2.duplicate].filter((d) => d)).toHaveLength(1);
    const projectsAfter = await repo.list('projects', 'audit-user-1');
    expect(projectsAfter).toHaveLength(1);

    // Simulated mid-flight insert failure rolls back project & restores idea stage
    const idea2 = await repo.insert('startup_ideas', 'audit-user-1', {
      title: 'Rollback Idea',
      original_idea: 'Should roll back',
      stage: 'evaluation',
      category: 'saas',
      converted_project_id: null,
      decision_history: [],
    });
    const origInsertMany = repo.insertMany.bind(repo);
    const spy = vi.spyOn(repo, 'insertMany').mockImplementation(async (tbl, uid, rows) => {
      if (tbl === 'milestones') throw new Error('Simulated milestone failure');
      return origInsertMany(tbl, uid, rows);
    });
    const resFail = await convertPost(
      new Request(`http://localhost/api/ideas/${idea2.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ createMilestones: true, createTasks: true }),
      }),
      { params: Promise.resolve({ id: idea2.id }) }
    );
    spy.mockRestore();
    expect(resFail.status).toBe(500);
    const projectsAfterRollback = await repo.list('projects', 'audit-user-1');
    expect(projectsAfterRollback).toHaveLength(1); // Only the first idea's project exists
    const reloadedIdea2 = await repo.getById('startup_ideas', 'audit-user-1', idea2.id);
    expect(reloadedIdea2?.stage).toBe('evaluation');
    expect(reloadedIdea2?.converted_project_id).toBeNull();
  });

  it('P1 #8/#9/#10/#11: workflow approval lifecycle, real artifacts, auto-dispatch dedupe, honest skip & restart recovery', async () => {
    const repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
    const approvalRule = await repo.insert('automation_rules', 'audit-user-1', {
      name: 'Suggest Issue Task',
      trigger_type: 'conditional',
      cron_expression: '',
      condition_summary: 'On new_github_issue',
      command_template: 'Triage new GitHub issue',
      execution_scope: {
        workflow_trigger: 'new_github_issue',
        workflow_action: 'suggest_task',
        cooldown_minutes: 0,
      },
      require_approval: true,
      enabled: true,
      max_retries: 1,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });

    // Auto-dispatch creates awaiting_approval run + real ARC Guard approval record
    const dispatched = await dispatchWorkflowsForTrigger(repo, {
      userId: 'audit-user-1',
      trigger: 'new_github_issue',
      eventId: 'gh-issue-101',
      timeZone: 'UTC',
    });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].status).toBe('awaiting_approval');

    // Duplicate eventId is ignored
    const dispatchedDup = await dispatchWorkflowsForTrigger(repo, {
      userId: 'audit-user-1',
      trigger: 'new_github_issue',
      eventId: 'gh-issue-101',
      timeZone: 'UTC',
    });
    expect(dispatchedDup[0].status).toBe('awaiting_approval');
    const allRuns = await repo.list('workflow_runs', 'audit-user-1');
    expect(allRuns).toHaveLength(1);

    const run = allRuns[0];
    const approvals = await repo.list('agent_approvals', 'audit-user-1');
    expect(approvals).toHaveLength(1);
    expect(approvals[0].status).toBe('pending');

    // Resume rejected before approval
    const beforeApprove = await resumeApprovedWorkflowRun(repo, {
      userId: 'audit-user-1',
      runId: run.id,
      timeZone: 'UTC',
    });
    expect(beforeApprove.ok).toBe(false);

    // Approve & resume -> creates actual task
    await repo.update('agent_approvals', 'audit-user-1', approvals[0].id, { status: 'approved' });
    const afterApprove = await resumeApprovedWorkflowRun(repo, {
      userId: 'audit-user-1',
      runId: run.id,
      timeZone: 'UTC',
    });
    expect(afterApprove.ok).toBe(true);
    expect(afterApprove.run?.status).toBe('completed');
    const tasks = await repo.list('tasks', 'audit-user-1');
    expect(tasks.some((t) => t.title === 'Triage new GitHub issue')).toBe(true);

    // generate_founder_report creates real note artifact
    const reportRule = await repo.insert('automation_rules', 'audit-user-1', {
      name: 'Weekly Founder Report',
      trigger_type: 'schedule',
      cron_expression: '0 9 * * 1',
      condition_summary: 'Weekly',
      command_template: 'Founder report',
      execution_scope: {
        workflow_trigger: 'weekly_schedule',
        workflow_action: 'generate_founder_report',
        cooldown_minutes: 0,
      },
      require_approval: false,
      enabled: true,
      max_retries: 0,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });
    const repRes = await executeWorkflowRule(repo, {
      userId: 'audit-user-1',
      rule: reportRule,
      idempotencyKey: `rep-${crypto.randomUUID()}`,
      timeZone: 'UTC',
    });
    expect(repRes.run?.status).toBe('completed');
    const notes = await repo.list('notes', 'audit-user-1');
    expect(notes.some((n) => n.title.startsWith('Founder Report ('))).toBe(true);

    // Unknown action reports honest not_implemented skip
    const unknownRule = await repo.insert('automation_rules', 'audit-user-1', {
      name: 'Unknown Action',
      trigger_type: 'conditional',
      cron_expression: '',
      condition_summary: 'Manual',
      command_template: 'Nope',
      execution_scope: {
        workflow_trigger: 'manual',
        workflow_action: 'nonexistent_action' as 'create_insight',
        cooldown_minutes: 0,
      },
      require_approval: false,
      enabled: true,
      max_retries: 0,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });
    const unkRes = await executeWorkflowRule(repo, {
      userId: 'audit-user-1',
      rule: unknownRule,
      idempotencyKey: `unk-${crypto.randomUUID()}`,
      timeZone: 'UTC',
    });
    expect(unkRes.skipped).toBe(true);
    expect(unkRes.reason).toMatch(/not implemented/i);

    // Restart recovery marks stale running run as failed
    await repo.insert('workflow_runs', 'audit-user-1', {
      rule_id: approvalRule.id,
      rule_name: 'Stale Run',
      trigger_type: 'manual',
      idempotency_key: 'stale-1',
      status: 'running',
      attempts: 1,
      max_retries: 0,
      summary: 'running',
      error_message: null,
      output: {},
      started_at: new Date(Date.now() - 30 * 60_000).toISOString(),
      completed_at: null,
    });
    const recovered = await recoverInterruptedWorkflowRuns(repo, 'audit-user-1', 10);
    expect(recovered).toBe(1);
  });

  it('P0 #5 & P1 #12: productivity ingestion enforces aggregate-only, retention, exclusions, local_only & dedupe', async () => {
    const { getRepository } = await import('@/lib/db');
    const repo = getRepository();
    const { createDefaultTrackingSettings } = await import('@/lib/domain/productivity-intelligence');
    await repo.insert('activity_tracking_settings', 'audit-user-1', {
      ...createDefaultTrackingSettings('audit-user-1'),
      tracking_enabled: true,
      paused: false,
      excluded_apps: ['Spotify'],
      retention_days: 7,
      local_only: false,
      sync_aggregates_only: true,
      project_rules: [],
    });

    const { POST: prodPost } = await import('@/app/api/productivity/route');
    const recentStart = new Date(Date.now() - 15 * 60_000).toISOString();
    const recentEnd = new Date(Date.now() - 5 * 60_000).toISOString();
    const staleStart = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const staleEnd = new Date(Date.now() - 20 * 86_400_000 + 600_000).toISOString();

    const batchBody = {
      action: 'ingest_batch',
      events: [
        {
          app_name: 'VS Code',
          window_label: 'secret-client-file.ts',
          repo_path_hint: 'C:/private/repo',
          started_at: recentStart,
          ended_at: recentEnd,
          duration_seconds: 600,
        },
        {
          app_name: 'Spotify',
          window_label: 'Music',
          started_at: recentStart,
          ended_at: recentEnd,
          duration_seconds: 600,
        },
        {
          app_name: 'VS Code',
          window_label: 'Old session',
          started_at: staleStart,
          ended_at: staleEnd,
          duration_seconds: 600,
        },
      ],
    };

    const r1 = await prodPost(
      new Request('http://localhost/api/productivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batchBody),
      })
    );
    const j1 = (await r1.json()) as { acceptedCount: number; rejectedCount: number };
    expect(j1.acceptedCount).toBe(1);
    expect(j1.rejectedCount).toBe(2);

    const saved = await repo.list('activity_events', 'audit-user-1');
    expect(saved).toHaveLength(1);
    expect(saved[0].sanitized_label).not.toContain('secret-client-file');
    expect(saved[0].sanitized_label).toBe('Aggregated activity block');
    expect(saved[0].repo_path_hint).toBeNull();

    // Duplicate retry skipped
    const r2 = await prodPost(
      new Request('http://localhost/api/productivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batchBody),
      })
    );
    const j2 = (await r2.json()) as { acceptedCount: number; rejectedCount: number };
    expect(j2.acceptedCount).toBe(0);
    expect(j2.rejectedCount).toBe(3);

    // Local-only mode blocks server ingestion
    const [settingsRec] = await repo.list('activity_tracking_settings', 'audit-user-1');
    await repo.update('activity_tracking_settings', 'audit-user-1', settingsRec.id, {
      local_only: true,
    });
    const rLocal = await prodPost(
      new Request('http://localhost/api/productivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batchBody),
      })
    );
    expect(rLocal.status).toBe(403);
  });

  it('P1 #13: apply_daily_plan requires approved: true and updates scheduled task times', async () => {
    const { getRepository } = await import('@/lib/db');
    const repo = getRepository();
    const task = await repo.insert('tasks', 'audit-user-1', {
      title: 'Deep Work Block',
      description: '',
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
      estimated_minutes: 60,
      actual_minutes: 0,
      completed_at: null,
    });

    const { POST: cosPost } = await import('@/app/api/chief-of-staff/route');
    const denied = await cosPost(
      new Request('http://localhost/api/chief-of-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_daily_plan',
          approved: false,
          date: '2026-12-28',
          blocks: [{ taskId: task.id, startMinute: 540, endMinute: 600 }],
        }),
      })
    );
    expect(denied.status).toBe(400);

    const ok = await cosPost(
      new Request('http://localhost/api/chief-of-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_daily_plan',
          approved: true,
          date: '2026-12-28',
          blocks: [{ taskId: task.id, startMinute: 540, endMinute: 600 }],
        }),
      })
    );
    expect(ok.status).toBe(200);
    const updated = await repo.getById('tasks', 'audit-user-1', task.id);
    expect(updated?.due_date).toBe('2026-12-28');
    expect(updated?.start_time).toBe('09:00');
    expect(updated?.end_time).toBe('10:00');
  });

  it('P2 #14 & #15: LocalRepository pagination pushdown and user-scoped persisted AI budget enforcement', async () => {
    const repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
    for (let i = 1; i <= 5; i++) {
      await repo.insert('notes', 'audit-user-1', {
        title: `Note ${i}`,
        content: '',
        record_type: 'general',
        folder: 'General',
        tags: [],
        is_pinned: false,
        url: '',
        project_id: null,
        contact_id: null,
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
      });
    }
    const page = await repo.list('notes', 'audit-user-1', { orderBy: 'title', ascending: true, offset: 1, limit: 2 });
    expect(page.map((n) => n.title)).toEqual(['Note 2', 'Note 3']);
    expect(await repo.count('notes', 'audit-user-1')).toBe(5);
    expect(await repo.count('notes', 'other-user')).toBe(0);

    // User-scoped AI usage & budget enforcement
    const fakeAdapter: ModelProviderAdapter = {
      id: 'ollama',
      isConfigured: () => true,
      healthCheck: async () => ({
        provider: 'ollama',
        displayName: 'Fake Local',
        configured: true,
        isLocal: true,
        healthy: true,
        statusNote: 'ok',
        defaultModel: 'local-test',
        checkedAt: new Date().toISOString(),
      }),
      complete: async (model) => ({
        provider: 'ollama',
        model,
        content: 'hello',
        latencyMs: 5,
        fallbackUsed: false,
        usage: { promptTokens: 50, completionTokens: 50, totalTokens: 100, estimatedCostUsd: 0 },
      }),
    };
    const adapters = {
      ollama: fakeAdapter,
    } as Record<ModelProviderId, ModelProviderAdapter>;

    await routeAndCompleteModel(
      {
        messages: [{ role: 'user', content: 'hi' }],
        complexity: 'simple',
        privacyMode: 'local_only',
        preferredProvider: 'ollama',
        preferredModel: 'local-test',
        strictProvider: true,
        requireJson: false,
        temperature: 0,
        maxTokens: 100,
        timeoutMs: 5000,
      },
      { adapters, userId: 'user-budget-a', dailyBudget: { maxRequests: 1, maxTokens: 500 } }
    );

    expect(getUsageDashboardSummary('user-budget-a').totalRequests).toBe(1);
    expect(getUsageDashboardSummary('user-budget-b').totalRequests).toBe(0);

    await expect(
      routeAndCompleteModel(
        {
          messages: [{ role: 'user', content: 'hi again' }],
          complexity: 'simple',
          privacyMode: 'local_only',
          preferredProvider: 'ollama',
          preferredModel: 'local-test',
          strictProvider: true,
          requireJson: false,
          temperature: 0,
          maxTokens: 100,
          timeoutMs: 5000,
        },
        { adapters, userId: 'user-budget-a', dailyBudget: { maxRequests: 1, maxTokens: 500 } }
      )
    ).rejects.toThrow(AiBudgetExceededError);

    const persistedRaw = await fs.readFile(path.join(tmpDir, 'ai-usage.json'), 'utf8');
    expect(persistedRaw).toContain('user-budget-a');
  });
});
