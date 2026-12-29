import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalActivityTracker } from '../../local-agent/src/activity-tracker';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import {
  dispatchWorkflowsForTrigger,
  executeWorkflowRule,
  resumeApprovedWorkflowRun,
} from '@/lib/chief-of-staff/workflow-engine';
import { syncIntelligenceInsights } from '@/lib/chief-of-staff/event-intelligence';
import { createDefaultTrackingSettings } from '@/lib/domain/productivity-intelligence';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  assertUserAiBudget,
  AiBudgetExceededError,
  recordModelUsageMetric,
} from '@/models/router';

let currentUserId = 'beta-user-1';
vi.mock('@/lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/session')>('@/lib/auth/session');
  return {
    ...actual,
    requireApiAuth: vi.fn(async () => ({
      user: { id: currentUserId, email: `${currentUserId}@arc.local` },
      errorResponse: null,
    })),
  };
});

let tmpDir = '';
let prevDataDir: string | undefined;
let prevOwner: string | undefined;
let prevPort: string | undefined;
let prevToken: string | undefined;
let prevReqLimit: string | undefined;
let prevGroqKey: string | undefined;

describe('ARC 2.0 Beta Safety & Accuracy Patch (Route-Handler & Path Regression)', () => {
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-beta-patch-'));
    prevDataDir = process.env.ARC_DATA_DIR;
    prevOwner = process.env.ARC_LOCAL_AGENT_OWNER_ID;
    prevPort = process.env.ARC_LOCAL_AGENT_PORT;
    prevToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    prevReqLimit = process.env.ARC_AI_DAILY_REQUEST_LIMIT;
    prevGroqKey = process.env.GROQ_API_KEY;
    process.env.ARC_DATA_DIR = tmpDir;
    currentUserId = 'beta-user-1';
    vi.resetModules();
  });

  afterEach(async () => {
    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore('ARC_DATA_DIR', prevDataDir);
    restore('ARC_LOCAL_AGENT_OWNER_ID', prevOwner);
    restore('ARC_LOCAL_AGENT_PORT', prevPort);
    restore('ARC_LOCAL_AGENT_TOKEN', prevToken);
    restore('ARC_AI_DAILY_REQUEST_LIMIT', prevReqLimit);
    restore('GROQ_API_KEY', prevGroqKey);
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. enforces persisted Emergency Stop, prevents concurrent approval resumes, and rejects stale/disabled/modified rules', async () => {
    const repo = new LocalRepository(path.join(tmpDir, 'arc-store.json'));
    const rule = await repo.insert('automation_rules', 'beta-user-1', {
      name: 'Issue Triage',
      trigger_type: 'conditional',
      cron_expression: '',
      condition_summary: 'On new_github_issue',
      command_template: 'Original template',
      execution_scope: {
        workflow_trigger: 'new_github_issue',
        workflow_action: 'suggest_task',
        cooldown_minutes: 0,
      },
      require_approval: true,
      enabled: true,
      max_retries: 0,
      expires_at: null,
      last_run_at: null,
      last_status: null,
    });

    // Persisted Emergency Stop blocks automatic dispatch & execution even when caller omits emergencyStop flag
    await repo.insert('agent_preferences', 'beta-user-1', {
      emergency_stop: true,
      privacy_mode: 'hybrid',
      default_provider: 'groq',
      model_routing: {},
      allowed_directories: [],
      max_actions_per_task: 10,
      task_timeout_seconds: 60,
      wake_enabled: false,
      wake_phrases: [],
      wake_engine: 'disabled',
      wake_sensitivity: 0.5,
      wake_hotkey: 'Ctrl+Space',
      microphone_device_id: 'default',
      voice_language: 'en-IN',
      standby_timeout_seconds: 30,
      launch_on_startup: false,
      orb_preferences: { position: 'bottom-right', monitorIndex: 0, alwaysOnTop: true, scale: 1 },
    });

    const blockedDispatch = await dispatchWorkflowsForTrigger(repo, {
      userId: 'beta-user-1',
      trigger: 'new_github_issue',
      eventId: 'evt-stop-1',
      timeZone: 'UTC',
    });
    expect(blockedDispatch).toHaveLength(0);

    const blockedExec = await executeWorkflowRule(repo, {
      userId: 'beta-user-1',
      rule,
      idempotencyKey: 'exec-stop-1',
      timeZone: 'UTC',
    });
    expect(blockedExec.skipped).toBe(true);
    expect(blockedExec.reason).toMatch(/Emergency Stop/i);

    // syncIntelligenceInsights must NOT trigger workflows during persisted Emergency Stop
    await syncIntelligenceInsights(repo, {
      userId: 'beta-user-1',
      timeZone: 'UTC',
      todayStr: '2026-12-28',
      dailyStudyGoalMinutes: 180,
    });
    expect(await repo.list('workflow_runs', 'beta-user-1')).toHaveLength(0);

    // Clear Emergency Stop -> create awaiting_approval run
    const [prefs] = await repo.list('agent_preferences', 'beta-user-1');
    await repo.update('agent_preferences', 'beta-user-1', prefs.id, { emergency_stop: false });

    const created = await executeWorkflowRule(repo, {
      userId: 'beta-user-1',
      rule,
      idempotencyKey: 'resume-race-1',
      timeZone: 'UTC',
    });
    expect(created.run?.status).toBe('awaiting_approval');
    expect(created.approvalId).toBeTruthy();

    // Approve -> simultaneous concurrent resumes execute AT MOST ONCE
    await repo.update('agent_approvals', 'beta-user-1', created.approvalId!, { status: 'approved' });
    const [r1, r2] = await Promise.all([
      resumeApprovedWorkflowRun(repo, { userId: 'beta-user-1', runId: created.run!.id, timeZone: 'UTC' }),
      resumeApprovedWorkflowRun(repo, { userId: 'beta-user-1', runId: created.run!.id, timeZone: 'UTC' }),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    expect(await repo.list('tasks', 'beta-user-1')).toHaveLength(1);

    // Disabled rule cannot execute under stale approval
    const created2 = await executeWorkflowRule(repo, {
      userId: 'beta-user-1',
      rule,
      idempotencyKey: 'stale-disabled-1',
      timeZone: 'UTC',
    });
    await repo.update('agent_approvals', 'beta-user-1', created2.approvalId!, { status: 'approved' });
    await repo.update('automation_rules', 'beta-user-1', rule.id, { enabled: false });
    const disabledRes = await resumeApprovedWorkflowRun(repo, {
      userId: 'beta-user-1',
      runId: created2.run!.id,
      timeZone: 'UTC',
    });
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.reason).toMatch(/disabled/i);

    // Re-enable rule, create approval, then modify command_template -> stale approval MUST be refused
    await repo.update('automation_rules', 'beta-user-1', rule.id, { enabled: true });
    const created3 = await executeWorkflowRule(repo, {
      userId: 'beta-user-1',
      rule: (await repo.getById('automation_rules', 'beta-user-1', rule.id))!,
      idempotencyKey: 'stale-modified-1',
      timeZone: 'UTC',
    });
    await repo.update('agent_approvals', 'beta-user-1', created3.approvalId!, { status: 'approved' });
    await repo.update('automation_rules', 'beta-user-1', rule.id, { command_template: 'TAMPERED TEMPLATE' });
    const modifiedRes = await resumeApprovedWorkflowRun(repo, {
      userId: 'beta-user-1',
      runId: created3.run!.id,
      timeZone: 'UTC',
    });
    expect(modifiedRes.ok).toBe(false);
    expect(modifiedRes.reason).toMatch(/modified after approval/i);
    expect(await repo.list('tasks', 'beta-user-1')).toHaveLength(1); // Zero extra tasks!
  });

  it('2. enforces authenticated-user ownership for LocalAgentBridge and speech endpoint (never substitutes global owner)', async () => {
    let hitCount = 0;
    const server = http.createServer((_req, res) => {
      hitCount += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    process.env.ARC_LOCAL_AGENT_OWNER_ID = 'owner-user-1';
    process.env.ARC_LOCAL_AGENT_PORT = String(port);
    process.env.ARC_LOCAL_AGENT_TOKEN = 'test-pairing-token';

    try {
      // Missing ownerUserId NEVER substitutes ARC_LOCAL_AGENT_OWNER_ID
      const anonBridge = new LocalAgentBridge();
      const anonStatus = await anonBridge.getStatus();
      expect(anonStatus.reachable).toBe(false);
      expect(anonStatus.lastError).toMatch(/Authenticated ARC user identity is required/i);

      // Unrelated user NEVER hits local agent
      const otherBridge = new LocalAgentBridge({ ownerUserId: 'intruder-user-2' });
      expect((await otherBridge.getStatus()).reachable).toBe(false);
      expect((await otherBridge.getDesktopHealth()).ok).toBe(false);
      expect((await otherBridge.syncActivity()).ok).toBe(false);
      expect((await otherBridge.clearLocalActivity()).ok).toBe(false);
      expect(hitCount).toBe(0);

      // Route handler enforcement: /api/agent/desktop denies unrelated user
      currentUserId = 'intruder-user-2';
      const { POST: desktopPost } = await import('@/app/api/agent/desktop/route');
      const dRes = await desktopPost(
        new Request('http://localhost/api/agent/desktop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'connect' }),
        })
      );
      expect(dRes.status).toBe(422);
      expect(hitCount).toBe(0);

      // Route handler enforcement: /api/wake/speech rejects mismatched owner UUID
      const { POST: speechPost } = await import('@/app/api/wake/speech/route');
      const sRes = await speechPost(
        new Request('http://localhost/api/wake/speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({
            action: 'take',
            owner: crypto.randomUUID(),
          }),
        })
      );
      expect(sRes.status).toBe(403);
      expect(hitCount).toBe(0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('3. computes accurate measured aggregate durations, prevents privacy weakening, merges overlaps & enforces category exclusions', async () => {
    // Windows tracker layer category exclusion + overlapping interval merge
    const tracker = new LocalActivityTracker({
      initialConfig: {
        trackingEnabled: true,
        paused: false,
        localOnly: false,
        pollIntervalSeconds: 15,
        categoryPermissions: { browsing: false, coding: true },
      },
    });
    const baseMs = Date.now() - 3_600_000;
    const browserRes = tracker.ingestSample({
      appName: 'Chrome',
      windowLabel: 'News',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: baseMs,
    });
    expect(browserRes.recorded).toBe(false);
    expect(browserRes.reason).toBe('excluded_category');

    // Record VS Code session from baseMs to baseMs + 600s
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'app.ts - ARC - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: baseMs,
    });
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'app.ts - ARC - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: baseMs + 600_000,
    });
    const localOut = tracker.getEntries({ aggregatesOnly: true });
    expect(localOut.entries).toHaveLength(0);
    expect(localOut.aggregates).toHaveLength(1);
    expect(localOut.aggregates[0].totalSeconds).toBe(600);
    expect(localOut.aggregates[0].startedAt).toBe(new Date(baseMs).toISOString());
    expect(localOut.aggregates[0].endedAt).toBe(new Date(baseMs + 600_000).toISOString());

    // Route-level sync_from_agent: request aggregates_only: false MUST NOT weaken persisted sync_aggregates_only: true
    let receivedAggFlag: boolean | undefined;
    const measuredStart = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const measuredEnd = new Date(Date.now() - 2 * 3_600_000 + 900_000).toISOString(); // exactly 15m (900s)
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
        aggregatesOnly?: boolean;
      };
      receivedAggFlag = parsedBody.aggregatesOnly;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          localOnly: false,
          entries: [],
          aggregates: [
            {
              appName: 'VS Code',
              totalSeconds: 900,
              isIdle: false,
              startedAt: measuredStart,
              endedAt: measuredEnd,
              entryCount: 2,
            },
          ],
        })
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    process.env.ARC_LOCAL_AGENT_PORT = String(port);
    process.env.ARC_LOCAL_AGENT_TOKEN = 'tok-agg';
    process.env.ARC_LOCAL_AGENT_OWNER_ID = 'beta-user-1';
    currentUserId = 'beta-user-1';

    try {
      const { getRepository } = await import('@/lib/db');
      const repo = getRepository();
      await repo.insert('activity_tracking_settings', 'beta-user-1', {
        ...createDefaultTrackingSettings('beta-user-1'),
        tracking_enabled: true,
        paused: false,
        local_only: false,
        sync_aggregates_only: true,
        last_synced_at: new Date(Date.now() - 86_400_000).toISOString(),
      });

      const { POST: prodPost } = await import('@/app/api/productivity/route');
      const r1 = await prodPost(
        new Request('http://localhost/api/productivity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync_from_agent', aggregates_only: false }),
        })
      );
      const j1 = (await r1.json()) as { acceptedCount: number; dedupedCount: number };
      expect(receivedAggFlag).toBe(true); // Cannot weaken persisted preference!
      expect(j1.acceptedCount).toBe(1);

      const savedEvents = await repo.list('activity_events', 'beta-user-1');
      expect(savedEvents).toHaveLength(1);
      expect(savedEvents[0].duration_seconds).toBe(900); // Exact measured 900s, NOT 24h sync interval
      expect(savedEvents[0].started_at).toBe(measuredStart);
      expect(savedEvents[0].ended_at).toBe(measuredEnd);

      // Watermark advanced strictly to measuredEnd (not Date.now())
      const [settingsAfter] = await repo.list('activity_tracking_settings', 'beta-user-1');
      expect(settingsAfter.last_synced_at).toBe(measuredEnd);

      // Re-sync deduplicates cleanly
      const r2 = await prodPost(
        new Request('http://localhost/api/productivity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync_from_agent' }),
        })
      );
      const j2 = (await r2.json()) as { acceptedCount: number; dedupedCount: number };
      expect(j2.acceptedCount).toBe(0);
      expect(j2.dedupedCount).toBe(1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('4. enforces user-scoped AI budgets across direct streaming chat & briefing ask endpoints', async () => {
    process.env.ARC_AI_DAILY_REQUEST_LIMIT = '1';
    process.env.GROQ_API_KEY = 'gsk_dummy_budget_test';

    recordModelUsageMetric({
      userId: 'beta-user-1',
      timestamp: new Date().toISOString(),
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      promptTokens: 20,
      completionTokens: 20,
      totalTokens: 40,
      estimatedCostUsd: 0,
      latencyMs: 10,
    });

    // Direct guard check isolates users
    expect(() => assertUserAiBudget('beta-user-1')).toThrow(AiBudgetExceededError);
    expect(() => assertUserAiBudget('beta-user-2')).not.toThrow();

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // /api/ai/chat JSON returns HTTP 429 before any outbound Groq call
    currentUserId = 'beta-user-1';
    const { POST: chatPost } = await import('@/app/api/ai/chat/route');
    const cRes = await chatPost(
      new Request('http://localhost/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Explain rotational motion briefly', newChat: true }),
      })
    );
    expect(cRes.status).toBe(429);
    const cJson = (await cRes.json()) as { error: string };
    expect(cJson.error).toMatch(/budget exceeded/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    // /api/briefings/ask falls back deterministically with budget warning and zero Groq calls
    const { getRepository } = await import('@/lib/db');
    const repo = getRepository();
    const report = await repo.insert('briefing_reports', 'beta-user-1', {
      report_date: '2026-12-28',
      report_type: 'morning',
      timezone: 'UTC',
      title: 'Morning Briefing',
      summary_text: 'Focus on Physics today.',
      recommended_first_priority: 'Physics revision',
      sections: {
        calendarSummary: { headline: 'No events', events: [], conflicts: [], freeSlots: [] },
        prioritiesAndTasks: {
          topThree: [{ id: 't1', title: 'Physics revision', priority: 'high', dueDate: '2026-12-28' }],
          pendingDueToday: [],
          overdue: [],
          totalOpenCount: 1,
        },
        studySummary: {
          targetMinutes: 180,
          completedTodayMinutes: 0,
          sessionsRecordedCount: 0,
          sessionHighlights: [],
          dueRevisions: [],
          studyTodosPending: [],
          lowConfidenceChapters: [],
          activeExams: [],
        },
        businessSummary: {
          businessTasks: [],
          activeProjects: [],
          dueFollowUps: [],
        },
        gmailHighlights: {
          connected: false,
          statusNote: 'Not connected',
          messages: [],
        },
        tomorrowPreview: {
          date: '2026-12-29',
          events: [],
          tasksDue: [],
          revisionsDue: [],
        },
        attentionAreas: [],
      },
      source_metadata: {},
      generated_by: 'manual',
      speech_text: 'Focus on Physics today.',
    });
    const { POST: askPost } = await import('@/app/api/briefings/ask/route');
    const aRes = await askPost(
      new NextRequest('http://localhost/api/briefings/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId: report.id, question: 'What should I prioritize?' }),
      })
    );
    expect(aRes.status).toBe(200);
    const aJson = (await aRes.json()) as { usedAi: boolean; warning: string | null };
    expect(aJson.usedAi).toBe(false);
    expect(aJson.warning || '').toMatch(/budget exceeded/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
