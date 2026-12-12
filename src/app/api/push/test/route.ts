import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus, isSupabaseConfigured } from '@/lib/config';
import { consumePushRateLimit } from '@/lib/push/push-rate-limit';
import {
  listUserPushSubscriptions,
  recordServerNotificationDelivery,
  updateUserPushSubscription,
} from '@/lib/push/push-vault';
import {
  dispatchWebPushNotifications,
  toSafeNotificationDeliveryDto,
} from '@/lib/push/web-push-service';

// Only allows selecting one of the user's own pre-registered device IDs;
// custom titles, bodies, URLs, or arbitrary endpoints are strictly rejected.
const testPushRequestSchema = z
  .object({
    subscriptionId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const runtime = getRuntimeStatus();
  if (!runtime.webPushConfigured) {
    return NextResponse.json(
      {
        error:
          runtime.webPushError ||
          'Web Push VAPID keys are not configured on the server.',
      },
      { status: 503 }
    );
  }

  if (isSupabaseConfigured() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    return NextResponse.json(
      {
        error:
          'SUPABASE_SERVICE_ROLE_KEY is required on the server for Web Push storage.',
      },
      { status: 503 }
    );
  }

  let rate;
  try {
    rate = await consumePushRateLimit({
      userId: auth.user.id,
      action: 'push_test',
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to verify rate limit state right now.' },
      { status: 503 }
    );
  }

  if (!rate.allowed) {
    return NextResponse.json(
      {
        error:
          rate.limitScope === 'daily_window'
            ? 'Daily test notification limit reached (10 per day). Try again tomorrow.'
            : 'Too many test notifications sent recently (max 3 per 10 minutes).',
        retryAfterSeconds: rate.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  let targetSubscriptionId: string | null = null;
  const rawText = await req.text().catch(() => '');
  if (rawText.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }
    const validated = testPushRequestSchema.safeParse(parsedJson);
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Unsupported parameters for test notification.' },
        { status: 400 }
      );
    }
    targetSubscriptionId = validated.data.subscriptionId ?? null;
  }

  const allSubs = await listUserPushSubscriptions(auth.user.id);
  const subscriptions = targetSubscriptionId
    ? allSubs.filter((sub) => sub.id === targetSubscriptionId)
    : allSubs;

  const activeSubs = subscriptions.filter((sub) => sub.is_active);
  if (activeSubs.length === 0) {
    return NextResponse.json(
      { error: 'No active push subscription found for this account.' },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const title = 'ARC Test Notification';
  const bodyText = 'Push alerts are connected. Tap to open your ARC Briefings view.';
  const targetUrl = '/briefings';

  const result = await dispatchWebPushNotifications({
    subscriptions: activeSubs,
    payload: {
      title,
      body: bodyText,
      reportId: null,
      reportType: 'test',
      targetUrl,
      tag: 'arc-push-test',
      timestamp: nowIso,
    },
    onSubscriptionResult: async (sub, patch) => {
      await updateUserPushSubscription(auth.user.id, sub.id, patch);
    },
  });

  const deliveryStatus =
    result.succeeded === result.attempted
      ? 'sent'
      : result.succeeded > 0
        ? 'partial_failure'
        : 'failed';

  const delivery = await recordServerNotificationDelivery(auth.user.id, {
    report_id: null,
    delivery_key: `test:${Date.now()}:${randomUUID().slice(0, 8)}`,
    channel: 'web_push',
    notification_type: 'test',
    title,
    body: bodyText,
    target_url: targetUrl,
    status: deliveryStatus,
    attempt_count: result.attemptsUsed,
    devices_attempted: result.attempted,
    devices_succeeded: result.succeeded,
    last_error_code: result.lastErrorCode,
    scheduled_for: nowIso,
    delivered_at: result.succeeded > 0 ? nowIso : null,
  });

  return NextResponse.json({
    ok: result.succeeded > 0,
    result,
    delivery: toSafeNotificationDeliveryDto(delivery),
  });
}
