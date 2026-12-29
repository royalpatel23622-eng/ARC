import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LocalActivityTracker,
  classifyLocalAppCategory,
  extractSafeRepoHint,
  matchLocalActivityToProject,
} from '../../local-agent/src/activity-tracker';
import {
  createDefaultTrackingSettings,
  matchActivityToProject,
  shouldCaptureActivity,
} from '@/lib/domain/productivity-intelligence';
import type { Project, ProjectMatchRule } from '@/lib/types';

let currentUserId = 'bug002-user';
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

describe('ARC 2.0 Beta Bug #002 — Windows Activity Tracking & Attribution', () => {
  let tmpDir = '';
  let prevDataDir: string | undefined;
  let prevOwner: string | undefined;
  let prevPort: string | undefined;
  let prevToken: string | undefined;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-bug002-'));
    prevDataDir = process.env.ARC_DATA_DIR;
    prevOwner = process.env.ARC_LOCAL_AGENT_OWNER_ID;
    prevPort = process.env.ARC_LOCAL_AGENT_PORT;
    prevToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    process.env.ARC_DATA_DIR = tmpDir;
    currentUserId = 'bug002-user';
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
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('extracts editor workspace hints safely and never extracts Chrome tab names', () => {
    expect(
      extractSafeRepoHint('Code', '● route.ts - ARC - Visual Studio Code', [])
    ).toBe('ARC');
    expect(
      extractSafeRepoHint('Code', 'dashboard.tsx - LeadSense-MVP - Visual Studio Code', [])
    ).toBe('LeadSense-MVP');
    expect(
      extractSafeRepoHint('Code', 'ARC - Visual Studio Code', [])
    ).toBe('ARC');
    // Browser tabs must NOT become repoPathHint
    expect(
      extractSafeRepoHint('chrome', 'Search Results - Docs - Google Chrome', [])
    ).toBeNull();
    // Explicit outside path is still blocked when allowedDirs is configured
    expect(
      extractSafeRepoHint('Code', 'C:\\Private\\Secrets\\notes.txt - Visual Studio Code', [
        'C:\\Users\\sd207\\OneDrive\\Desktop\\ARC',
      ])
    ).toBeNull();
  });

  it('uses word boundaries for short keywords so "search"/"architecture" never falsely match ARC', () => {
    const projects: Array<Pick<Project, 'id' | 'name' | 'repo_url'>> = [
      { id: 'proj-arc', name: 'ARC', repo_url: '' },
      { id: 'proj-ls', name: 'LeadSense', repo_url: '' },
    ];
    const rules: ProjectMatchRule[] = [
      {
        id: 'r-arc',
        project_id: 'proj-arc',
        app_names: ['code'],
        path_keywords: ['C:\\Users\\sd207\\OneDrive\\Desktop\\ARC'],
        window_keywords: ['ARC'],
        enabled: true,
      },
      {
        id: 'r-ls',
        project_id: 'proj-ls',
        app_names: ['code'],
        path_keywords: ['C:\\Users\\sd207\\OneDrive\\Desktop\\LeadSense-MVP'],
        window_keywords: ['LeadSense-MVP'],
        enabled: true,
      },
    ];

    expect(
      matchLocalActivityToProject({
        appName: 'Code',
        repoPathHint: null,
        sanitizedLabel: 'search-architecture.ts - OtherApp - Visual Studio Code',
        rules,
        knownProjects: projects,
      }).projectId
    ).toBeNull();

    expect(
      matchActivityToProject({
        appName: 'Code',
        sanitizedLabel: 'march-notes.md - Personal - Visual Studio Code',
        rules,
        projects,
      }).projectId
    ).toBeNull();

    expect(
      matchActivityToProject({
        appName: 'Code',
        repoPathHint: 'ARC',
        sanitizedLabel: 'activity-tracker.ts - ARC - Visual Studio Code',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: 'proj-arc', confidence: 'high' });

    expect(
      matchActivityToProject({
        appName: 'Code',
        repoPathHint: 'LeadSense-MVP',
        sanitizedLabel: 'page.tsx - LeadSense-MVP - Visual Studio Code',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: 'proj-ls', confidence: 'high' });
  });

  it('does not reject bare VS Code workspace names against allowed_project_dirs while blocking outside paths', () => {
    const settings = {
      ...createDefaultTrackingSettings('bug002-user'),
      tracking_enabled: true,
      allowed_project_dirs: [
        'C:\\Users\\sd207\\OneDrive\\Desktop\\ARC',
        'C:\\Users\\sd207\\OneDrive\\Desktop\\LeadSense-MVP',
      ],
    };
    expect(
      shouldCaptureActivity({
        appName: 'Code',
        category: 'coding',
        repoPathHint: 'ARC',
        settings,
      }).allow
    ).toBe(true);
    expect(
      shouldCaptureActivity({
        appName: 'Code',
        category: 'coding',
        repoPathHint: 'C:\\Private\\Secrets\\file.ts',
        settings,
      }).allow
    ).toBe(false);
  });

  it('distinguishes ARC and LeadSense VS Code workspaces in aggregate-only mode and reports no_window honestly', () => {
    const tracker = new LocalActivityTracker({
      initialConfig: {
        trackingEnabled: true,
        paused: false,
        localOnly: true,
        pollIntervalSeconds: 15,
        excludedApps: ['1password'],
        allowedProjectDirs: [
          'C:\\Users\\sd207\\OneDrive\\Desktop\\ARC',
          'C:\\Users\\sd207\\OneDrive\\Desktop\\LeadSense-MVP',
        ],
        categoryPermissions: { coding: true, browsing: true },
        knownProjects: [
          { id: 'proj-arc', name: 'ARC' },
          { id: 'proj-ls', name: 'LeadSense' },
        ],
        projectRules: [
          {
            id: 'r-arc',
            project_id: 'proj-arc',
            app_names: ['code'],
            path_keywords: ['C:\\Users\\sd207\\OneDrive\\Desktop\\ARC'],
            window_keywords: ['ARC'],
            enabled: true,
          },
          {
            id: 'r-ls',
            project_id: 'proj-ls',
            app_names: ['code'],
            path_keywords: ['C:\\Users\\sd207\\OneDrive\\Desktop\\LeadSense-MVP'],
            window_keywords: ['LeadSense-MVP'],
            enabled: true,
          },
        ],
      },
    });

    const base = Date.now() - 15 * 60_000;
    // 5 minutes in ARC VS Code
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'activity-tracker.ts - ARC - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: base,
      sessionId: 2,
    });
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'activity-tracker.ts - ARC - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: base + 300_000,
      sessionId: 2,
    });
    // Switch to 5 minutes in LeadSense-MVP VS Code
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'leads.tsx - LeadSense-MVP - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: base + 300_000,
      sessionId: 2,
    });
    tracker.ingestSample({
      appName: 'Code',
      windowLabel: 'leads.tsx - LeadSense-MVP - Visual Studio Code',
      repoPathHint: null,
      idleSeconds: 0,
      isLocked: false,
      timestampMs: base + 600_000,
      sessionId: 2,
    });

    const st = tracker.getStatus();
    expect(st.captureState).toBe('capturing');
    expect(st.currentApp).toBe('Code');
    expect(st.currentProjectId).toBe('proj-ls');
    expect(st.currentProjectName).toBe('LeadSense');
    expect(st.currentSessionDurationSeconds).toBe(300);

    const aggOut = tracker.getEntries({ aggregatesOnly: true });
    expect(aggOut.entries).toHaveLength(0); // ZERO raw titles/paths exported
    expect(aggOut.aggregates).toHaveLength(2);
    const arcAgg = aggOut.aggregates.find((a) => a.projectId === 'proj-arc');
    const lsAgg = aggOut.aggregates.find((a) => a.projectId === 'proj-ls');
    expect(arcAgg?.totalSeconds).toBe(300);
    expect(lsAgg?.totalSeconds).toBe(300);

    // Local summary hides raw titles/paths
    const summary = tracker.getLocalSummary(10);
    expect(summary.recentBlocks.length).toBe(2);
    expect('sanitizedLabel' in summary.recentBlocks[0]).toBe(false);
    expect('repoPathHint' in summary.recentBlocks[0]).toBe(false);

    // 3 consecutive empty_app samples transition honestly to no_window with actionable error
    tracker.ingestSample({ appName: '', windowLabel: '', repoPathHint: null, idleSeconds: 0, isLocked: false, timestampMs: base + 615_000 });
    tracker.ingestSample({ appName: '', windowLabel: '', repoPathHint: null, idleSeconds: 0, isLocked: false, timestampMs: base + 630_000 });
    tracker.ingestSample({ appName: '', windowLabel: '', repoPathHint: null, idleSeconds: 0, isLocked: false, timestampMs: base + 645_000 });
    const noWin = tracker.getStatus();
    expect(noWin.captureState).toBe('no_window');
    expect(noWin.lastError).toMatch(/hwnd=0|interactive Windows desktop/i);
  });

  it('preserves verified project attribution across aggregate-only sync and deduplicates per project', async () => {
    const t0 = new Date(Date.now() - 30 * 60_000).toISOString();
    const t1 = new Date(Date.now() - 25 * 60_000).toISOString();
    const t2 = new Date(Date.now() - 20 * 60_000).toISOString();
    let projectArcId = '';
    let projectLsId = '';

    const server = http.createServer(async (req, res) => {
      if (req.url?.startsWith('/activity/sync')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            localOnly: false,
            entries: [],
            aggregates: [
              {
                appName: 'Code',
                projectId: projectArcId,
                projectName: 'ARC',
                category: 'coding',
                confidence: 'high',
                totalSeconds: 300,
                startedAt: t0,
                endedAt: t1,
                isIdle: false,
                entryCount: 1,
              },
              {
                appName: 'Code',
                projectId: projectLsId,
                projectName: 'LeadSense',
                category: 'coding',
                confidence: 'high',
                totalSeconds: 300,
                startedAt: t1,
                endedAt: t2,
                isIdle: false,
                entryCount: 1,
              },
              {
                // Foreign/unknown project ID must NEVER be stored
                appName: 'Code',
                projectId: 'foreign-project-xyz',
                category: 'coding',
                confidence: 'high',
                totalSeconds: 120,
                startedAt: t0,
                endedAt: t1,
                isIdle: false,
                entryCount: 1,
              },
            ],
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: { captureState: 'capturing' } }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    process.env.ARC_LOCAL_AGENT_PORT = String(port);
    process.env.ARC_LOCAL_AGENT_TOKEN = 'tok-bug002';
    process.env.ARC_LOCAL_AGENT_OWNER_ID = 'bug002-user';

    try {
      const { getRepository } = await import('@/lib/db');
      const repo = getRepository();
      const arcProj = await repo.insert('projects', 'bug002-user', {
        name: 'ARC',
        description: '',
        category: 'Software',
        status: 'active',
        deadline: null,
        color: '#FF6D1F',
        risks_blockers: '',
        decisions_log: '',
      });
      const lsProj = await repo.insert('projects', 'bug002-user', {
        name: 'LeadSense',
        description: '',
        category: 'SaaS',
        status: 'active',
        deadline: null,
        color: '#52AD76',
        risks_blockers: '',
        decisions_log: '',
      });
      projectArcId = arcProj.id;
      projectLsId = lsProj.id;

      await repo.insert('activity_tracking_settings', 'bug002-user', {
        ...createDefaultTrackingSettings('bug002-user'),
        tracking_enabled: true,
        paused: false,
        local_only: false,
        sync_aggregates_only: true,
      });

      const { POST } = await import('@/app/api/productivity/route');
      const res = await POST(
        new Request('http://localhost/api/productivity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync_from_agent' }),
        })
      );
      const json = (await res.json()) as { acceptedCount: number };
      expect(json.acceptedCount).toBe(3);

      const events = await repo.list('activity_events', 'bug002-user');
      expect(events.find((e) => e.project_id === projectArcId)?.duration_seconds).toBe(300);
      expect(events.find((e) => e.project_id === projectLsId)?.duration_seconds).toBe(300);
      expect(events.find((e) => e.project_id === 'foreign-project-xyz')).toBeUndefined();
      // Zero raw window titles uploaded in aggregate-only mode
      expect(events.every((e) => e.repo_path_hint === null)).toBe(true);
      expect(events.every((e) => e.sanitized_label.startsWith('Aggregated '))).toBe(true);

      // Re-sync deduplicates all 3 cleanly
      const res2 = await POST(
        new Request('http://localhost/api/productivity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync_from_agent' }),
        })
      );
      const json2 = (await res2.json()) as { acceptedCount: number; dedupedCount: number };
      expect(json2.acceptedCount).toBe(0);
      expect(json2.dedupedCount).toBe(3);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('Bug #003 & #004: configure() never wipes booleans with undefined, and WindowsTerminal classifies as coding', () => {
    const tracker = new LocalActivityTracker({
      initialConfig: {
        trackingEnabled: true,
        paused: false,
        localOnly: true,
        pollIntervalSeconds: 30,
      },
    });
    const after = tracker.configure({
      trackingEnabled: undefined,
      paused: undefined,
      localOnly: undefined,
      projectRules: [
        {
          id: 'r1',
          project_id: 'proj-arc',
          app_names: ['code'],
          path_keywords: ['ARC'],
          window_keywords: ['ARC'],
          enabled: true,
        },
      ],
    });
    expect(after.trackingEnabled).toBe(true);
    expect(after.paused).toBe(false);
    expect(after.localOnly).toBe(true);
    expect(after.projectRuleCount).toBe(1);
    expect(classifyLocalAppCategory('WindowsTerminal', '')).toBe('coding');
    expect(classifyLocalAppCategory('pwsh', '')).toBe('coding');
  });
});
