import { sendNotification } from 'web-push';
import { z } from 'zod';
import { getWebPushConfig } from '@/lib/config';
import type { ArcRepository } from '@/lib/db/repository';
import { extractZonedParts, resolveSafeTimeZone } from '@/lib/integrations/calendar-time';
import {
  type PushVaultOptions,
  upsertUserPushSubscription,
} from '@/lib/push/push-vault';
import type {
  NotificationCategoryPreferences,
  NotificationDelivery,
  NotificationPreference,
  PushSubscriptionRecord,
} from '@/lib/types';

export const TRUSTED_PUSH_HOST_EXACT = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
]);

export const TRUSTED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com',
  '.push.opera.com',
];

function isIpLiteralHostname(hostname: string): boolean {
  if (!hostname) return true;
  if (hostname.startsWith('[') || hostname.includes(':')) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

export function isTrustedPushEndpointUrl(rawEndpoint: string): boolean {
  try {
    const parsed = new URL((rawEndpoint || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;

    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isIpLiteralHostname(host)
    ) {
      return false;
    }

    if (TRUSTED_PUSH_HOST_EXACT.has(host)) return true;
    return TRUSTED_PUSH_HOST_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length
    );
  } catch {
    return false;
  }
}

export const DEFAULT_CATEGORY_PREFERENCES: NotificationCategoryPreferences = {
  briefings: true,
  calendar: true,
  study: true,
  tasks: true,
  business: true,
  gmail: true,
};

export const TIME_HHMM_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export const pushSubscriptionInputSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .min(10)
    .max(2048)
    .refine(
      isTrustedPushEndpointUrl,
      'Push endpoint must be a valid HTTPS URL from a supported browser push service.'
    ),
  keys: z
    .object({
      p256dh: z.string().trim().min(16).max(512),
      auth: z.string().trim().min(8).max(256),
    })
    .strict(),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  userAgent: z.string().trim().max(300).optional(),
});

export const notificationPreferencePatchSchema = z.object({
  push_enabled: z.boolean().optional(),
  morning_briefing_enabled: z.boolean().optional(),
  morning_time: z.string().regex(TIME_HHMM_REGEX, 'Use HH:MM 24-hour format.').optional(),
  nightly_review_enabled: z.boolean().optional(),
  nightly_time: z.string().regex(TIME_HHMM_REGEX, 'Use HH:MM 24-hour format.').optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  quiet_hours_enabled: z.boolean().optional(),
  quiet_hours_start: z.string().regex(TIME_HHMM_REGEX, 'Use HH:MM 24-hour format.').optional(),
  quiet_hours_end: z.string().regex(TIME_HHMM_REGEX, 'Use HH:MM 24-hour format.').optional(),
  categories: z
    .object({
      briefings: z.boolean().optional(),
      calendar: z.boolean().optional(),
      study: z.boolean().optional(),
      tasks: z.boolean().optional(),
      business: z.boolean().optional(),
      gmail: z.boolean().optional(),
    })
    .optional(),
});

export interface SafePushSubscriptionDto {
  id: string;
  device_label: string;
  endpoint_host: string;
  is_active: boolean;
  failure_count: number;
  last_error_code: string | null;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SafeNotificationDeliveryDto {
  id: string;
  report_id: string | null;
  notification_type: NotificationDelivery['notification_type'];
  title: string;
  target_url: string;
  status: NotificationDelivery['status'];
  attempt_count: number;
  devices_attempted: number;
  devices_succeeded: number;
  last_error_code: string | null;
  scheduled_for: string | null;
  delivered_at: string | null;
  created_at: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  reportId: string | null;
  reportType: 'morning' | 'nightly' | 'test' | 'reminder';
  targetUrl: string;
  tag: string;
  timestamp: string;
}

export interface PushTransportResult {
  statusCode?: number;
}

export type PushTransportFn = (
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  },
  payloadJson: string,
  options: {
    TTL: number;
    urgency: 'very-low' | 'low' | 'normal' | 'high';
    vapidDetails: {
      subject: string;
      publicKey: string;
      privateKey: string;
    };
  }
) => Promise<PushTransportResult>;

export function sanitizeInternalTargetUrl(targetUrl: string): string {
  const trimmed = (targetUrl || '').trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\')
  ) {
    return '/briefings';
  }
  try {
    const parsed = new URL(trimmed, 'http://arc.local');
    if (parsed.origin !== 'http://arc.local') return '/briefings';
    if (parsed.pathname === '/briefings') {
      const reportId = parsed.searchParams.get('reportId');
      const wantsAutoplay = parsed.searchParams.get('autoplay') === '1';
      const qs = new URLSearchParams();
      if (reportId && /^[A-Za-z0-9_-]{1,120}$/.test(reportId)) {
        qs.set('reportId', reportId);
      }
      if (wantsAutoplay) {
        qs.set('autoplay', '1');
      }
      const query = qs.toString();
      return query ? `/briefings?${query}` : '/briefings';
    }
    if (parsed.pathname === '/settings') {
      return '/settings';
    }
    if (parsed.pathname === '/tasks') {
      return '/tasks';
    }
    if (parsed.pathname === '/study') {
      return '/study';
    }
    return '/briefings';
  } catch {
    return '/briefings';
  }
}

export function extractEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return 'unknown-endpoint';
  }
}

export function inferDeviceLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes('android') && ua.includes('samsung')) return 'Samsung Galaxy (Android)';
  if (ua.includes('android')) return 'Android Device';
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('windows')) return 'Windows Browser';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac Browser';
  if (ua.includes('linux')) return 'Linux Browser';
  return 'Browser Device';
}

export function toSafePushSubscriptionDto(
  record: PushSubscriptionRecord
): SafePushSubscriptionDto {
  return {
    id: record.id,
    device_label: record.device_label || 'Browser Device',
    endpoint_host: extractEndpointHost(record.endpoint),
    is_active: Boolean(record.is_active),
    failure_count: Number(record.failure_count || 0),
    last_error_code: record.last_error_code || null,
    last_sent_at: record.last_sent_at || null,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

export function toSafeNotificationDeliveryDto(
  record: NotificationDelivery
): SafeNotificationDeliveryDto {
  return {
    id: record.id,
    report_id: record.report_id || null,
    notification_type: record.notification_type,
    title: record.title,
    target_url: sanitizeInternalTargetUrl(record.target_url),
    status: record.status,
    attempt_count: record.attempt_count,
    devices_attempted: record.devices_attempted,
    devices_succeeded: record.devices_succeeded,
    last_error_code: record.last_error_code || null,
    scheduled_for: record.scheduled_for || null,
    delivered_at: record.delivered_at || null,
    created_at: record.created_at,
  };
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr || '0', 10);
  const m = Number.parseInt(mStr || '0', 10);
  return h * 60 + m;
}

export function isWithinQuietHours(
  pref: Pick<
    NotificationPreference,
    'quiet_hours_enabled' | 'quiet_hours_start' | 'quiet_hours_end' | 'timezone'
  >,
  now = new Date()
): boolean {
  if (!pref.quiet_hours_enabled) return false;
  const tz = resolveSafeTimeZone(pref.timezone || 'Asia/Kolkata');
  const parts = extractZonedParts(now.toISOString(), tz);
  if (!parts) return false;
  const currentMinutes = parts.hour * 60 + parts.minute;
  const startMinutes = parseTimeToMinutes(pref.quiet_hours_start || '22:30');
  const endMinutes = parseTimeToMinutes(pref.quiet_hours_end || '06:30');

  if (startMinutes === endMinutes) return false;
  if (startMinutes < endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
  // Overnight wrap-around (e.g. 22:30 -> 06:30)
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

export async function getOrCreateNotificationPreferences(
  repo: ArcRepository,
  userId: string
): Promise<NotificationPreference> {
  const existing = await repo.list('notification_preferences', userId);
  if (existing.length > 0) {
    const pref = existing[0];
    return {
      ...pref,
      categories: {
        ...DEFAULT_CATEGORY_PREFERENCES,
        ...(pref.categories || {}),
      },
    };
  }

  return repo.insert('notification_preferences', userId, {
    push_enabled: false,
    morning_briefing_enabled: true,
    morning_time: '07:00',
    nightly_review_enabled: true,
    nightly_time: '21:00',
    timezone: 'Asia/Kolkata',
    quiet_hours_enabled: true,
    quiet_hours_start: '22:30',
    quiet_hours_end: '06:30',
    categories: { ...DEFAULT_CATEGORY_PREFERENCES },
  });
}

export async function updateNotificationPreferences(
  repo: ArcRepository,
  userId: string,
  rawPatch: unknown
): Promise<NotificationPreference> {
  const parsed = notificationPreferencePatchSchema.parse(rawPatch);
  const current = await getOrCreateNotificationPreferences(repo, userId);

  const safeTz = parsed.timezone
    ? resolveSafeTimeZone(parsed.timezone)
    : current.timezone;

  const updatedCategories: NotificationCategoryPreferences = {
    ...DEFAULT_CATEGORY_PREFERENCES,
    ...(current.categories || {}),
    ...(parsed.categories || {}),
  };

  const updated = await repo.update('notification_preferences', userId, current.id, {
    push_enabled: parsed.push_enabled ?? current.push_enabled,
    morning_briefing_enabled:
      parsed.morning_briefing_enabled ?? current.morning_briefing_enabled,
    morning_time: parsed.morning_time ?? current.morning_time,
    nightly_review_enabled:
      parsed.nightly_review_enabled ?? current.nightly_review_enabled,
    nightly_time: parsed.nightly_time ?? current.nightly_time,
    timezone: safeTz,
    quiet_hours_enabled: parsed.quiet_hours_enabled ?? current.quiet_hours_enabled,
    quiet_hours_start: parsed.quiet_hours_start ?? current.quiet_hours_start,
    quiet_hours_end: parsed.quiet_hours_end ?? current.quiet_hours_end,
    categories: updatedCategories,
  });

  if (!updated) {
    throw new Error('Failed to update notification preferences.');
  }
  return updated;
}

export async function upsertPushSubscription(
  userId: string,
  rawInput: unknown,
  opts?: PushVaultOptions
): Promise<PushSubscriptionRecord> {
  const input = pushSubscriptionInputSchema.parse(rawInput);
  const label =
    input.deviceLabel?.trim() || inferDeviceLabel(input.userAgent || '');

  return upsertUserPushSubscription(
    userId,
    {
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      deviceLabel: label,
      userAgent: input.userAgent || '',
    },
    opts
  );
}

function extractPushStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { statusCode?: unknown; status?: unknown };
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.status === 'number') return candidate.status;
  return null;
}

function classifyPushError(err: unknown): {
  errorCode: string;
  permanentGone: boolean;
  retryable: boolean;
} {
  const status = extractPushStatusCode(err);
  if (status === 410) {
    return { errorCode: 'subscription_gone_410', permanentGone: true, retryable: false };
  }
  if (status === 404) {
    return { errorCode: 'subscription_not_found_404', permanentGone: true, retryable: false };
  }
  if (status === 401 || status === 403) {
    return { errorCode: `vapid_rejected_${status}`, permanentGone: false, retryable: false };
  }
  if (status === 400 || status === 413) {
    return { errorCode: `push_bad_request_${status}`, permanentGone: false, retryable: false };
  }
  if (status === 429 || (status !== null && status >= 500)) {
    return { errorCode: `push_transient_${status}`, permanentGone: false, retryable: true };
  }
  return { errorCode: 'push_delivery_error', permanentGone: false, retryable: true };
}

const defaultPushTransport: PushTransportFn = async (subscription, payloadJson, options) => {
  return sendNotification(subscription, payloadJson, options);
};

export interface DispatchPushResult {
  configured: boolean;
  attempted: number;
  succeeded: number;
  deactivatedCount: number;
  attemptsUsed: number;
  lastErrorCode: string | null;
}

export async function dispatchWebPushNotifications(params: {
  subscriptions: PushSubscriptionRecord[];
  payload: WebPushPayload;
  onSubscriptionResult: (
    subscription: PushSubscriptionRecord,
    update: {
      is_active: boolean;
      failure_count: number;
      last_error_code: string | null;
      last_sent_at?: string | null;
    }
  ) => Promise<void>;
  transport?: PushTransportFn;
  maxAttemptsPerDevice?: number;
  retryDelayMs?: number;
}): Promise<DispatchPushResult> {
  const cfg = getWebPushConfig();
  if (!cfg.configured) {
    return {
      configured: false,
      attempted: 0,
      succeeded: 0,
      deactivatedCount: 0,
      attemptsUsed: 0,
      lastErrorCode: 'vapid_not_configured',
    };
  }

  const activeSubs = params.subscriptions.filter((sub) => sub.is_active);
  if (activeSubs.length === 0) {
    return {
      configured: true,
      attempted: 0,
      succeeded: 0,
      deactivatedCount: 0,
      attemptsUsed: 0,
      lastErrorCode: 'no_active_subscriptions',
    };
  }

  const safePayload: WebPushPayload = {
    title: params.payload.title.slice(0, 120),
    body: params.payload.body.slice(0, 200),
    reportId: params.payload.reportId,
    reportType: params.payload.reportType,
    targetUrl: sanitizeInternalTargetUrl(params.payload.targetUrl),
    tag: params.payload.tag.slice(0, 80),
    timestamp: params.payload.timestamp,
  };
  const payloadJson = JSON.stringify(safePayload);

  const sendFn = params.transport || defaultPushTransport;
  const maxAttempts = Math.max(1, params.maxAttemptsPerDevice ?? 2);
  const retryDelayMs = params.retryDelayMs ?? 150;

  let succeeded = 0;
  let deactivatedCount = 0;
  let totalAttempts = 0;
  let lastErrorCode: string | null = null;

  for (const sub of activeSubs) {
    let delivered = false;
    let errorInfo: { errorCode: string; permanentGone: boolean; retryable: boolean } | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      totalAttempts += 1;
      try {
        await sendFn(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payloadJson,
          {
            TTL: 3600,
            urgency: 'normal',
            vapidDetails: {
              subject: cfg.subject,
              publicKey: cfg.publicKey,
              privateKey: cfg.privateKey,
            },
          }
        );
        delivered = true;
        break;
      } catch (err) {
        errorInfo = classifyPushError(err);
        lastErrorCode = errorInfo.errorCode;
        if (!errorInfo.retryable || attempt >= maxAttempts) {
          break;
        }
        if (retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }
    }

    if (delivered) {
      succeeded += 1;
      await params.onSubscriptionResult(sub, {
        is_active: true,
        failure_count: 0,
        last_error_code: null,
        last_sent_at: new Date().toISOString(),
      });
    } else if (errorInfo) {
      const nextFailureCount = (sub.failure_count || 0) + 1;
      const shouldDeactivate = errorInfo.permanentGone || nextFailureCount >= 10;
      if (shouldDeactivate) deactivatedCount += 1;
      await params.onSubscriptionResult(sub, {
        is_active: !shouldDeactivate,
        failure_count: nextFailureCount,
        last_error_code: errorInfo.errorCode,
      });
    }
  }

  return {
    configured: true,
    attempted: activeSubs.length,
    succeeded,
    deactivatedCount,
    attemptsUsed: totalAttempts,
    lastErrorCode: succeeded === activeSubs.length ? null : lastErrorCode,
  };
}
