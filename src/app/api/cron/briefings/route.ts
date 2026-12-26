import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getActiveCronBriefingStore } from '@/lib/briefings/cron-store';
import {
  extractSafeBriefingErrorInfo,
  logBriefingDiagnostic,
} from '@/lib/briefings/diagnostics';
import { runScheduledBriefingsForUser } from '@/lib/briefings/scheduler';
import { getCronSecret } from '@/lib/config';
import { runPendingTaskPushReminder } from '@/lib/push/pending-task-alerts';

function isAuthorizedCronRequest(req: NextRequest): {
  ok: boolean;
  status: number;
  error?: string;
} {
  const configuredSecret = getCronSecret();
  if (!configuredSecret || configuredSecret.length < 24) {
    return {
      ok: false,
      status: 503,
      error: 'ARC_CRON_SECRET is missing or too short (minimum 24 characters).',
    };
  }

  const authHeader = req.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const supplied = match?.[1]?.trim() || '';

  if (!supplied) {
    return { ok: false, status: 401, error: 'Unauthorized cron request.' };
  }

  const a = Buffer.from(configuredSecret, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Unauthorized cron request.' };
  }

  return { ok: true, status: 200 };
}

async function handleCronInvocation(req: NextRequest) {
  const correlationId = crypto.randomUUID();
  const authCheck = isAuthorizedCronRequest(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      { error: authCheck.error },
      {
        status: authCheck.status,
        headers: { 'x-arc-correlation-id': correlationId },
      }
    );
  }

  let currentStage = 'cron_client_init';
  try {
    const store = getActiveCronBriefingStore();
    currentStage = 'cron_preferences_read';
    const users = await store.listTargetCronUsers();
    const now = new Date();

    currentStage = 'user_schedule_execution';
    const results = [];
    for (const user of users) {
      const outcome = await runScheduledBriefingsForUser({
        store,
        userId: user.userId,
        profile: user.profile,
        preferences: user.preferences,
        now,
      });
      let pendingTaskReminder: string | null = null;
      try {
        const [tasks, revisions, subscriptions, recentDeliveries] =
          await Promise.all([
            store.list('tasks', user.userId),
            store.list('revisions', user.userId),
            store.listPushSubscriptions(user.userId),
            store.list('notification_deliveries', user.userId).catch(() => []),
          ]);
        const reminderOutcome = await runPendingTaskPushReminder({
          userId: user.userId,
          preferences: user.preferences,
          tasks,
          revisions,
          subscriptions,
          recentDeliveries,
          now,
          onSubscriptionResult: async (sub, patch) => {
            await store.updatePushSubscription(user.userId, sub.id, patch);
          },
          recordDelivery: async (payload) =>
            store.upsertNotificationDelivery(
              user.userId,
              payload.delivery_key,
              payload.channel,
              {
                report_id: payload.report_id,
                notification_type: payload.notification_type,
                title: payload.title,
                body: payload.body,
                target_url: payload.target_url,
                status: payload.status,
                attempt_count: payload.attempt_count,
                devices_attempted: payload.devices_attempted,
                devices_succeeded: payload.devices_succeeded,
                last_error_code: payload.last_error_code,
                scheduled_for: payload.scheduled_for,
                delivered_at: payload.delivered_at,
              }
            ),
        });
        pendingTaskReminder = reminderOutcome.action;
      } catch (reminderErr) {
        const rInfo = extractSafeBriefingErrorInfo(
          reminderErr,
          'web_push_dispatch'
        );
        logBriefingDiagnostic('warn', 'pending_task_reminder_skipped', {
          correlationId,
          stage: rInfo.stage,
          message: rInfo.message,
        });
        pendingTaskReminder = 'error';
      }

      results.push({
        reportDate: outcome.reportDate,
        timezone: outcome.timezone,
        pendingTaskReminder,
        slots: outcome.slots.map((s) => ({
          reportType: s.reportType,
          deliveryKey: s.deliveryKey,
          action: s.action,
          reportId: s.reportId,
          status: s.delivery?.status || null,
        })),
      });
    }

    logBriefingDiagnostic('info', 'completed', {
      correlationId,
      usersEvaluated: users.length,
    });

    return NextResponse.json(
      {
        ok: true,
        correlationId,
        ranAt: now.toISOString(),
        usersEvaluated: users.length,
        results,
      },
      { headers: { 'x-arc-correlation-id': correlationId } }
    );
  } catch (err) {
    const fallbackStage =
      currentStage === 'cron_client_init'
        ? 'cron_client_init'
        : currentStage === 'cron_preferences_read'
          ? 'cron_preferences_read'
          : 'cron_handler';
    const info = extractSafeBriefingErrorInfo(err, fallbackStage);

    logBriefingDiagnostic('error', 'execution failed', {
      correlationId,
      stage: info.stage,
      table: info.table,
      errorName: info.errorName,
      errorCode: info.errorCode,
      status: info.status,
      message: info.message,
      hint: info.hint,
      causeMessage: info.causeMessage,
    });

    return NextResponse.json(
      {
        error: 'Scheduled briefing run encountered an internal error.',
        correlationId,
      },
      {
        status: 500,
        headers: { 'x-arc-correlation-id': correlationId },
      }
    );
  }
}

export async function POST(req: NextRequest) {
  return handleCronInvocation(req);
}

export async function GET(req: NextRequest) {
  return handleCronInvocation(req);
}
