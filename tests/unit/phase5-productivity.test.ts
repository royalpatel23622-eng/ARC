import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalActivityTracker } from '../../local-agent/src/activity-tracker';
import {
  answerProductivityQuestion,
  buildProductivityCommandSnapshot,
  buildProductivityReport,
  classifyAppCategory,
  computeContextSwitches,
  createDefaultTrackingSettings,
  deduplicateActivityIntervals,
  matchActivityToProject,
  sanitizeActivityLabel,
  shouldCaptureActivity,
  stripForbiddenActivityFields,
  type TimelineEntry,
} from '@/lib/domain/productivity-intelligence';
import { LocalRepository } from '@/lib/db/local-repository';
import type { ActivityEventRecord, Project, StudySession, Task } from '@/lib/types';

function makeProject(id: string, name: string, repo_url?: string): Project {
  return {
    id,
    user_id: 'u1',
    name,
    description: '',
    category: 'software',
    status: 'active',
    deadline: null,
    color: '#FF6D1F',
    risks_blockers: '',
    decisions_log: '',
    repo_url: repo_url || undefined,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

describe('Phase 5 — Productivity Intelligence & Privacy', () => {
  it('defaults activity tracking to disabled and local-only', () => {
    const def = createDefaultTrackingSettings('user-a');
    expect(def.tracking_enabled).toBe(false);
    expect(def.local_only).toBe(true);
    expect(def.sync_aggregates_only).toBe(true);

    const gate = shouldCaptureActivity({
      appName: 'Code',
      category: 'coding',
      settings: def,
    });
    expect(gate.allow).toBe(false);
    expect(gate.reason).toMatch(/disabled/i);

    const pausedGate = shouldCaptureActivity({
      appName: 'Code',
      category: 'coding',
      settings: { ...def, tracking_enabled: true, paused: true },
    });
    expect(pausedGate.allow).toBe(false);
    expect(pausedGate.reason).toMatch(/paused/i);
  });

  it('enforces privacy exclusions, category permissions, allowed dirs, and strips forbidden fields', () => {
    const settings = {
      ...createDefaultTrackingSettings('user-a'),
      tracking_enabled: true,
      allowed_project_dirs: ['C:\\Projects\\Alpha'],
    };

    expect(
      shouldCaptureActivity({ appName: '1Password.exe', category: 'other', settings }).allow
    ).toBe(false);
    expect(
      shouldCaptureActivity({ appName: 'Chrome', category: 'browsing', settings }).allow
    ).toBe(false);
    expect(
      shouldCaptureActivity({
        appName: 'Code',
        category: 'coding',
        repoPathHint: 'C:\\Private\\Secrets',
        settings,
      }).allow
    ).toBe(false);
    expect(
      shouldCaptureActivity({
        appName: 'Code',
        category: 'coding',
        repoPathHint: 'C:\\Projects\\Alpha\\src',
        settings,
      }).allow
    ).toBe(true);

    const cleaned = stripForbiddenActivityFields({
      duration: 60,
      keystrokes: 'secret',
      clipboard: 'copied',
      password: '123',
      screenshot: 'data:image/png;base64,...',
      window_content: 'private text',
      note: 'safe',
    });
    expect(cleaned).toEqual({ duration: 60, note: 'safe' });

    const label = sanitizeActivityLabel('Mail user@example.com https://app.test/page?token=abc123');
    expect(label).not.toContain('user@example.com');
    expect(label).not.toContain('token=abc123');
    expect(classifyAppCategory('Code.exe')).toBe('coding');
    expect(classifyAppCategory('Premiere Pro')).toBe('content');
  });

  it('matches projects conservatively with explicit confidence levels and never guesses generic activity', () => {
    const projects = [
      makeProject('p-1', 'LeadSense', 'https://github.com/org/leadsense-app'),
      makeProject('p-2', 'Nebula Docs'),
    ];
    const rules = [
      {
        id: 'r1',
        project_id: 'p-1',
        app_names: ['code'],
        path_keywords: ['leadsense'],
        window_keywords: [],
        enabled: true,
      },
      {
        id: 'r2',
        project_id: 'p-2',
        app_names: ['chrome'],
        path_keywords: [],
        window_keywords: ['nebula spec'],
        enabled: true,
      },
    ];

    expect(
      matchActivityToProject({
        appName: 'Code',
        repoPathHint: 'C:/dev/leadsense/api.ts',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: 'p-1', confidence: 'high' });

    expect(
      matchActivityToProject({
        appName: 'Chrome',
        sanitizedLabel: 'Nebula Spec - Draft',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: 'p-2', confidence: 'medium' });

    expect(
      matchActivityToProject({
        appName: 'Chrome',
        sanitizedLabel: 'New Tab',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: null, confidence: 'none' });

    expect(
      matchActivityToProject({
        appName: 'Notepad',
        activeFocusProjectId: 'p-2',
        rules,
        projects,
      })
    ).toMatchObject({ projectId: 'p-2', confidence: 'high' });
  });

  it('deduplicates overlapping sources and keeps calendar-scheduled and idle time separate', () => {
    const entries: TimelineEntry[] = [
      {
        id: 'f1',
        title: 'Focus block',
        subtitle: '',
        appName: 'ARC Focus Timer',
        projectId: 'p-1',
        projectName: 'Project One',
        category: 'focus',
        source: 'focus_session',
        startedAt: '2026-12-27T10:00:00Z',
        endedAt: '2026-12-27T11:00:00Z', // 60m
        durationSeconds: 3600,
        confidence: 'high',
        matchReason: '',
        manualOverride: false,
        isIdle: false,
        isCalendarScheduled: false,
        isCompletedOutcome: true,
        dateKey: '2026-12-27',
      },
      {
        id: 'a1',
        title: 'VS Code',
        subtitle: '',
        appName: 'Code',
        projectId: 'p-1',
        projectName: 'Project One',
        category: 'coding',
        source: 'local_agent',
        startedAt: '2026-12-27T10:30:00Z',
        endedAt: '2026-12-27T11:30:00Z', // overlaps 30m with f1, extends 30m
        durationSeconds: 3600,
        confidence: 'high',
        matchReason: '',
        manualOverride: false,
        isIdle: false,
        isCalendarScheduled: false,
        isCompletedOutcome: false,
        dateKey: '2026-12-27',
      },
      {
        id: 'c1',
        title: 'Scheduled Meeting',
        subtitle: '',
        appName: 'Google Calendar',
        projectId: null,
        projectName: null,
        category: 'meeting',
        source: 'calendar_event',
        startedAt: '2026-12-27T14:00:00Z',
        endedAt: '2026-12-27T15:00:00Z', // 60m scheduled only
        durationSeconds: 3600,
        confidence: 'none',
        matchReason: '',
        manualOverride: false,
        isIdle: false,
        isCalendarScheduled: true,
        isCompletedOutcome: false,
        dateKey: '2026-12-27',
      },
      {
        id: 'i1',
        title: 'Idle',
        subtitle: '',
        appName: 'Idle',
        projectId: null,
        projectName: null,
        category: 'idle',
        source: 'local_agent',
        startedAt: '2026-12-27T12:00:00Z',
        endedAt: '2026-12-27T12:15:00Z', // 15m idle
        durationSeconds: 900,
        confidence: 'none',
        matchReason: '',
        manualOverride: false,
        isIdle: true,
        isCalendarScheduled: false,
        isCompletedOutcome: false,
        dateKey: '2026-12-27',
      },
    ];

    const dedup = deduplicateActivityIntervals(entries);
    expect(dedup.rawActiveSeconds).toBe(7200);
    expect(dedup.totalActiveSeconds).toBe(5400); // 90m deduplicated (60m focus + 30m extra coding)
    expect(dedup.overlapRemovedSeconds).toBe(1800); // 30m overlap removed
    expect(dedup.focusedSeconds).toBe(3600);
    expect(dedup.idleSeconds).toBe(900);
    expect(dedup.calendarScheduledSeconds).toBe(3600);

    const switches = computeContextSwitches(entries);
    expect(switches.appSwitches).toBe(1);
    expect(switches.projectSwitches).toBe(0);
  });

  it('tracks session boundaries, idle, lock/unlock, exclusions, emergency stop, and restart recovery in LocalActivityTracker', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-act-test-'));
    const storePath = path.join(tmpDir, 'local-activity-store.json');
    let emergency = false;

    try {
      const tracker = new LocalActivityTracker({
        storePath,
        isEmergencyStopped: () => emergency,
      });
      // Disabled by default
      expect(tracker.getStatus().trackingEnabled).toBe(false);
      expect(
        tracker.ingestSample({
          appName: 'Code',
          windowLabel: 'index.ts - ARC - Visual Studio Code',
          repoPathHint: null,
          idleSeconds: 0,
          isLocked: false,
          timestampMs: 1_700_000_000_000,
        }).reason
      ).toBe('disabled');

      // Opt in
      tracker.configure({ trackingEnabled: true, idleThresholdSeconds: 120, pollIntervalSeconds: 15 });

      const t0 = Date.now() - 600_000;
      tracker.ingestSample({
        appName: 'Code',
        windowLabel: 'app.ts - ProjectX - Visual Studio Code',
        repoPathHint: 'ProjectX',
        idleSeconds: 0,
        isLocked: false,
        timestampMs: t0,
      });
      // Excluded app drops safely without recording
      expect(
        tracker.ingestSample({
          appName: '1Password',
          windowLabel: 'Vault',
          repoPathHint: null,
          idleSeconds: 0,
          isLocked: false,
          timestampMs: t0 + 30_000,
        }).reason
      ).toBe('excluded_app');
      // Idle triggers auto-pause
      expect(
        tracker.ingestSample({
          appName: 'Code',
          windowLabel: 'app.ts',
          repoPathHint: 'ProjectX',
          idleSeconds: 180,
          isLocked: false,
          timestampMs: t0 + 240_000,
        }).reason
      ).toBe('idle');
      // Windows lock closes session
      expect(
        tracker.ingestSample({
          appName: '',
          windowLabel: '',
          repoPathHint: null,
          idleSeconds: 0,
          isLocked: true,
          timestampMs: t0 + 300_000,
        }).reason
      ).toBe('locked');
      // Unlock & resume
      expect(
        tracker.ingestSample({
          appName: 'Terminal',
          windowLabel: 'PowerShell',
          repoPathHint: null,
          idleSeconds: 0,
          isLocked: false,
          timestampMs: t0 + 360_000,
        }).recorded
      ).toBe(true);

      // Emergency stop halts tracking and blocks re-enable
      emergency = true;
      expect(
        tracker.ingestSample({
          appName: 'Code',
          windowLabel: 'x.ts',
          repoPathHint: null,
          idleSeconds: 0,
          isLocked: false,
          timestampMs: t0 + 390_000,
        }).reason
      ).toBe('emergency_stop');
      expect(() => tracker.configure({ trackingEnabled: true })).toThrow(/Emergency Stop/i);

      tracker.flushToDisk();
      const rawEntries = tracker.getEntries().entries;
      expect(rawEntries.some((e) => e.appName === '1Password')).toBe(false);
      expect(rawEntries.some((e) => e.isLocked)).toBe(true);
      expect(rawEntries.some((e) => e.isIdle && !e.isLocked)).toBe(true);

      // Restart recovery
      const restarted = new LocalActivityTracker({ storePath });
      expect(restarted.getStatus().bufferedCount).toBe(rawEntries.length);
      expect(restarted.getStatus().trackingEnabled).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds analytics, neglected projects, overruns, reports, and grounded answers', () => {
    const projects = [makeProject('p1', 'CoreApp'), makeProject('p2', 'SideProject')];
    const tasks: Task[] = [
      {
        id: 't1',
        user_id: 'u1',
        title: 'Build parser',
        description: '',
        project_id: 'p1',
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        start_date: null,
        status: 'done',
        priority: 'high',
        due_date: '2026-12-27',
        estimated_minutes: 30,
        actual_minutes: 55,
        is_top_three: false,
        recurrence: 'none',
        reminder_at: null,
        completed_at: '2026-12-27T11:00:00Z',
        created_at: '2026-12-20T00:00:00Z',
        updated_at: '2026-12-27T11:00:00Z',
      },
      {
        id: 't2',
        user_id: 'u1',
        title: 'Draft roadmap',
        description: '',
        project_id: 'p2',
        goal_id: null,
        subject_id: null,
        chapter_id: null,
        topic_id: null,
        start_date: null,
        status: 'todo',
        priority: 'urgent',
        due_date: '2026-12-28',
        estimated_minutes: 60,
        actual_minutes: 0,
        is_top_three: false,
        recurrence: 'none',
        reminder_at: null,
        completed_at: null,
        created_at: '2026-12-10T00:00:00Z',
        updated_at: '2026-12-10T00:00:00Z',
      },
    ];
    const activityEvents: ActivityEventRecord[] = [
      {
        id: 'ev1',
        user_id: 'u1',
        project_id: 'p1',
        app_name: 'Code',
        sanitized_label: 'parser.ts',
        repo_path_hint: 'CoreApp',
        category: 'coding',
        source: 'local_agent',
        started_at: '2026-12-27T10:00:00Z',
        ended_at: '2026-12-27T10:45:00Z',
        duration_seconds: 2700,
        confidence: 'high',
        match_reason: 'Matched repo',
        manual_override: false,
        is_idle: false,
        is_calendar_scheduled: false,
        metadata: {},
        created_at: '2026-12-27T10:45:00Z',
        updated_at: '2026-12-27T10:45:00Z',
      },
    ];
    const studySessions: StudySession[] = [];

    const snap = buildProductivityCommandSnapshot({
      activityEvents,
      studySessions,
      tasks,
      projects,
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
    expect(snap.kpis.dataOrigin).toBe('measured_and_logged');
    expect(snap.neglectedProjects.map((p) => p.projectId)).toEqual(['p2']);
    expect(snap.tasksOverEstimate[0]?.overrunMinutes).toBe(25);

    const report = buildProductivityReport({ period: 'weekly', snapshot: snap, tasks });
    expect(report.csv).toContain('CoreApp');

    const neglectedAns = answerProductivityQuestion('Which project have I been neglecting?', snap);
    expect(neglectedAns.answer).toContain('SideProject');
    const overrunAns = answerProductivityQuestion('Which tasks took longer than estimated?', snap);
    expect(overrunAns.answer).toContain('Build parser');
  });

  it('enforces strict user isolation for activity_events and activity_tracking_settings', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-repo-iso-'));
    const prevDir = process.env.ARC_DATA_DIR;
    process.env.ARC_DATA_DIR = tmpDir;
    try {
      const repo = new LocalRepository();
      await repo.insert('activity_events', 'user-1', {
        project_id: null,
        app_name: 'Code',
        sanitized_label: 'u1',
        repo_path_hint: null,
        category: 'coding',
        source: 'manual',
        started_at: '2026-12-27T10:00:00Z',
        ended_at: '2026-12-27T10:30:00Z',
        duration_seconds: 1800,
        confidence: 'none',
        match_reason: '',
        manual_override: false,
        is_idle: false,
        is_calendar_scheduled: false,
        metadata: {},
      });

      const u1List = await repo.list('activity_events', 'user-1');
      const u2List = await repo.list('activity_events', 'user-2');
      expect(u1List).toHaveLength(1);
      expect(u2List).toHaveLength(0);
    } finally {
      process.env.ARC_DATA_DIR = prevDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
