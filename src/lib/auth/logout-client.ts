export interface SignOutResult {
  ok: boolean;
  error?: string;
  attempts: number;
  retryable?: boolean;
}

export interface PerformSignOutOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  maxRetries?: number;
}

function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'AbortError'
  );
}

function isTransientNetworkError(err: unknown): boolean {
  if (isAbortError(err)) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error && /failed to fetch|network|fetch failed|load failed/i.test(err.message)) {
    return true;
  }
  return false;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Terminates the authenticated ARC session via POST /api/auth/logout.
 *
 * Guarantees:
 * - Never throws an unhandled rejection (returns structured SignOutResult).
 * - Automatically retries transient network / dev-server restart failures.
 * - Verifies HTTP ok AND JSON `{ ok: true }` before reporting success so callers
 *   only redirect to /login after the session is actually terminated.
 */
export async function performSignOutRequest(
  options?: PerformSignOutOptions
): Promise<SignOutResult> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const retryDelayMs = options?.retryDelayMs ?? 350;
  const maxRetries = Math.max(0, options?.maxRetries ?? 1);

  let lastError = 'Could not reach the server to lock your session. Please try again.';

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchFn('/api/auth/logout', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (res.ok && payload?.ok === true) {
        return { ok: true, attempts: attempt };
      }

      lastError =
        payload?.error ||
        (!res.ok
          ? `Logout failed (HTTP ${res.status}). Your session may still be active — please retry.`
          : 'Server did not confirm session termination. Please retry.');

      // Only auto-retry transient 5xx responses
      if (res.status >= 500 && attempt <= maxRetries) {
        if (retryDelayMs > 0) await wait(retryDelayMs);
        continue;
      }
      return { ok: false, error: lastError, attempts: attempt, retryable: true };
    } catch (err) {
      if (isAbortError(err)) {
        lastError = 'Logout request timed out. Please check your connection and retry.';
      } else if (isTransientNetworkError(err)) {
        lastError = 'Network interrupted while locking your session (server may be restarting). Please retry.';
      } else {
        lastError = err instanceof Error ? err.message : lastError;
      }

      if (isTransientNetworkError(err) && attempt <= maxRetries) {
        if (retryDelayMs > 0) await wait(retryDelayMs);
        continue;
      }
      return { ok: false, error: lastError, attempts: attempt, retryable: true };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: lastError, attempts: maxRetries + 1, retryable: true };
}
