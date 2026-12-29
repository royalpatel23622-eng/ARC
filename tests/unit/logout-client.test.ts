import { describe, expect, it, vi } from 'vitest';
import { performSignOutRequest } from '@/lib/auth/logout-client';

describe('handleSignOut regression — performSignOutRequest', () => {
  it('succeeds on normal logout when server returns 200 and { ok: true }', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await performSignOutRequest({
      fetchImpl: fetchMock as unknown as typeof fetch,
      retryDelayMs: 0,
    });

    expect(res).toEqual({ ok: true, attempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
      })
    );
  });

  it('recovers automatically from a single transient TypeError: Failed to fetch', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    const res = await performSignOutRequest({
      fetchImpl: fetchMock as unknown as typeof fetch,
      retryDelayMs: 0,
      maxRetries: 1,
    });

    expect(res).toEqual({ ok: true, attempts: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns structured retryable failure (never throws) on persistent Failed to fetch', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const res = await performSignOutRequest({
      fetchImpl: fetchMock as unknown as typeof fetch,
      retryDelayMs: 0,
      maxRetries: 1,
    });

    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.error).toMatch(/network|server may be restarting/i);
  });

  it('does NOT report success if HTTP 500 or JSON body omits ok: true', async () => {
    const fetch500 = vi.fn().mockResolvedValue(new Response('{}', { status: 500 }));
    const res500 = await performSignOutRequest({
      fetchImpl: fetch500 as unknown as typeof fetch,
      retryDelayMs: 0,
      maxRetries: 1,
    });
    expect(res500.ok).toBe(false);
    expect(res500.attempts).toBe(2);

    const fetchFalse = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: 'Session still active' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const resFalse = await performSignOutRequest({
      fetchImpl: fetchFalse as unknown as typeof fetch,
      retryDelayMs: 0,
    });
    expect(resFalse.ok).toBe(false);
    expect(resFalse.error).toBe('Session still active');
  });

  it('handles timeout/abort cleanly and returns a retryable error', async () => {
    const fetchAbort = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const res = await performSignOutRequest({
      fetchImpl: fetchAbort as unknown as typeof fetch,
      timeoutMs: 25,
      retryDelayMs: 0,
      maxRetries: 0,
    });

    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(true);
    expect(res.error).toMatch(/timed out/i);
  });
});
