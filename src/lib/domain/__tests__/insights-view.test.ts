import { describe, expect, it } from 'vitest';
import {
  deduplicateActivityIntervals,
  type TimelineEntry,
} from '@/lib/domain/productivity-intelligence';
import {
  describeCaptureBadge,
  resolveEffectiveAgentStatus,
} from '@/components/productivity/ActivityDiagnosticsPanel';
import { formatInsightMinutes, formatSharePercent, groupInsightApps, insightAppLabel } from '../insights-view';

function mkEntry(overrides: Partial<TimelineEntry>): TimelineEntry {
  return {
    id: overrides.id || 'e-1',
    title: overrides.title || 'Block',
    subtitle: '',
    appName: overrides.appName || 'ChatGPT',
    projectId: overrides.projectId ?? null,
    projectName: overrides.projectName ?? null,
    category: overrides.category || 'other',
    source: overrides.source || 'local_agent',
    startedAt: overrides.startedAt || '2026-12-30T04:12:00.000Z',
    endedAt: overrides.endedAt || '2026-12-30T04:13:00.000Z',
    durationSeconds: overrides.durationSeconds ?? 60,
    confidence: 'none',
    matchReason: '',
    manualOverride: false,
    isIdle: overrides.isIdle ?? false,
    isCalendarScheduled: false,
    isCompletedOutcome: false,
    isAggregate: overrides.isAggregate ?? true,
    deviceId: overrides.deviceId ?? null,
    dateKey: '2026-12-30',
  };
}

describe('insight display helpers', () => {
  it('formats recorded durations without presenting missing records as zero', () => {
    expect(formatInsightMinutes(undefined)).toBe('—');
    expect(formatInsightMinutes(0)).toBe('0m');
    expect(formatInsightMinutes(53)).toBe('53m');
    expect(formatInsightMinutes(1671)).toBe('27h 51m');
  });

  it('combines display aliases without assigning applications to a project', () => {
    expect(
      groupInsightApps([
        { appName: 'Code.exe', minutes: 20 },
        { appName: 'VS Code', minutes: 5 },
        { appName: 'chrome', minutes: 10 },
        { appName: 'Chrome.exe', minutes: 3 },
      ])
    ).toEqual([
      { name: 'VS Code', minutes: 25 },
      { name: 'Chrome', minutes: 13 },
    ]);
    expect(insightAppLabel('ARC Focus Timer')).toBe('ARC Focus Timer');
    expect(insightAppLabel('Arc')).toBe('Arc');
  });

  it('formats nonzero project shares below 1% as <1% and distinguishes missing base from zero', () => {
    expect(formatSharePercent(6, 0)).toBe('—');
    expect(formatSharePercent(undefined, 100)).toBe('—');
    expect(formatSharePercent(0, 100)).toBe('0%');
    expect(formatSharePercent(6, 2278)).toBe('<1%');
    expect(formatSharePercent(15, 2278)).toBe('<1%');
    expect(formatSharePercent(27, 2278)).toBe('1%');
    expect(formatSharePercent(1671, 2278)).toBe('73%');
  });
});

describe('aggregate time calculation audit fixes', () => {
  it('collapses cumulative snapshots sharing the same device and startedAt, keeping different devices separate', () => {
    const res = deduplicateActivityIntervals([
      mkEntry({ id: '1', deviceId: 'dev-1', appName: 'ChatGPT', startedAt: '2026-12-30T04:12:00.000Z', endedAt: '2026-12-30T04:13:00.000Z', durationSeconds: 60 }),
      mkEntry({ id: '2', deviceId: 'dev-1', appName: 'ChatGPT', startedAt: '2026-12-30T04:12:00.000Z', endedAt: '2026-12-30T04:18:00.000Z', durationSeconds: 360 }),
      // Older out-of-order snapshot arrives after newer 360s — must NOT overwrite 360s!
      mkEntry({ id: '3', deviceId: 'dev-1', appName: 'ChatGPT', startedAt: '2026-12-30T04:12:00.000Z', endedAt: '2026-12-30T04:14:00.000Z', durationSeconds: 120 }),
      // Different paired device at exact same second — must NOT merge with dev-1!
      mkEntry({ id: '4', deviceId: 'dev-2', appName: 'ChatGPT', startedAt: '2026-12-30T04:12:00.000Z', endedAt: '2026-12-30T04:16:00.000Z', durationSeconds: 240 }),
    ]);
    // dev-1 keeps 360s + dev-2 keeps 240s = 600s (10m)
    expect(res.totalActiveSeconds).toBe(600);
    expect(res.byAppSeconds.get('ChatGPT')).toBe(600);
  });

  it('uses measured durationSeconds for wide-span aggregates and idle blocks instead of bounding span', () => {
    const res = deduplicateActivityIntervals([
      mkEntry({
        id: 'wt',
        appName: 'WindowsTerminal',
        category: 'coding',
        startedAt: '2026-12-29T11:22:00.000Z',
        endedAt: '2026-12-29T18:43:00.000Z', // 441 min bounding span!
        durationSeconds: 180, // actual measured 3 min!
        isAggregate: true,
      }),
      mkEntry({
        id: 'arc-code',
        appName: 'Code',
        projectId: 'proj-arc',
        projectName: 'ARC',
        category: 'coding',
        startedAt: '2026-12-29T11:13:00.000Z',
        endedAt: '2026-12-29T17:28:00.000Z', // 375 min bounding span!
        durationSeconds: 330, // actual measured 5.5 min!
        isAggregate: true,
      }),
      mkEntry({
        id: 'idle-1',
        appName: 'Idle',
        category: 'idle',
        isIdle: true,
        startedAt: '2026-12-28T08:31:00.000Z',
        endedAt: '2026-12-29T16:54:00.000Z', // 1943 min bounding span!
        durationSeconds: 33552, // actual measured 559.2 min!
        isAggregate: true,
      }),
    ]);
    // 180 + 330 = 510s (8.5m), NOT 441m+!
    expect(res.totalActiveSeconds).toBe(510);
    expect(res.byProjectSeconds.get('proj-arc')).toBe(330);
    expect(res.byAppSeconds.get('WindowsTerminal')).toBe(180);
    expect(res.idleSeconds).toBe(33552);
  });

  it('keeps toolbar and diagnostics capture badges identical in cloud mode', () => {
    const resolved = resolveEffectiveAgentStatus({
      agentOnline: false,
      connectionState: 'cloud_mode',
      cloudDevice: {
        id: 'dev-1',
        user_id: 'u1',
        device_name: 'My Windows PC',
        platform: 'windows',
        agent_version: '1.0.0',
        loopback_port: 47821,
        pairing_fingerprint: 'abc',
        status: 'online',
        freefall_available: false,
        wake_engine: 'hotkey',
        last_seen_at: new Date().toISOString(),
        capabilities: {},
        capture_state: 'capturing',
        freshness_state: 'online',
        last_seen_age_seconds: 10,
        is_live: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      status: undefined,
    });
    const badge = describeCaptureBadge({
      agentOnline: resolved.effectiveOnline,
      trackingEnabled: true,
      paused: false,
      status: resolved.effectiveStatus,
    });
    expect(badge).toEqual({ label: 'Capturing', tone: 'green' });
  });
});
