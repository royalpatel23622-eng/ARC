import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus, isSupabaseConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { consumePushRateLimit } from '@/lib/push/push-rate-limit';
import { listUserPushSubscriptions } from '@/lib/push/push-vault';
import {
  getOrCreateNotificationPreferences,
  toSafePushSubscriptionDto,
  updateNotificationPreferences,
  upsertPushSubscription,
} from '@/lib/push/web-push-service';

function isPushVaultReady(): { ready: boolean; error?: string } {
  if (isSupabaseConfigured() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    return {
      ready: false,
      error:
        'SUPABASE_SERVICE_ROLE_KEY is required on the server for Web Push subscription storage.',
    };
  }
  return { ready: true };
}

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const runtime = getRuntimeStatus();
  const vault = isPushVaultReady();
  if (!vault.ready) {
    return NextResponse.json({
      configured: false,
      partial: true,
      error: vault.error,
      vapidPublicKey: '',
      subscriptions: [],
    });
  }

  const rows = await listUserPushSubscriptions(auth.user.id);

  return NextResponse.json({
    configured: runtime.webPushConfigured,
    partial: runtime.webPushPartial,
    error: runtime.webPushError,
    vapidPublicKey: runtime.webPushPublicKey,
    subscriptions: rows.map(toSafePushSubscriptionDto),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const runtime = getRuntimeStatus();
  const vault = isPushVaultReady();
  if (!runtime.webPushConfigured || !vault.ready) {
    return NextResponse.json(
      {
        error:
          vault.error ||
          runtime.webPushError ||
          'Web Push VAPID keys are not configured on the server.',
      },
      { status: 503 }
    );
  }

  let rate;
  try {
    rate = await consumePushRateLimit({
      userId: auth.user.id,
      action: 'push_subscribe',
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
        error: 'Too many subscription registration attempts. Please try again later.',
        retryAfterSeconds: rate.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const rawObj = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const record = await upsertPushSubscription(auth.user.id, {
      endpoint: rawObj.endpoint,
      keys: rawObj.keys,
      deviceLabel: rawObj.deviceLabel,
      userAgent:
        req.headers.get('user-agent') ||
        (typeof rawObj.userAgent === 'string' ? rawObj.userAgent : ''),
    });

    const repo = getRepository();
    const prefs = await getOrCreateNotificationPreferences(repo, auth.user.id);
    if (!prefs.push_enabled) {
      await updateNotificationPreferences(repo, auth.user.id, { push_enabled: true });
    }

    return NextResponse.json(
      {
        subscription: toSafePushSubscriptionDto(record),
      },
      { status: 201 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid push subscription payload.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
