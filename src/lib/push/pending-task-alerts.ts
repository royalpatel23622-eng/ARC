import { randomUUID } from 'node:crypto';
import { formatLocalDate, partitionRevisions } from '@/lib/domain/calculations';
import { resolveSafeTimeZone } from '@/lib/integrations/calendar-time';
import {
  DEFAULT_CATEGORY_PREFERENCES,
  dispatchWebPushNotifications,
  isWithinQuietHours,
  type PushTransportFn,
} from '@/lib/push/web-push-service';
import type {
  NotificationDelivery,
  NotificationPreference,
  PushSubscriptionRecord,
  Revision,
  Task,
} from '@/lib/types';

export const DEFAULT_REMINDER_COOLDOWN_MINUTES = 180;

export interface PendingWorkSummary {
  openCount: number;
  overdueCount: number;
  dueTodayCount: number;
  urgentCount: number;
  dueRevisionsCount: number;
  totalActionable: number;
}

export function summarizePendingWork(
  tasks: readonly Task[],
  revisions: readonly Revision[],
  todayDate: string
): PendingWorkSummary {
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const overdueCount = openTasks.filter(
    (t) => Boolean(t.due_date && t.due_date < todayDate)
  ).length;
  const dueTodayCount = openTasks.filter((t) => t.due_date === todayDate).length;
  const urgentCount = openTasks.filter(
    (t) => t.priority === 'urgent' || t.priority === 'high'
  ).length;
  const partitioned = partitionRevisions(
    revisions.slice() as Revision[],
    todayDate
  );
  const dueRevisionsCount =
    partitioned.overdue.length + partitioned.dueToday.length;

  return {
    openCount: openTasks.length,
    overdueCount,
    dueTodayCount,
    urgentCount,
    dueRevisionsCount,
    totalActionable: openTasks.length + dueRevisionsCount,
  };
}

/**
 * Privacy-safe push copy: contains ONLY aggregate counts and generic prompts.
 * Never includes task titles, email subjects, or personal names on lock screens.
 */
export function buildPendingTaskPushPayload(
  summary: PendingWorkSummary,
  todayDate: string,
  nowIso: string
): {
  title: string;
  body: string;
  targetUrl: string;
  tag: string;
  timestamp: string;
} {
  const title =
    summary.overdueCount > 0
      ? `ARC Check-in · ${summary.overdueCount} overdue`
      : summary.dueTodayCount > 0
        ? `ARC Check-in · ${summary.dueTodayCount} due today`
        : 'ARC Pending Task Nudge';

  const parts: string[] = [];
  if (summary.openCount > 0) {
    parts.push(`${summary.openCount} pending task${summary.openCount === 1 ? '' : 's'}`);
  }
  if (summary.overdueCount > 0) {
    parts.push(`${summary.overdueCount} overdue`);
  } else if (summary.urgentCount > 0) {
    parts.push(`${summary.urgentCount} high priority`);
  }
  if (summary.dueRevisionsCount > 0) {
    parts.push(
      `${summary.dueRevisionsCount} revision${summary.dueRevisionsCount === 1 ? '' : 's'} due`
    );
  }

  const body =
    parts.length > 0
      ? `${parts.join(' · ')}. Tap to knock out one right now.`
      : 'Everything looks clear — tap to check your board.';

  return {
    title: title.slice(0, 120),
    body: body.slice(0, 190),
    targetUrl: '/tasks',
    tag: `arc-pending-tasks-${todayDate}`,
    timestamp: nowIso,
  };
}

export interface PendingTaskReminderOutcome {
  action:
    | 'dispatched'
    | 'no_pending_items'
    | 'disabled'
    | 'quiet_hours'
    | 'cooldown'
    | 'no_devices'
    | 'failed';
  summary: PendingWorkSummary;
  attempted: number;
  succeeded: number;
  lastErrorCode: string | null;
  delivery: NotificationDelivery | null;
}

export async function runPendingTaskPushReminder(params: {
  userId: string;
  preferences: NotificationPreference;
  tasks: readonly Task[];
  revisions: readonly Revision[];
  subscriptions: readonly PushSubscriptionRecord[];
  recentDeliveries: readonly NotificationDelivery[];
  now?: Date;
  ignoreQuietHours?: boolean;
  ignoreCooldown?: boolean;
  cooldownMinutes?: number;
  pushTransport?: PushTransportFn;
  retryDelayMs?: number;
  onSubscriptionResult: (
    sub: PushSubscriptionRecord,
    patch: {
      is_active: boolean;
      failure_count: number;
      last_error_code: string | null;
      last_sent_at?: string | null;
    }
  ) => Promise<void>;
  recordDelivery: (payload: {
    report_id: string | null;
    delivery_key: string;
    channel: 'web_push' | 'in_app';
    notification_type: 'reminder';
    title: string;
    body: string;
    target_url: string;
    status: NotificationDelivery['status'];
    attempt_count: number;
    devices_attempted: number;
    devices_succeeded: number;
    last_error_code: string | null;
    scheduled_for: string | null;
    delivered_at: string | null;
  }) => Promise<NotificationDelivery>;
}): Promise<PendingTaskReminderOutcome> {
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const tz = resolveSafeTimeZone(params.preferences.timezone || 'Asia/Kolkata');
  const todayDate = formatLocalDate(now, tz);
  const summary = summarizePendingWork(params.tasks, params.revisions, todayDate);

  const categories = {
    ...DEFAULT_CATEGORY_PREFERENCES,
    ...(params.preferences.categories || {}),
  };

  if (!params.ignoreCooldown && (!params.preferences.push_enabled || !categories.tasks)) {
    return {
      action: 'disabled',
      summary,
      attempted: 0,
      succeeded: 0,
      lastErrorCode: !params.preferences.push_enabled
        ? 'push_disabled'
        : 'tasks_category_disabled',
      delivery: null,
    };
  }

  if (summary.totalActionable === 0) {
    return {
      action: 'no_pending_items',
      summary,
      attempted: 0,
      succeeded: 0,
      lastErrorCode: null,
      delivery: null,
    };
  }

  if (!params.ignoreQuietHours && isWithinQuietHours(params.preferences, now)) {
    return {
      action: 'quiet_hours',
      summary,
      attempted: 0,
      succeeded: 0,
      lastErrorCode: 'quiet_hours_active',
      delivery: null,
    };
  }

  const cooldownMs =
    Math.max(15, params.cooldownMinutes ?? DEFAULT_REMINDER_COOLDOWN_MINUTES) *
    60_000;

  if (!params.ignoreCooldown) {
    const recentSent = params.recentDeliveries.some((d) => {
      if (d.notification_type !== 'reminder') return false;
      if (d.status !== 'sent' && d.status !== 'partial_failure') return false;
      const ts = Date.parse(d.delivered_at || d.created_at);
      return Number.isFinite(ts) && now.getTime() - ts < cooldownMs;
    });
    if (recentSent) {
      return {
        action: 'cooldown',
        summary,
        attempted: 0,
        succeeded: 0,
        lastErrorCode: 'cooldown_active',
        delivery: null,
      };
    }
  }

  const activeSubs = params.subscriptions.filter((s) => s.is_active);
  if (activeSubs.length === 0) {
    return {
      action: 'no_devices',
      summary,
      attempted: 0,
      succeeded: 0,
      lastErrorCode: 'no_active_devices',
      delivery: null,
    };
  }

  const copy = buildPendingTaskPushPayload(summary, todayDate, nowIso);
  const dispatchResult = await dispatchWebPushNotifications({
    subscriptions: activeSubs,
    payload: {
      title: copy.title,
      body: copy.body,
      reportId: null,
      reportType: 'reminder',
      targetUrl: copy.targetUrl,
      tag: copy.tag,
      timestamp: copy.timestamp,
    },
    transport: params.pushTransport,
    retryDelayMs: params.retryDelayMs,
    onSubscriptionResult: params.onSubscriptionResult,
  });

  const status: NotificationDelivery['status'] =
    !dispatchResult.configured || dispatchResult.succeeded === 0
      ? 'failed'
      : dispatchResult.succeeded === dispatchResult.attempted
        ? 'sent'
        : 'partial_failure';

  const delivery = await params.recordDelivery({
    report_id: null,
    delivery_key: `reminder:${todayDate}:${Date.now()}:${randomUUID().slice(0, 8)}`,
    channel: 'web_push',
    notification_type: 'reminder',
    title: copy.title,
    body: copy.body,
    target_url: copy.targetUrl,
    status,
    attempt_count: dispatchResult.attemptsUsed,
    devices_attempted: dispatchResult.attempted,
    devices_succeeded: dispatchResult.succeeded,
    last_error_code: dispatchResult.lastErrorCode,
    scheduled_for: nowIso,
    delivered_at: dispatchResult.succeeded > 0 ? nowIso : null,
  });

  return {
    action: dispatchResult.succeeded > 0 ? 'dispatched' : 'failed',
    summary,
    attempted: dispatchResult.attempted,
    succeeded: dispatchResult.succeeded,
    lastErrorCode: dispatchResult.lastErrorCode,
    delivery,
  };
}
