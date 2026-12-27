import type { BriefingStoreAdapter } from '@/lib/briefings/cron-store';
import { wrapBriefingStageError } from '@/lib/briefings/diagnostics';
import { generateAndSaveBriefingReport } from '@/lib/briefings/generator';
import type { GmailFetcherFn } from '@/lib/briefings/gmail-highlights';
import { formatLocalDate } from '@/lib/domain/calculations';
import {
  resolveSafeTimeZone,
  zonedDateTimeToIso,
} from '@/lib/integrations/calendar-time';
import {
  DEFAULT_CATEGORY_PREFERENCES,
  dispatchWebPushNotifications,
  isWithinQuietHours,
  type PushTransportFn,
} from '@/lib/push/web-push-service';
import type {
  BriefingReport,
  BriefingReportType,
  NotificationDelivery,
  NotificationPreference,
  Profile,
} from '@/lib/types';

export const EARLY_TOLERANCE_MINUTES = 2;
export const CATCHUP_WINDOW_MINUTES = 180; // 3 hours missed-schedule catchup window; older runs are marked stale
export const MAX_SCHEDULED_RETRY_ATTEMPTS = 3;

export interface BriefingSlotEvaluation {
  reportType: BriefingReportType;
  deliveryKey: string;
  action:
    | 'not_due_yet'
    | 'already_handled'
    | 'disabled'
    | 'quiet_hours'
    | 'stale_cutoff'
    | 'dispatched'
    | 'no_devices'
    | 'retry_failed';
  reportId: string | null;
  delivery: NotificationDelivery | null;
}

export interface RunUserBriefingScheduleResult {
  userId: string;
  reportDate: string;
  timezone: string;
  slots: BriefingSlotEvaluation[];
}

function buildSafePushAnnouncement(report: BriefingReport): {
  title: string;
  body: string;
  targetUrl: string;
  tag: string;
} {
  // Privacy rule: NEVER leak personal email subjects, calendar attendee names, or task contents in push payload!
  const openCount = report.sections.prioritiesAndTasks.totalOpenCount;
  const overdueCount = report.sections.prioritiesAndTasks.overdue.length;
  const eventCount = report.sections.calendarSummary.events.length;
  const unreadEmailCount = report.sections.gmailHighlights.connected
    ? report.sections.gmailHighlights.messages.filter((m) => m.isUnread !== false).length
    : 0;
  const completedCount = report.sections.prioritiesAndTasks.completedToday?.length || 0;
  const studyMinutes = report.sections.studySummary.completedTodayMinutes;

  if (report.report_type === 'morning') {
    const bits: string[] = [];
    if (eventCount > 0) bits.push(`${eventCount} calendar event${eventCount === 1 ? '' : 's'}`);
    if (openCount > 0) {
      bits.push(
        `${openCount} task${openCount === 1 ? '' : 's'}${overdueCount > 0 ? ` (${overdueCount} overdue)` : ''}`
      );
    }
    if (unreadEmailCount > 0) {
      bits.push(`${unreadEmailCount} unread email${unreadEmailCount === 1 ? '' : 's'}`);
    }
    const hook =
      bits.length > 0
        ? `${bits.join(' · ')}. Tap to launch your plan.`
        : 'Your morning schedule, priorities & study briefing is ready. Tap to open ARC.';
    return {
      title: `ARC Morning Launch · ${report.report_date}`,
      body: hook.slice(0, 190),
      targetUrl: `/briefings?reportId=${encodeURIComponent(report.id)}&autoplay=1`,
      tag: `arc-briefing-${report.report_type}-${report.report_date}`,
    };
  }

  const nightlyBits: string[] = [];
  if (completedCount > 0) {
    nightlyBits.push(`${completedCount} task${completedCount === 1 ? '' : 's'} closed`);
  }
  if (studyMinutes > 0) {
    nightlyBits.push(`${studyMinutes}m focus logged`);
  }
  if (overdueCount > 0) {
    nightlyBits.push(`${overdueCount} overdue left`);
  }
  const nightlyHook =
    nightlyBits.length > 0
      ? `${nightlyBits.join(' · ')}. Tap for your verdict & tomorrow preview.`
      : 'Your nightly review & tomorrow preview is ready. Tap to open ARC.';

  return {
    title: `ARC Nightly Debrief · ${report.report_date}`,
    body: nightlyHook.slice(0, 190),
    targetUrl: `/briefings?reportId=${encodeURIComponent(report.id)}&autoplay=1`,
    tag: `arc-briefing-${report.report_type}-${report.report_date}`,
  };
}

export async function runScheduledBriefingsForUser(params: {
  store: BriefingStoreAdapter;
  userId: string;
  profile: Profile;
  preferences: NotificationPreference;
  now?: Date;
  pushTransport?: PushTransportFn;
  gmailFetcher?: GmailFetcherFn;
  retryDelayMs?: number;
}): Promise<RunUserBriefingScheduleResult> {
  const now = params.now || new Date();
  const tz = resolveSafeTimeZone(
    params.preferences.timezone || params.profile.timezone || 'Asia/Kolkata'
  );
  const reportDate = formatLocalDate(now, tz);

  const categories = {
    ...DEFAULT_CATEGORY_PREFERENCES,
    ...(params.preferences.categories || {}),
  };

  const slotsConfig: Array<{
    reportType: BriefingReportType;
    notificationType: 'morning_briefing' | 'nightly_review';
    enabled: boolean;
    timeHHMM: string;
  }> = [
    {
      reportType: 'morning',
      notificationType: 'morning_briefing',
      enabled: params.preferences.morning_briefing_enabled,
      timeHHMM: params.preferences.morning_time || '07:00',
    },
    {
      reportType: 'nightly',
      notificationType: 'nightly_review',
      enabled: params.preferences.nightly_review_enabled,
      timeHHMM: params.preferences.nightly_time || '21:00',
    },
  ];

  const slotResults: BriefingSlotEvaluation[] = [];

  for (const slot of slotsConfig) {
    const deliveryKey = `${reportDate}:${slot.reportType}`;

    if (!slot.enabled) {
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'disabled',
        reportId: null,
        delivery: null,
      });
      continue;
    }

    let scheduledIso = '';
    let scheduledMs = 0;
    let diffMinutes = 0;
    try {
      scheduledIso = zonedDateTimeToIso(reportDate, slot.timeHHMM, tz);
      scheduledMs = Date.parse(scheduledIso);
      diffMinutes = (now.getTime() - scheduledMs) / 60_000;
    } catch (err) {
      throw wrapBriefingStageError('schedule_window', err, 'notification_preferences');
    }

    if (diffMinutes < -EARLY_TOLERANCE_MINUTES) {
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'not_due_yet',
        reportId: null,
        delivery: null,
      });
      continue;
    }

    const existingDelivery = await params.store
      .getDeliveryByKey(params.userId, deliveryKey, 'web_push')
      .catch((err) => {
        throw wrapBriefingStageError('delivery_lookup', err, 'notification_deliveries');
      });

    if (existingDelivery) {
      const terminalStatuses = new Set([
        'sent',
        'partial_failure',
        'skipped_quiet_hours',
        'skipped_stale',
        'skipped_disabled',
      ]);
      const retryExhausted =
        existingDelivery.status === 'failed' &&
        existingDelivery.attempt_count >= MAX_SCHEDULED_RETRY_ATTEMPTS;

      if (terminalStatuses.has(existingDelivery.status) || retryExhausted) {
        slotResults.push({
          reportType: slot.reportType,
          deliveryKey,
          action: 'already_handled',
          reportId: existingDelivery.report_id,
          delivery: existingDelivery,
        });
        continue;
      }
    }

    // Stale cutoff protection (do not dispatch outdated morning alert hours/days late)
    if (diffMinutes > CATCHUP_WINDOW_MINUTES) {
      const skipped = await params.store.upsertNotificationDelivery(
        params.userId,
        deliveryKey,
        'web_push',
        {
          report_id: existingDelivery?.report_id || null,
          notification_type: slot.notificationType,
          title:
            slot.reportType === 'morning'
              ? `ARC Morning Briefing · ${reportDate}`
              : `ARC Nightly Review · ${reportDate}`,
          body: 'Skipped because current time exceeded catch-up window.',
          target_url: '/briefings',
          status: 'skipped_stale',
          attempt_count: existingDelivery?.attempt_count || 0,
          devices_attempted: 0,
          devices_succeeded: 0,
          last_error_code: 'stale_window_exceeded',
          scheduled_for: scheduledIso,
          delivered_at: null,
        }
      );
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'stale_cutoff',
        reportId: skipped.report_id,
        delivery: skipped,
      });
      continue;
    }

    // Always generate/refresh the factual report when inside the valid scheduled/catchup window
    const report = await generateAndSaveBriefingReport({
      store: params.store,
      userId: params.userId,
      profile: params.profile,
      reportType: slot.reportType,
      generatedBy: diffMinutes > 15 ? 'catchup' : 'scheduled',
      timeZone: tz,
      reportDate,
      gmailFetcher: params.gmailFetcher,
    });

    const announcement = buildSafePushAnnouncement(report);

    if (!params.preferences.push_enabled || !categories.briefings) {
      const skipped = await params.store.upsertNotificationDelivery(
        params.userId,
        deliveryKey,
        'web_push',
        {
          report_id: report.id,
          notification_type: slot.notificationType,
          title: announcement.title,
          body: announcement.body,
          target_url: announcement.targetUrl,
          status: 'skipped_disabled',
          attempt_count: existingDelivery?.attempt_count || 0,
          devices_attempted: 0,
          devices_succeeded: 0,
          last_error_code: !params.preferences.push_enabled
            ? 'push_disabled'
            : 'briefing_category_disabled',
          scheduled_for: scheduledIso,
          delivered_at: null,
        }
      );
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'disabled',
        reportId: report.id,
        delivery: skipped,
      });
      continue;
    }

    if (isWithinQuietHours(params.preferences, now)) {
      const skipped = await params.store.upsertNotificationDelivery(
        params.userId,
        deliveryKey,
        'web_push',
        {
          report_id: report.id,
          notification_type: slot.notificationType,
          title: announcement.title,
          body: announcement.body,
          target_url: announcement.targetUrl,
          status: 'skipped_quiet_hours',
          attempt_count: existingDelivery?.attempt_count || 0,
          devices_attempted: 0,
          devices_succeeded: 0,
          last_error_code: 'quiet_hours_active',
          scheduled_for: scheduledIso,
          delivered_at: null,
        }
      );
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'quiet_hours',
        reportId: report.id,
        delivery: skipped,
      });
      continue;
    }

    const subscriptions = await params.store
      .listPushSubscriptions(params.userId)
      .catch((err) => {
        throw wrapBriefingStageError('push_subscriptions_read', err, 'push_subscriptions');
      });
    const activeSubs = subscriptions.filter((s) => s.is_active);
    if (activeSubs.length === 0) {
      const skipped = await params.store.upsertNotificationDelivery(
        params.userId,
        deliveryKey,
        'web_push',
        {
          report_id: report.id,
          notification_type: slot.notificationType,
          title: announcement.title,
          body: announcement.body,
          target_url: announcement.targetUrl,
          status: 'skipped_no_devices',
          attempt_count: existingDelivery?.attempt_count || 0,
          devices_attempted: 0,
          devices_succeeded: 0,
          last_error_code: 'no_active_devices',
          scheduled_for: scheduledIso,
          delivered_at: null,
        }
      );
      slotResults.push({
        reportType: slot.reportType,
        deliveryKey,
        action: 'no_devices',
        reportId: report.id,
        delivery: skipped,
      });
      continue;
    }

    const dispatchResult = await dispatchWebPushNotifications({
      subscriptions: activeSubs,
      payload: {
        title: announcement.title,
        body: announcement.body,
        reportId: report.id,
        reportType: slot.reportType,
        targetUrl: announcement.targetUrl,
        tag: announcement.tag,
        timestamp: now.toISOString(),
      },
      transport: params.pushTransport,
      retryDelayMs: params.retryDelayMs,
      onSubscriptionResult: async (sub, patch) => {
        try {
          await params.store.updatePushSubscription(params.userId, sub.id, patch);
        } catch (err) {
          throw wrapBriefingStageError('push_subscription_update', err, 'push_subscriptions');
        }
      },
    }).catch((err) => {
      throw wrapBriefingStageError('web_push_dispatch', err);
    });

    const nextAttemptCount = (existingDelivery?.attempt_count || 0) + 1;
    const status =
      !dispatchResult.configured || dispatchResult.succeeded === 0
        ? 'failed'
        : dispatchResult.succeeded === dispatchResult.attempted
          ? 'sent'
          : 'partial_failure';

    const delivery = await params.store
      .upsertNotificationDelivery(
        params.userId,
        deliveryKey,
        'web_push',
        {
          report_id: report.id,
          notification_type: slot.notificationType,
          title: announcement.title,
          body: announcement.body,
          target_url: announcement.targetUrl,
          status,
          attempt_count: nextAttemptCount,
          devices_attempted: dispatchResult.attempted,
          devices_succeeded: dispatchResult.succeeded,
          last_error_code: dispatchResult.lastErrorCode,
          scheduled_for: scheduledIso,
          delivered_at: dispatchResult.succeeded > 0 ? now.toISOString() : null,
        }
      )
      .catch((err) => {
        throw wrapBriefingStageError('delivery_upsert', err, 'notification_deliveries');
      });

    slotResults.push({
      reportType: slot.reportType,
      deliveryKey,
      action: status === 'failed' ? 'retry_failed' : 'dispatched',
      reportId: report.id,
      delivery,
    });
  }

  return {
    userId: params.userId,
    reportDate,
    timezone: tz,
    slots: slotResults,
  };
}
