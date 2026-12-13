import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getActiveCronBriefingStore } from '@/lib/briefings/cron-store';
import {
  extractSafeBriefingErrorInfo,
  logBriefingDiagnostic,
} from '@/lib/briefings/diagnostics';
import { runScheduledBriefingsForUser } from '@/lib/briefings/scheduler';
import { getCronSecret } from '@/lib/config';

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
      results.push({
        reportDate: outcome.reportDate,
        timezone: outcome.timezone,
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
