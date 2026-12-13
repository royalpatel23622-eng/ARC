export type BriefingExecutionStage =
  | 'cron_handler'
  | 'cron_client_init'
  | 'cron_preferences_read'
  | 'cron_profiles_read'
  | 'schedule_window'
  | 'delivery_lookup'
  | 'load_user_data'
  | 'gmail_highlights'
  | 'calendar_expansion'
  | 'report_build'
  | 'briefing_upsert'
  | 'push_subscriptions_read'
  | 'web_push_dispatch'
  | 'push_subscription_update'
  | 'delivery_upsert';

export interface SafeBriefingErrorInfo {
  stage: BriefingExecutionStage | string;
  table: string | null;
  errorName: string;
  errorCode: string | null;
  status: number | null;
  message: string;
  hint: string | null;
  causeMessage: string | null;
}

export class BriefingExecutionError extends Error {
  readonly stage: BriefingExecutionStage;
  readonly table: string | null;
  readonly code: string | null;
  readonly status: number | null;
  readonly hint: string | null;

  constructor(params: {
    stage: BriefingExecutionStage;
    message: string;
    table?: string | null;
    code?: string | number | null;
    status?: number | null;
    hint?: string | null;
    cause?: unknown;
  }) {
    super(params.message, params.cause !== undefined ? { cause: params.cause } : undefined);
    this.name = 'BriefingExecutionError';
    this.stage = params.stage;
    this.table = params.table ?? null;
    this.code =
      params.code !== undefined && params.code !== null ? String(params.code) : null;
    this.status = typeof params.status === 'number' ? params.status : null;
    this.hint = params.hint ? sanitizeDiagnosticText(params.hint, 160) : null;
  }
}

export function sanitizeDiagnosticText(input: string, maxLen = 320): string {
  const cleaned = String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sb_(publishable|secret)_[A-Za-z0-9_-]+/gi, 'sb_$1_[REDACTED]')
    .replace(/gsk_[A-Za-z0-9_-]+/gi, 'gsk_[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT_REDACTED]')
    .replace(
      /https:\/\/[^\s"'`]*?(?:fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.opera\.com)[^\s"'`]*/gi,
      '[PUSH_ENDPOINT_REDACTED]'
    )
    .replace(/(?:p256dh|auth|refresh_token|access_token|secret|apikey)\s*[:=]\s*[^\s,;}"']+/gi, '[CREDENTIAL_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]');

  return cleaned.slice(0, maxLen);
}

export function toSupabaseStageError(params: {
  stage: BriefingExecutionStage;
  table: string;
  operation: string;
  supabaseError: {
    code?: string | number | null;
    message?: string | null;
    details?: string | null;
    hint?: string | null;
    status?: number | null;
  };
}): BriefingExecutionError {
  const rawMessage = params.supabaseError.message || 'Supabase query failed';
  const detailsPart = params.supabaseError.details
    ? ` (${params.supabaseError.details})`
    : '';
  const sanitized = sanitizeDiagnosticText(`${rawMessage}${detailsPart}`, 280);
  const codeSuffix = params.supabaseError.code ? ` [${params.supabaseError.code}]` : '';

  return new BriefingExecutionError({
    stage: params.stage,
    table: params.table,
    code: params.supabaseError.code ?? null,
    status: params.supabaseError.status ?? null,
    hint: params.supabaseError.hint ?? null,
    message: `${params.operation} failed on ${params.table}${codeSuffix}: ${sanitized}`,
    cause: params.supabaseError,
  });
}

export function wrapBriefingStageError(
  stage: BriefingExecutionStage,
  err: unknown,
  table?: string
): BriefingExecutionError {
  if (err instanceof BriefingExecutionError) {
    return err;
  }

  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const rawMsg =
      typeof rec.message === 'string' && rec.message.trim()
        ? rec.message
        : 'Unexpected error';
    return new BriefingExecutionError({
      stage,
      table: table ?? null,
      code:
        typeof rec.code === 'string' || typeof rec.code === 'number'
          ? String(rec.code)
          : null,
      status: typeof rec.status === 'number' ? rec.status : null,
      message: sanitizeDiagnosticText(rawMsg, 280),
      cause: err,
    });
  }

  return new BriefingExecutionError({
    stage,
    table: table ?? null,
    message: sanitizeDiagnosticText(String(err || 'Unknown error'), 280),
    cause: err,
  });
}

export function extractSafeBriefingErrorInfo(
  err: unknown,
  fallbackStage: BriefingExecutionStage = 'cron_handler'
): SafeBriefingErrorInfo {
  if (err instanceof BriefingExecutionError) {
    let causeMessage: string | null = null;
    if (err.cause && typeof err.cause === 'object' && 'message' in err.cause) {
      const cMsg = (err.cause as { message?: unknown }).message;
      if (typeof cMsg === 'string' && cMsg !== err.message) {
        causeMessage = sanitizeDiagnosticText(cMsg, 200);
      }
    }
    return {
      stage: err.stage,
      table: err.table,
      errorName: err.name,
      errorCode: err.code,
      status: err.status,
      message: sanitizeDiagnosticText(err.message, 320),
      hint: err.hint,
      causeMessage,
    };
  }

  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const rawCause = rec.cause;
    let causeMessage: string | null = null;
    if (rawCause && typeof rawCause === 'object' && 'message' in rawCause) {
      const cMsg = (rawCause as { message?: unknown }).message;
      if (typeof cMsg === 'string') {
        causeMessage = sanitizeDiagnosticText(cMsg, 200);
      }
    }
    return {
      stage: fallbackStage,
      table: typeof rec.table === 'string' ? rec.table : null,
      errorName: typeof rec.name === 'string' ? rec.name : 'Error',
      errorCode:
        typeof rec.code === 'string' || typeof rec.code === 'number'
          ? String(rec.code)
          : null,
      status: typeof rec.status === 'number' ? rec.status : null,
      message: sanitizeDiagnosticText(
        typeof rec.message === 'string' ? rec.message : 'Unexpected server error',
        320
      ),
      hint: typeof rec.hint === 'string' ? sanitizeDiagnosticText(rec.hint, 160) : null,
      causeMessage,
    };
  }

  return {
    stage: fallbackStage,
    table: null,
    errorName: 'UnknownError',
    errorCode: null,
    status: null,
    message: sanitizeDiagnosticText(String(err || 'Unknown error'), 320),
    hint: null,
    causeMessage: null,
  };
}

export function logBriefingDiagnostic(
  level: 'info' | 'warn' | 'error',
  event: string,
  details: Record<string, string | number | boolean | null | undefined>
): void {
  const safePayload: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(details)) {
    if (v === undefined) continue;
    safePayload[k] = typeof v === 'string' ? sanitizeDiagnosticText(v, 320) : v;
  }
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  fn(`[ARC Cron Briefings] ${event}`, safePayload);
}
