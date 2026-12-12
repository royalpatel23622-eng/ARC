import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

import { consumeOAuthNonceOnce, type TokenVaultOptions } from '@/lib/integrations/token-vault';

type QueryResult = { data: unknown; error: { message: string } | null };

function buildSupabaseQueryMock(handlers: {
  updateResult: QueryResult;
  selectResult?: QueryResult;
}) {
  return {
    from(table: string) {
      expect(table).toBe('integration_oauth_nonces');
      return {
        update() {
          const updateChain = {
            eq: () => updateChain,
            is: () => updateChain,
            gt: () => updateChain,
            select: () => updateChain,
            maybeSingle: async () => handlers.updateResult,
          };
          return updateChain;
        },
        select(cols: string) {
          if (cols === 'nonce') {
            const cleanupChain = {
              lt: () => cleanupChain,
              order: () => cleanupChain,
              limit: async () => ({ data: [], error: null }),
            };
            return cleanupChain;
          }
          const lookupChain = {
            eq: () => lookupChain,
            maybeSingle: async () => handlers.selectResult ?? { data: null, error: null },
          };
          return lookupChain;
        },
      };
    },
  };
}

const ORIGINAL_ENV = { ...process.env };

describe('Phase 3.1 — Token Vault Service-Role Isolation & Supabase Nonce Error Propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://arc-test-project.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_service_role_test_key';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('always uses createServiceRoleVaultClient() with explicit service_role credentials and ignores any injected client property', async () => {
    const nowMs = Date.UTC(2026, 11, 12, 10, 0, 0);
    const consumedIso = new Date(nowMs).toISOString();

    mocks.createClient.mockReturnValue(
      buildSupabaseQueryMock({
        updateResult: { data: { nonce: 'n-real-sr', consumed_at: consumedIso }, error: null },
      })
    );

    const untrustedAnonClient = {
      from: () => {
        throw new Error('Untrusted injected client MUST NEVER be called');
      },
    };

    const res = await consumeOAuthNonceOnce(
      { nonce: 'n-real-sr', userId: 'user-1', nowMs },
      { supabaseClient: untrustedAnonClient } as unknown as TokenVaultOptions
    );

    expect(res).toEqual({ ok: true, consumedAt: consumedIso });
    expect(mocks.createClient).toHaveBeenCalled();
    const [calledUrl, calledKey, calledOptions] = mocks.createClient.mock.calls[0] as [
      string,
      string,
      {
        auth: { persistSession: boolean; autoRefreshToken: boolean; detectSessionInUrl: boolean };
        global: { headers: { apikey: string; Authorization: string } };
      },
    ];
    expect(calledUrl).toBe('https://arc-test-project.supabase.co');
    expect(calledKey).toBe('sb_secret_service_role_test_key');
    expect(calledOptions.auth).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    });
    expect(calledOptions.global.headers.apikey).toBe('sb_secret_service_role_test_key');
    expect(calledOptions.global.headers.Authorization).toBe('Bearer sb_secret_service_role_test_key');
  });

  it('fails closed when SUPABASE_SERVICE_ROLE_KEY is missing in Supabase mode', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    await expect(
      consumeOAuthNonceOnce({ nonce: 'n-missing-sr', userId: 'user-1' })
    ).rejects.toThrow(/SUPABASE_SERVICE_ROLE_KEY is required/);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('propagates unexpected Supabase update and classification read errors instead of converting them into nonce_replayed', async () => {
    const nowMs = Date.UTC(2026, 11, 12, 9, 30, 0);

    // 1) Unexpected conditional UPDATE DB error propagates
    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: { message: 'connection refused' } },
      })
    );
    await expect(
      consumeOAuthNonceOnce({ nonce: 'n-db-err', userId: 'user-1', nowMs })
    ).rejects.toThrow(/OAuth nonce consumption failed: connection refused/);

    // 2) Conditional UPDATE returns 0 rows, and classification SELECT returns DB error -> MUST propagate error
    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: { data: null, error: { message: 'postgrest timeout' } },
      })
    );
    await expect(
      consumeOAuthNonceOnce({ nonce: 'n-read-err', userId: 'user-1', nowMs })
    ).rejects.toThrow(/OAuth nonce classification failed: postgrest timeout/);

    // 3) Conditional UPDATE returns 0 rows while row appears unconsumed & unexpired -> throw unexpected error
    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: {
          data: {
            user_id: 'user-1',
            consumed_at: null,
            expires_at: new Date(nowMs + 60_000).toISOString(),
          },
          error: null,
        },
      })
    );
    await expect(
      consumeOAuthNonceOnce({ nonce: 'n-anomaly', userId: 'user-1', nowMs })
    ).rejects.toThrow(/OAuth nonce verification failed/);

    // 4) Expected rejection classes remain clearly distinguishable when classification SELECT succeeds
    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: { data: null, error: null },
      })
    );
    expect(
      await consumeOAuthNonceOnce({ nonce: 'n-missing', userId: 'user-1', nowMs })
    ).toEqual({ ok: false, errorCode: 'nonce_missing' });

    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: {
          data: {
            user_id: 'owner',
            consumed_at: null,
            expires_at: new Date(nowMs + 60_000).toISOString(),
          },
          error: null,
        },
      })
    );
    expect(
      await consumeOAuthNonceOnce({ nonce: 'n-mismatch', userId: 'attacker', nowMs })
    ).toEqual({ ok: false, errorCode: 'user_mismatch' });

    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: {
          data: {
            user_id: 'user-1',
            consumed_at: new Date(nowMs - 5_000).toISOString(),
            expires_at: new Date(nowMs + 60_000).toISOString(),
          },
          error: null,
        },
      })
    );
    expect(
      await consumeOAuthNonceOnce({ nonce: 'n-replayed', userId: 'user-1', nowMs })
    ).toEqual({ ok: false, errorCode: 'nonce_replayed' });

    mocks.createClient.mockReturnValueOnce(
      buildSupabaseQueryMock({
        updateResult: { data: null, error: null },
        selectResult: {
          data: {
            user_id: 'user-1',
            consumed_at: null,
            expires_at: new Date(nowMs - 1_000).toISOString(),
          },
          error: null,
        },
      })
    );
    expect(
      await consumeOAuthNonceOnce({ nonce: 'n-expired', userId: 'user-1', nowMs })
    ).toEqual({ ok: false, errorCode: 'expired_state' });
  });
});
