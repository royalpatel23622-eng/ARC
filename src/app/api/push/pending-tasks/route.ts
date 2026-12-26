import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus, isSupabaseConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { runPendingTaskPushReminder } from '@/lib/push/pending-task-alerts';
import { consumePushRateLimit } from '@/lib/push/push-rate-limit';
import {
  listUserPushSubscriptions,
  recordServerNotificationDelivery,
  updateUserPushSubscription,
} from '@/lib/push/push-vault';
import {
  getOrCreateNotificationPreferences,
  toSafeNotificationDeliveryDto,
} from '@/lib/push/web-push-service';

export async function POST() {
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
            ? 'Daily push nudge limit reached (10 per day). Try again tomorrow.'
            : 'Too many push nudges sent recently (max 3 per 10 minutes).',
        retryAfterSeconds: rate.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  const repo = getRepository();
  const [preferences, tasks, revisions, subscriptions, recentDeliveries] =
    await Promise.all([
      getOrCreateNotificationPreferences(repo, auth.user.id),
      repo.list('tasks', auth.user.id),
      repo.list('revisions', auth.user.id),
      listUserPushSubscriptions(auth.user.id),
      repo.list('notification_deliveries', auth.user.id).catch(() => []),
    ]);

  // Manual pending-task nudges intentionally run at ANY time (ignores quiet hours & cooldown)
  const outcome = await runPendingTaskPushReminder({
    userId: auth.user.id,
    preferences,
    tasks,
    revisions,
    subscriptions,
    recentDeliveries,
    ignoreQuietHours: true,
    ignoreCooldown: true,
    onSubscriptionResult: async (sub, patch) => {
      await updateUserPushSubscription(auth.user.id, sub.id, patch);
    },
    recordDelivery: async (payload) =>
      recordServerNotificationDelivery(auth.user.id, payload),
  });

  if (outcome.action === 'no_pending_items') {
    return NextResponse.json({
      ok: true,
      action: outcome.action,
      summary: outcome.summary,
      message: 'No pending tasks or due revisions right now — nothing pushed.',
    });
  }

  if (outcome.action === 'no_devices') {
    return NextResponse.json(
      {
        error: 'No active push subscription found for this account.',
        action: outcome.action,
        summary: outcome.summary,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: outcome.action === 'dispatched',
    action: outcome.action,
    summary: outcome.summary,
    result: {
      attempted: outcome.attempted,
      succeeded: outcome.succeeded,
      lastErrorCode: outcome.lastErrorCode,
    },
    delivery: outcome.delivery
      ? toSafeNotificationDeliveryDto(outcome.delivery)
      : null,
  });
}
