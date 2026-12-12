/**
 * Validates post-authentication redirect paths to prevent open redirects.
 * Allows only relative same-origin ARC routes (preserving query params like ?reportId=...).
 */
export function sanitizePostLoginRedirect(rawNext: string | null | undefined): string {
  if (!rawNext || typeof rawNext !== 'string') return '/';
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return '/';
  if (/[\r\n\0\t]/.test(trimmed)) return '/';

  try {
    const parsed = new URL(trimmed, 'http://arc.local');
    if (parsed.origin !== 'http://arc.local') return '/';
    if (
      parsed.pathname === '/login' ||
      parsed.pathname.startsWith('/api/')
    ) {
      return '/';
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return '/';
  }
}
