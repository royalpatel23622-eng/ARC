import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSignedOAuthState,
  GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
  GOOGLE_CALENDAR_LIST_READ_SCOPE,
  GOOGLE_CALENDAR_READ_SCOPE,
  GOOGLE_GMAIL_READ_SCOPE,
  GOOGLE_IDENTITY_SCOPES,
  GOOGLE_OAUTH_STATE_COOKIE,
} from '@/lib/integrations/google-oauth';

const TEST_KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const mocks = vi.hoisted(() => ({
  requireApiAuth: vi.fn(),
  cookiesGet: vi.fn(),
  consumeOAuthNonceOnce: vi.fn(),
  hasRefreshTokenSecret: vi.fn(),
  saveRefreshTokenSecret: vi.fn(),
  createGoogleOAuthClient: vi.fn(),
  repoList: vi.fn(),
  repoInsert: vi.fn(),
  repoUpdate: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requireApiAuth: mocks.requireApiAuth,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: mocks.cookiesGet,
  }),
}));

vi.mock('@/lib/integrations/token-vault', () => ({
  consumeOAuthNonceOnce: mocks.consumeOAuthNonceOnce,
  hasRefreshTokenSecret: mocks.hasRefreshTokenSecret,
  saveRefreshTokenSecret: mocks.saveRefreshTokenSecret,
}));

vi.mock('@/lib/integrations/google-oauth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/integrations/google-oauth')>(
    '@/lib/integrations/google-oauth'
  );
  return {
    ...actual,
    createGoogleOAuthClient: mocks.createGoogleOAuthClient,
  };
});

vi.mock('@/lib/db', () => ({
  getRepository: () => ({
    list: mocks.repoList,
    insert: mocks.repoInsert,
    update: mocks.repoUpdate,
  }),
}));

import { GET } from '@/app/api/integrations/google/callback/route';

const ORIGINAL_ENV = { ...process.env };

describe('GET /api/integrations/google/callback — Nonce Error Handling & Fail-Closed Guarantee', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = TEST_KEY_V1;
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/integrations/google/callback';
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.requireApiAuth.mockResolvedValue({
      user: { id: 'user-1', email: 'owner@gmail.com' },
      errorResponse: null,
    });
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    process.env = { ...ORIGINAL_ENV };
  });

  function buildCallbackRequest(returnTo = '/settings') {
    const signed = createSignedOAuthState({
      userId: 'user-1',
      codeVerifier: crypto.randomBytes(32).toString('base64url'),
      requestedScopes: [...GOOGLE_IDENTITY_SCOPES],
      bundle: 'identity',
      mode: 'connect',
      returnTo,
    });
    mocks.cookiesGet.mockImplementation((name: string) =>
      name === GOOGLE_OAUTH_STATE_COOKIE ? { value: signed.cookieToken } : undefined
    );
    const reqUrl = `http://localhost:3000/api/integrations/google/callback?code=auth-code-123&state=${encodeURIComponent(
      signed.stateParam
    )}`;
    return {
      request: new Request(reqUrl),
      signed,
    };
  }

  it('redirects with nonce_verification_failed (never nonce_replayed), logs only safe error code + correlationId without raw DB/token details, and aborts token exchange/connection writes', async () => {
    const rawErrors = [
      new Error('OAuth nonce consumption failed: postgres://internal-host connection terminated'),
      new Error('OAuth nonce classification failed: SELECT relation integration_oauth_nonces read timeout'),
    ];

    for (const dbErr of rawErrors) {
      vi.clearAllMocks();
      mocks.requireApiAuth.mockResolvedValue({
        user: { id: 'user-1', email: 'owner@gmail.com' },
        errorResponse: null,
      });
      mocks.consumeOAuthNonceOnce.mockRejectedValueOnce(dbErr);

      const { request, signed } = buildCallbackRequest('/settings');
      const res = await GET(request);
      expect(res.status).toBe(307);

      const location = new URL(res.headers.get('location') || '');
      expect(location.pathname).toBe('/settings');
      expect(location.searchParams.get('google_error')).toBe('nonce_verification_failed');
      expect(res.headers.get('set-cookie')).toContain(`${GOOGLE_OAUTH_STATE_COOKIE}=`);

      // Log must contain ONLY safe code + UUID correlationId (zero raw DB details, nonces, state, cookies, tokens)
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      const [logPrefix, logPayload] = consoleErrorSpy.mock.calls[0] as [
        string,
        { code?: string; correlationId?: string; message?: string },
      ];
      expect(logPrefix).toContain('Nonce verification failed');
      expect(logPayload.code).toBe('nonce_verification_failed');
      expect(logPayload.correlationId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      expect(logPayload.message).toBeUndefined();

      const serializedLogs = JSON.stringify(consoleErrorSpy.mock.calls);
      expect(serializedLogs).not.toContain(dbErr.message);
      expect(serializedLogs).not.toContain('postgres://');
      expect(serializedLogs).not.toContain('integration_oauth_nonces');
      expect(serializedLogs).not.toContain(signed.nonce);
      expect(serializedLogs).not.toContain(signed.stateParam);
      expect(serializedLogs).not.toContain(signed.cookieToken);
      expect(serializedLogs).not.toContain('auth-code-123');

      // Strict fail-closed invariants: no token exchange, no connection write, no secret write
      expect(mocks.createGoogleOAuthClient).not.toHaveBeenCalled();
      expect(mocks.repoList).not.toHaveBeenCalled();
      expect(mocks.repoInsert).not.toHaveBeenCalled();
      expect(mocks.repoUpdate).not.toHaveBeenCalled();
      expect(mocks.saveRefreshTokenSecret).not.toHaveBeenCalled();
    }
  });

  it('keeps expected nonce rejection codes distinguishable and fails closed without exchanging tokens', async () => {
    const expectedCodes = [
      'nonce_missing',
      'user_mismatch',
      'nonce_replayed',
      'expired_state',
    ] as const;

    for (const errorCode of expectedCodes) {
      vi.clearAllMocks();
      mocks.requireApiAuth.mockResolvedValue({
        user: { id: 'user-1', email: 'owner@gmail.com' },
        errorResponse: null,
      });
      mocks.consumeOAuthNonceOnce.mockResolvedValueOnce({ ok: false, errorCode });

      const { request } = buildCallbackRequest('/business');
      const res = await GET(request);
      expect(res.status).toBe(307);

      const location = new URL(res.headers.get('location') || '');
      expect(location.pathname).toBe('/business');
      expect(location.searchParams.get('google_error')).toBe(errorCode);

      expect(mocks.createGoogleOAuthClient).not.toHaveBeenCalled();
      expect(mocks.repoInsert).not.toHaveBeenCalled();
      expect(mocks.repoUpdate).not.toHaveBeenCalled();
      expect(mocks.saveRefreshTokenSecret).not.toHaveBeenCalled();
    }
  });

  it('preserves existing Gmail/Calendar scopes and encrypted refresh token during incremental calendar.calendarlist.readonly authorization without disconnecting', async () => {
    mocks.consumeOAuthNonceOnce.mockResolvedValueOnce({ ok: true });
    mocks.hasRefreshTokenSecret.mockResolvedValueOnce(true);
    mocks.repoList.mockResolvedValueOnce([
      {
        id: 'conn-existing-1',
        user_id: 'user-1',
        provider: 'google',
        google_sub: 'sub-owner',
        account_email: 'owner@gmail.com',
        status: 'connected',
        granted_scopes: [
          ...GOOGLE_IDENTITY_SCOPES,
          GOOGLE_GMAIL_READ_SCOPE,
          GOOGLE_CALENDAR_READ_SCOPE,
          GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
        ],
        gmail_enabled: true,
        calendar_enabled: true,
        token_status: 'valid',
        last_error_code: null,
        last_checked_at: null,
        created_at: '',
        updated_at: '',
      },
    ]);
    mocks.repoUpdate.mockImplementation(
      async (_tbl: string, _uid: string, id: string, patch: Record<string, unknown>) => ({
        id,
        user_id: 'user-1',
        ...patch,
      })
    );

    const getTokenMock = vi.fn().mockResolvedValueOnce({
      tokens: {
        id_token: 'mock-id-token',
        // Simulate Google returning incremental scopes without re-issuing refresh_token
        scope: `openid email profile ${GOOGLE_CALENDAR_LIST_READ_SCOPE} ${GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE}`,
        refresh_token: undefined,
      },
    });
    const verifyIdTokenMock = vi.fn().mockImplementationOnce(async () => ({
      getPayload: () => ({
        iss: 'https://accounts.google.com',
        aud: 'test-client-id',
        exp: Math.floor(Date.now() / 1000) + 3600,
        nonce: signed.nonce,
        email_verified: true,
        email: 'owner@gmail.com',
        sub: 'sub-owner',
      }),
    }));

    mocks.createGoogleOAuthClient.mockReturnValueOnce({
      cfg: {
        configured: true,
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'http://localhost:3000/api/integrations/google/callback',
      },
      client: {
        getToken: getTokenMock,
        verifyIdToken: verifyIdTokenMock,
      },
    });

    const signed = createSignedOAuthState({
      userId: 'user-1',
      codeVerifier: crypto.randomBytes(32).toString('base64url'),
      requestedScopes: [
        ...GOOGLE_IDENTITY_SCOPES,
        GOOGLE_GMAIL_READ_SCOPE,
        GOOGLE_CALENDAR_READ_SCOPE,
        GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
        GOOGLE_CALENDAR_LIST_READ_SCOPE,
      ],
      bundle: 'calendar',
      mode: 'incremental',
      returnTo: '/business',
    });
    mocks.cookiesGet.mockImplementation((name: string) =>
      name === GOOGLE_OAUTH_STATE_COOKIE ? { value: signed.cookieToken } : undefined
    );

    const reqUrl = `http://localhost:3000/api/integrations/google/callback?code=auth-code-inc&state=${encodeURIComponent(
      signed.stateParam
    )}`;
    const res = await GET(new Request(reqUrl));
    expect(res.status).toBe(307);

    const location = new URL(res.headers.get('location') || '');
    expect(location.pathname).toBe('/business');
    expect(location.searchParams.get('google')).toBe('connected');

    // Existing refresh token preserved when Google omits refresh_token on incremental consent
    expect(mocks.saveRefreshTokenSecret).not.toHaveBeenCalled();
    expect(mocks.repoUpdate).toHaveBeenCalledTimes(1);

    const updatePatch = mocks.repoUpdate.mock.calls[0]?.[3] as {
      status: string;
      granted_scopes: string[];
      gmail_enabled: boolean;
      calendar_enabled: boolean;
    };
    expect(updatePatch.status).toBe('connected');
    expect(updatePatch.gmail_enabled).toBe(true);
    expect(updatePatch.calendar_enabled).toBe(true);
    expect(updatePatch.granted_scopes).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(updatePatch.granted_scopes).toContain(GOOGLE_CALENDAR_READ_SCOPE);
    expect(updatePatch.granted_scopes).toContain(GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE);
    expect(updatePatch.granted_scopes).toContain(GOOGLE_CALENDAR_LIST_READ_SCOPE);
  });
});
