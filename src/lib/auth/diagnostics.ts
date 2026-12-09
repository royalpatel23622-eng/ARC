export interface SafeErrorInfo {
  name: string;
  code: string | null;
  status: number | null;
  message: string;
}

function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/sb_(publishable|secret)_[A-Za-z0-9_-]+/gi, 'sb_$1_[REDACTED]')
    .replace(/gsk_[A-Za-z0-9_-]+/gi, 'gsk_[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT_REDACTED]');
}

export function extractSafeErrorInfo(err: unknown): SafeErrorInfo {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name : 'Error';
    const code =
      typeof rec.code === 'string' || typeof rec.code === 'number'
        ? String(rec.code)
        : null;
    const status = typeof rec.status === 'number' ? rec.status : null;
    const rawMsg =
      typeof rec.message === 'string' ? rec.message : 'Unexpected server error';
    return {
      name,
      code,
      status,
      message: redactSensitiveText(rawMsg).slice(0, 300),
    };
  }
  return {
    name: 'UnknownError',
    code: null,
    status: null,
    message: redactSensitiveText(String(err || 'Unknown error')).slice(0, 300),
  };
}

export function logAuthDiagnostic(
  scope: string,
  details: Record<string, string | number | boolean | null | undefined>
): void {
  console.error(`[ARC:${scope}]`, details);
}
