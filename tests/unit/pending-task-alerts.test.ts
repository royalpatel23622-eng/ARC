import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPendingTaskPushPayload,
  runPendingTaskPushReminder,
  summarizePendingWork,
} from '@/lib/push/pending-task-alerts';
import type {
  NotificationDelivery,
  NotificationPreference,
  PushSubscriptionRecord,
  Revision,
  Task,
} from '@/lib/types';

const ORIGINAL_ENV = { ...process.env };

const basePrefs: NotificationPreference = {
  id: 'pref-1',
  user_id: 'user-1',
  push_enabled: true,
  morning_briefing_enabled: true,
  morning_time: '07:00',
  nightly_review_enabled: true,
  nightly_time: '21:00',
  timezone: 'Asia/Kolkata',
  quiet_hours_enabled: true,
  quiet_hours_start: '22:30',
  quiet_hours_end: '06:30',
  categories: {
    briefings: true,
    calendar: true,
    study: true,
    tasks: true,
    business: true,
    gmail: true,
  },
  created_at: '2026-12-26T00:00:00.000Z',
  updated_at: '2026-12-26T00:00:00.000Z',
};

const sampleSub: PushSubscriptionRecord = {
  id: 'sub-1',
  user_id: 'user-1',
  endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint',
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
  device_label: 'Phone PWA',
  user_agent: 'Android',
  is_active: true,
  failure_count: 0,
  last_error_code: null,
  last_sent_at: null,
  created_at: '2026-12-26T00:00:00.000Z',
  updated_at: '2026-12-26T00:00:00.000Z',
};

const sampleTasks: Task[] = [
  {
    id: 't1',
    user_id: 'user-1',
    title: 'SECRET Investor Pitch Deck',
    description: '',
    status: 'todo',
    priority: 'urgent',
    start_date: null,
    due_date: '2026-12-20',
    estimated_minutes: 45,
    actual_minutes: null,
    is_top_three: true,
    project_id: null,
    goal_id: null,
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    completed_at: null,
    created_at: '2026-12-19T00:00:00.000Z',
    updated_at: '2026-12-19T00:00:00.000Z',
  },
  {
    id: 't2',
    user_id: 'user-1',
    title: 'Finish Optics DPP',
    description: '',
    status: 'todo',
    priority: 'high',
    start_date: null,
    due_date: '2026-12-26',
    estimated_minutes: 60,
    actual_minutes: null,
    is_top_three: false,
    project_id: null,
    goal_id: null,
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    completed_at: null,
    created_at: '2026-12-26T00:00:00.000Z',
    updated_at: '2026-12-26T00:00:00.000Z',
  },
];

const sampleRevisions: Revision[] = [
  {
    id: 'r1',
    user_id: 'user-1',
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    title: 'Secret Chapter Formulas',
    interval_days: 3,
    custom_intervals: [1, 3, 7],
    due_date: '2026-12-26',
    status: 'pending',
    confidence_before: 2,
    confidence_after: null,
    revision_count: 0,
    last_revised_at: null,
    created_at: '2026-12-26T00:00:00.000Z',
    updated_at: '2026-12-26T00:00:00.000Z',
  },
];

describe('pending-task-alerts', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'BTestPublicKeyValueForUnitTests1234567890';
    process.env.VAPID_PRIVATE_KEY = 'TestPrivateKeyValueForUnitTests';
    process.env.VAPID_SUBJECT = 'mailto:arc@example.com';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  it('builds privacy-safe count-only push payloads without leaking task titles', () => {
    const summary = summarizePendingWork(sampleTasks, sampleRevisions, '2026-12-26');
    expect(summary.openCount).toBe(2);
    expect(summary.overdueCount).toBe(1);
    expect(summary.dueTodayCount).toBe(1);
    expect(summary.dueRevisionsCount).toBe(1);

    const payload = buildPendingTaskPushPayload(summary, '2026-12-26', '2026-12-26T10:00:00.000Z');
    const serialized = JSON.stringify(payload);
    expect(payload.targetUrl).toBe('/tasks');
    expect(serialized).not.toContain('SECRET Investor Pitch Deck');
    expect(serialized).not.toContain('Secret Chapter Formulas');
    expect(payload.body).toContain('2 pending tasks');
    expect(payload.body).toContain('1 overdue');
    expect(payload.body).toContain('1 revision due');
  });

  it('enforces quiet hours & cooldown automatically, but dispatches anytime when manually triggered', async () => {
    const quietNow = new Date('2026-12-26T18:00:00.000Z'); // 23:30 IST (quiet hours)
    const sentPayloads: string[] = [];
    const recorded: NotificationDelivery[] = [];

    const quietOutcome = await runPendingTaskPushReminder({
      userId: 'user-1',
      preferences: basePrefs,
      tasks: sampleTasks,
      revisions: sampleRevisions,
      subscriptions: [sampleSub],
      recentDeliveries: [],
      now: quietNow,
      onSubscriptionResult: async () => {},
      recordDelivery: async (p) => {
        const d = { id: 'd1', user_id: 'user-1', created_at: quietNow.toISOString(), updated_at: quietNow.toISOString(), ...p };
        recorded.push(d);
        return d;
      },
      pushTransport: async (_s, json) => {
        sentPayloads.push(json);
        return { statusCode: 201 };
      },
    });
    expect(quietOutcome.action).toBe('quiet_hours');
    expect(sentPayloads).toHaveLength(0);

    // Manual trigger bypasses quiet hours and cooldown at ANY time
    const manualOutcome = await runPendingTaskPushReminder({
      userId: 'user-1',
      preferences: basePrefs,
      tasks: sampleTasks,
      revisions: sampleRevisions,
      subscriptions: [sampleSub],
      recentDeliveries: [],
      now: quietNow,
      ignoreQuietHours: true,
      ignoreCooldown: true,
      onSubscriptionResult: async () => {},
      recordDelivery: async (p) => {
        const d = { id: 'd2', user_id: 'user-1', created_at: quietNow.toISOString(), updated_at: quietNow.toISOString(), ...p };
        recorded.push(d);
        return d;
      },
      pushTransport: async (_s, json) => {
        sentPayloads.push(json);
        return { statusCode: 201 };
      },
    });
    expect(manualOutcome.action).toBe('dispatched');
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]).not.toContain('SECRET Investor Pitch Deck');

    // Subsequent automatic run inside cooldown is skipped
    const cooldownOutcome = await runPendingTaskPushReminder({
      userId: 'user-1',
      preferences: { ...basePrefs, quiet_hours_enabled: false },
      tasks: sampleTasks,
      revisions: sampleRevisions,
      subscriptions: [sampleSub],
      recentDeliveries: recorded,
      now: new Date(quietNow.getTime() + 30 * 60_000),
      onSubscriptionResult: async () => {},
      recordDelivery: async () => recorded[0],
      pushTransport: async () => ({ statusCode: 201 }),
    });
    expect(cooldownOutcome.action).toBe('cooldown');

    // Skips cleanly when nothing is pending
    const emptyOutcome = await runPendingTaskPushReminder({
      userId: 'user-1',
      preferences: basePrefs,
      tasks: [],
      revisions: [],
      subscriptions: [sampleSub],
      recentDeliveries: [],
      now: quietNow,
      ignoreQuietHours: true,
      ignoreCooldown: true,
      onSubscriptionResult: async () => {},
      recordDelivery: async () => recorded[0],
    });
    expect(emptyOutcome.action).toBe('no_pending_items');
  });
});
