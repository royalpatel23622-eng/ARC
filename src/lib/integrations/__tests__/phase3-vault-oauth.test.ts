import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { getRuntimeStatus } from '@/lib/config';
import { LocalRepository } from '@/lib/db/local-repository';
import {
  buildRequestedScopes,
  buildSafeGoogleStatusDto,
  computePkceS256Challenge,
  createSignedOAuthState,
  deriveCapabilityFlags,
  GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  GOOGLE_CALENDAR_LIST_READ_SCOPE,
  GOOGLE_CALENDAR_READ_SCOPE,
  GOOGLE_GMAIL_READ_SCOPE,
  GOOGLE_IDENTITY_SCOPES,
  resolveGoogleConnectionTransition,
  sanitizeReturnToPath,
  validateGoogleIdTokenClaims,
  verifySignedOAuthState,
} from '@/lib/integrations/google-oauth';
import {
  decryptRefreshToken,
  encryptRefreshToken,
  loadIntegrationKeyringFromEnv,
  rotateEncryptedToken,
} from '@/lib/integrations/token-crypto';
import {
  buildServiceRoleClientOptions,
  cleanupExpiredOAuthNonces,
  consumeOAuthNonceOnce,
  deleteRefreshTokenSecret,
  getRefreshTokenSecret,
  hasRefreshTokenSecret,
  issueOAuthNonce,
  saveRefreshTokenSecret,
  withExclusiveFileLock,
} from '@/lib/integrations/token-vault';
import type { IntegrationConnection } from '@/lib/types';

const TEST_KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_KEY_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe('Phase 3.1 — Token AES-256-GCM Encryption & Key Rotation', () => {
  it('encrypts/decrypts round-trip with unique 96-bit IVs per call', () => {
    const keyring = loadIntegrationKeyringFromEnv({
      ...process.env,
      ARC_INTEGRATION_ENCRYPTION_KEY: TEST_KEY_V1,
      ARC_INTEGRATION_ENCRYPTION_KEY_VERSION: '1',
    });

    const ctx = { userId: 'user-a', connectionId: 'conn-1' };
    const e1 = encryptRefreshToken('1//refresh-secret-token-xyz', ctx, keyring);
    const e2 = encryptRefreshToken('1//refresh-secret-token-xyz', ctx, keyring);

    expect(Buffer.from(e1.iv, 'base64').length).toBe(12);
    expect(Buffer.from(e1.authTag, 'base64').length).toBe(16);
    expect(e1.iv).not.toBe(e2.iv);
    expect(e1.ciphertext).not.toBe(e2.ciphertext);
    expect(e1.ciphertext).not.toContain('refresh-secret');

    expect(decryptRefreshToken(e1, ctx, keyring)).toBe('1//refresh-secret-token-xyz');
    expect(decryptRefreshToken(e2, ctx, keyring)).toBe('1//refresh-secret-token-xyz');
  });

  it('rejects auth-tag tampering and wrong-user AAD binding', () => {
    const keyring = loadIntegrationKeyringFromEnv({
      ...process.env,
      ARC_INTEGRATION_ENCRYPTION_KEY: TEST_KEY_V1,
      ARC_INTEGRATION_ENCRYPTION_KEY_VERSION: '1',
    });

    const ctx = { userId: 'user-owner', connectionId: 'conn-1' };
    const env = encryptRefreshToken('1//secret-token', ctx, keyring);

    // Flip 1 byte in GCM authTag
    const tagBuf = Buffer.from(env.authTag, 'base64');
    tagBuf[0] = tagBuf[0] ^ 0xff;
    expect(() =>
      decryptRefreshToken({ ...env, authTag: tagBuf.toString('base64') }, ctx, keyring)
    ).toThrow();

    // Wrong userId AAD
    expect(() =>
      decryptRefreshToken(env, { userId: 'attacker-user', connectionId: 'conn-1' }, keyring)
    ).toThrow();

    // Wrong connectionId AAD
    expect(() =>
      decryptRefreshToken(env, { userId: 'user-owner', connectionId: 'other-conn' }, keyring)
    ).toThrow();
  });

  it('supports key rotation exclusively through explicit previous key map and fails closed when key is missing', () => {
    expect(() =>
      loadIntegrationKeyringFromEnv({
        NODE_ENV: 'test',
        ARC_INTEGRATION_ENCRYPTION_KEY: '',
      })
    ).toThrow(/ARC_INTEGRATION_ENCRYPTION_KEY/);

    const keyringV1 = loadIntegrationKeyringFromEnv({
      NODE_ENV: 'test',
      ARC_INTEGRATION_ENCRYPTION_KEY: TEST_KEY_V1,
      ARC_INTEGRATION_ENCRYPTION_KEY_VERSION: '1',
    });
    const ctx = { userId: 'user-rot', connectionId: 'conn-rot' };
    const encryptedV1 = encryptRefreshToken('1//rotate-me', ctx, keyringV1);
    expect(encryptedV1.keyVersion).toBe(1);

    // Key v2 WITHOUT previous v1 configured must fail
    const keyringV2NoPrev = loadIntegrationKeyringFromEnv({
      NODE_ENV: 'test',
      ARC_INTEGRATION_ENCRYPTION_KEY: TEST_KEY_V2,
      ARC_INTEGRATION_ENCRYPTION_KEY_VERSION: '2',
    });
    expect(() => decryptRefreshToken(encryptedV1, ctx, keyringV2NoPrev)).toThrow();

    // Key v2 WITH explicit ARC_INTEGRATION_PREVIOUS_KEYS={"1": TEST_KEY_V1} rotates cleanly
    const keyringV2WithPrev = loadIntegrationKeyringFromEnv({
      NODE_ENV: 'test',
      ARC_INTEGRATION_ENCRYPTION_KEY: TEST_KEY_V2,
      ARC_INTEGRATION_ENCRYPTION_KEY_VERSION: '2',
      ARC_INTEGRATION_PREVIOUS_KEYS: JSON.stringify({ 1: TEST_KEY_V1 }),
    });
    const rotated = rotateEncryptedToken(encryptedV1, ctx, keyringV2WithPrev);
    expect(rotated.keyVersion).toBe(2);
    expect(decryptRefreshToken(rotated, ctx, keyringV2NoPrev)).toBe('1//rotate-me');
  });
});

describe('Phase 3.1 — Server Token Vault Isolation & Export Hygiene', () => {
  it('stores encrypted secrets strictly outside arc-store.json, blocks wrong-user reads, deletes on disconnect, and excludes from exportAll', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '';
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = TEST_KEY_V1;
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY_VERSION = '1';

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-vault-'));
    const secretsFile = path.join(tmpDir, 'integration-secrets.json');
    const storeFile = path.join(tmpDir, 'arc-store.json');

    try {
      const repo = new LocalRepository(storeFile);
      const conn = await repo.insert('integration_connections', 'user-1', {
        provider: 'google',
        google_sub: 'google-sub-1',
        account_email: 'owner@gmail.com',
        status: 'connected',
        granted_scopes: [...GOOGLE_IDENTITY_SCOPES],
        gmail_enabled: false,
        calendar_enabled: false,
        token_status: 'valid',
        last_error_code: null,
        last_checked_at: new Date().toISOString(),
      });

      await saveRefreshTokenSecret(
        {
          userId: 'user-1',
          connectionId: conn.id,
          refreshToken: '1//very-sensitive-google-refresh-token',
          tokenExpiresAt: null,
        },
        { localSecretsFile: secretsFile }
      );

      // File on disk contains NO plaintext refresh token
      const rawVault = await fs.readFile(secretsFile, 'utf8');
      expect(rawVault).not.toContain('very-sensitive-google-refresh-token');

      // Correct owner decrypts cleanly
      const readOwner = await getRefreshTokenSecret(
        { userId: 'user-1', connectionId: conn.id },
        { localSecretsFile: secretsFile }
      );
      expect(readOwner?.refreshToken).toBe('1//very-sensitive-google-refresh-token');

      // Wrong user cannot access secret even with exact connectionId
      const readAttacker = await getRefreshTokenSecret(
        { userId: 'user-2', connectionId: conn.id },
        { localSecretsFile: secretsFile }
      );
      expect(readAttacker).toBeNull();

      // Composite ownership check: wrong user cannot attach/overwrite another user's connectionId
      await expect(
        saveRefreshTokenSecret(
          {
            userId: 'user-2',
            connectionId: conn.id,
            refreshToken: '1//hijack-attempt',
          },
          { localSecretsFile: secretsFile }
        )
      ).rejects.toThrow(/Connection ownership mismatch/);

      // Service-role client options explicitly set Bearer service_role key & zero session/cookie reuse
      const srOpts = buildServiceRoleClientOptions('sr-secret-key-xyz');
      expect(srOpts.auth.persistSession).toBe(false);
      expect(srOpts.auth.autoRefreshToken).toBe(false);
      expect(srOpts.global.headers.Authorization).toBe('Bearer sr-secret-key-xyz');
      expect(srOpts.global.headers.apikey).toBe('sr-secret-key-xyz');

      // Export never leaks integration_secrets or connection records
      const snapshot = await repo.exportAll('user-1', 'owner@gmail.com');
      const snapshotJson = JSON.stringify(snapshot);
      expect(snapshotJson).not.toContain('very-sensitive-google-refresh-token');
      expect((snapshot.tables as Record<string, unknown>).integration_secrets).toBeUndefined();
      expect((snapshot.tables as Record<string, unknown>).integration_connections).toBeUndefined();

      // Disconnect deletes secret cleanly
      const deleted = await deleteRefreshTokenSecret(
        { userId: 'user-1', connectionId: conn.id },
        { localSecretsFile: secretsFile }
      );
      expect(deleted).toBe(true);
      expect(
        await hasRefreshTokenSecret(
          { userId: 'user-1', connectionId: conn.id },
          { localSecretsFile: secretsFile }
        )
      ).toBe(false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('enforces server-only privileges, composite FK ownership, and service_role grants in migration 0004_google_integrations.sql', async () => {
    const sql = await fs.readFile(
      path.join(process.cwd(), 'supabase', 'migrations', '0004_google_integrations.sql'),
      'utf8'
    );
    expect(sql).toContain('constraint integration_connections_id_user_unique unique (id, user_id)');
    expect(sql).toContain('constraint integration_secrets_conn_owner_fkey');
    expect(sql).toContain('foreign key (connection_id, user_id)');
    expect(sql).toContain('references public.integration_connections(id, user_id)');
    expect(sql).toContain('alter table public.integration_secrets enable row level security');
    expect(sql).toContain('as restrictive');
    expect(sql).toContain('revoke all on table public.integration_secrets from anon, authenticated, public');
    expect(sql).toContain('grant all privileges on table public.integration_secrets to service_role');
    expect(sql).toContain('revoke all on table public.integration_oauth_nonces from anon, authenticated, public');
    expect(sql).toContain('grant all privileges on table public.integration_oauth_nonces to service_role');
    expect(sql).toMatch(/revoke all on table public\.integration_connections from anon, authenticated, public;\s*grant select, insert, update, delete on table public\.integration_connections to authenticated;/);
    expect(sql).toMatch(/integration_oauth_nonces\s*\([\s\S]*consumed_at timestamptz\s*\)/);
    expect(sql).not.toMatch(/consumed_at timestamptz not null/i);
    expect(sql).not.toMatch(/consumed_at[\s\S]*default/i);
  });
});

describe('Phase 3.1 — OAuth PKCE, State/Nonce, ID Token & Incremental Lifecycle', () => {
  it('computes RFC 7636 PKCE S256 challenge and enforces durable single-use, user-bound, non-expired HMAC state', async () => {
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = TEST_KEY_V1;
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = computePkceS256Challenge(verifier);
    expect(challenge).toBe(crypto.createHash('sha256').update(verifier).digest('base64url'));

    const nowMs = Date.UTC(2026, 11, 12, 8, 0, 0);
    const created = createSignedOAuthState({
      userId: 'user-1',
      codeVerifier: verifier,
      requestedScopes: [...GOOGLE_IDENTITY_SCOPES],
      bundle: 'identity',
      mode: 'connect',
      nowMs,
    });

    // Expired state rejected
    const expired = verifySignedOAuthState({
      queryState: created.stateParam,
      cookieToken: created.cookieToken,
      expectedUserId: 'user-1',
      nowMs: nowMs + 6 * 60_000,
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.errorCode).toBe('expired_state');

    // Tampered query state rejected
    const csrf = verifySignedOAuthState({
      queryState: 'wrong-state',
      cookieToken: created.cookieToken,
      expectedUserId: 'user-1',
      nowMs: nowMs + 10_000,
    });
    expect(csrf.ok).toBe(false);
    if (!csrf.ok) expect(csrf.errorCode).toBe('state_mismatch');

    // Wrong session user rejected
    const wrongUser = verifySignedOAuthState({
      queryState: created.stateParam,
      cookieToken: created.cookieToken,
      expectedUserId: 'attacker-user',
      nowMs: nowMs + 10_000,
    });
    expect(wrongUser.ok).toBe(false);
    if (!wrongUser.ok) expect(wrongUser.errorCode).toBe('user_mismatch');

    // Valid stateless signature verification passes on any instance
    const ok = verifySignedOAuthState({
      queryState: created.stateParam,
      cookieToken: created.cookieToken,
      expectedUserId: 'user-1',
      nowMs: nowMs + 10_000,
    });
    expect(ok.ok).toBe(true);

    // Durable persistent nonce lock lifecycle:
    // 1) issued unconsumed (`consumed_at === null`)
    // 2) cross-user rejected without consuming
    // 3) first valid user consumption succeeds (`consumed_at` set)
    // 4) second consumption fails (`nonce_replayed`)
    // 5) expired nonce rejected without being marked consumed
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-nonce-'));
    const noncesFile = path.join(tmpDir, 'nonces.json');
    try {
      await issueOAuthNonce(
        {
          nonce: created.nonce,
          userId: 'user-1',
          expiresAtMs: nowMs + 5 * 60_000,
          nowMs,
        },
        { localNoncesFile: noncesFile }
      );

      // Verify newly inserted nonce begins unconsumed (consumed_at === null)
      const afterIssueRaw = JSON.parse(await fs.readFile(noncesFile, 'utf8')) as {
        nonces: Array<{ nonce: string; user_id: string; consumed_at: string | null }>;
      };
      expect(afterIssueRaw.nonces).toHaveLength(1);
      expect(afterIssueRaw.nonces[0].consumed_at).toBeNull();

      // Cross-user consumption attempt is rejected AND does NOT consume user-1's nonce
      const crossUserAttempt = await consumeOAuthNonceOnce(
        {
          nonce: created.nonce,
          userId: 'attacker-user',
          nowMs: nowMs + 5_000,
        },
        { localNoncesFile: noncesFile }
      );
      expect(crossUserAttempt.ok).toBe(false);
      if (!crossUserAttempt.ok) expect(crossUserAttempt.errorCode).toBe('user_mismatch');

      const afterCrossAttemptRaw = JSON.parse(await fs.readFile(noncesFile, 'utf8')) as {
        nonces: Array<{ consumed_at: string | null }>;
      };
      expect(afterCrossAttemptRaw.nonces[0].consumed_at).toBeNull();

      // First valid consumption succeeds and sets consumed_at
      const firstUse = await consumeOAuthNonceOnce(
        {
          nonce: created.nonce,
          userId: 'user-1',
          nowMs: nowMs + 10_000,
        },
        { localNoncesFile: noncesFile }
      );
      expect(firstUse.ok).toBe(true);
      if (firstUse.ok) {
        expect(firstUse.consumedAt).toBeTruthy();
      }

      // Second consumption fails
      const secondReplay = await consumeOAuthNonceOnce(
        {
          nonce: created.nonce,
          userId: 'user-1',
          nowMs: nowMs + 15_000,
        },
        { localNoncesFile: noncesFile }
      );
      expect(secondReplay.ok).toBe(false);
      if (!secondReplay.ok) expect(secondReplay.errorCode).toBe('nonce_replayed');

      // Expired nonce cannot be consumed
      await issueOAuthNonce(
        {
          nonce: 'soon-to-expire-nonce',
          userId: 'user-1',
          expiresAtMs: nowMs + 30_000,
          nowMs,
        },
        { localNoncesFile: noncesFile }
      );
      const expiredConsume = await consumeOAuthNonceOnce(
        {
          nonce: 'soon-to-expire-nonce',
          userId: 'user-1',
          nowMs: nowMs + 40_000,
        },
        { localNoncesFile: noncesFile }
      );
      expect(expiredConsume.ok).toBe(false);
      if (!expiredConsume.ok) expect(expiredConsume.errorCode).toBe('expired_state');

      // Invalid / non-finite expiry timestamps in Local Private Mode MUST reject with expired_state
      await fs.writeFile(
        noncesFile,
        JSON.stringify({
          version: 1,
          nonces: [
            {
              nonce: 'invalid-expiry-string',
              user_id: 'user-1',
              expires_at: 'not-a-valid-date',
              consumed_at: null,
            },
            {
              nonce: 'empty-expiry-string',
              user_id: 'user-1',
              expires_at: '',
              consumed_at: null,
            },
          ],
        }),
        'utf8'
      );

      for (const badNonce of ['invalid-expiry-string', 'empty-expiry-string']) {
        const res = await consumeOAuthNonceOnce(
          { nonce: badNonce, userId: 'user-1', nowMs },
          { localNoncesFile: noncesFile }
        );
        expect(res).toEqual({ ok: false, errorCode: 'expired_state' });
      }

      // Duplicate nonce issuance is rejected even when an expired record is retained by bounded cleanup
      await fs.writeFile(
        noncesFile,
        JSON.stringify({
          version: 1,
          nonces: [
            {
              nonce: 'expired-oldest-evicted',
              user_id: 'user-1',
              expires_at: new Date(nowMs - 60_000).toISOString(),
              consumed_at: null,
            },
            {
              nonce: 'expired-retained-nonce',
              user_id: 'user-1',
              expires_at: new Date(nowMs - 10_000).toISOString(),
              consumed_at: null,
            },
          ],
        }),
        'utf8'
      );

      await expect(
        issueOAuthNonce(
          {
            nonce: 'expired-retained-nonce',
            userId: 'user-1',
            expiresAtMs: nowMs + 60_000,
            nowMs,
            cleanupLimit: 1,
          },
          { localNoncesFile: noncesFile }
        )
      ).rejects.toThrow(/Duplicate OAuth nonce issued/);

      const afterDupJson = JSON.parse(await fs.readFile(noncesFile, 'utf8')) as {
        nonces: Array<{ nonce: string }>;
      };
      const matchingCount = afterDupJson.nonces.filter(
        (n) => n.nonce === 'expired-retained-nonce'
      ).length;
      expect(matchingCount).toBe(1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('rejects invalid Google ID token issuer, audience, expiry, nonce, unverified email, and missing sub', () => {
    const nowSec = 1_800_000_000;
    const base = {
      iss: 'https://accounts.google.com',
      aud: 'client-123',
      exp: nowSec + 3600,
      nonce: 'nonce-abc',
      email_verified: true,
      email: 'Founder@Gmail.com',
      sub: 'sub-999',
    };

    const valid = validateGoogleIdTokenClaims(base, {
      expectedAudience: 'client-123',
      expectedNonce: 'nonce-abc',
      nowSec,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.identity.email).toBe('founder@gmail.com');
      expect(valid.identity.sub).toBe('sub-999');
    }

    expect(
      validateGoogleIdTokenClaims({ ...base, iss: 'https://evil.example' }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);

    expect(
      validateGoogleIdTokenClaims({ ...base, aud: 'other-client' }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);

    expect(
      validateGoogleIdTokenClaims({ ...base, exp: nowSec - 10 }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);

    expect(
      validateGoogleIdTokenClaims({ ...base, nonce: 'wrong' }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);

    expect(
      validateGoogleIdTokenClaims({ ...base, email_verified: false }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);

    expect(
      validateGoogleIdTokenClaims({ ...base, sub: '' }, {
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        nowSec,
      }).ok
    ).toBe(false);
  });

  it('builds incremental least-privilege scopes, rejects Google account mismatch, and preserves existing refresh token', () => {
    const identityOnly = buildRequestedScopes([], 'identity');
    expect(identityOnly).toEqual(['openid', 'email', 'profile']);

    const addGmail = buildRequestedScopes(identityOnly, 'gmail');
    expect(addGmail).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(addGmail).not.toContain(GOOGLE_CALENDAR_READ_SCOPE);

    const addCalendar = buildRequestedScopes(addGmail, 'calendar_read');
    expect(addCalendar).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(addCalendar).toContain(GOOGLE_CALENDAR_READ_SCOPE);
    expect(addCalendar).toContain(GOOGLE_CALENDAR_LIST_READ_SCOPE);
    expect(addCalendar.some((s) => s.endsWith('/calendar.events'))).toBe(false);
    expect(addCalendar.some((s) => s.endsWith('/calendar.events.owned'))).toBe(false);

    const addCalendarFull = buildRequestedScopes(addGmail, 'calendar');
    expect(addCalendarFull).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(addCalendarFull).toContain(GOOGLE_CALENDAR_EVENTS_SCOPE);
    expect(addCalendarFull).toContain(GOOGLE_CALENDAR_LIST_READ_SCOPE);
    expect(addCalendarFull.some((s) => s.endsWith('/calendar'))).toBe(false);

    // Incremental upgrade from legacy event-only scopes adds calendar.events & calendarlist.readonly while preserving Gmail & owned scopes
    const upgradeLegacyCalendar = buildRequestedScopes(
      [...GOOGLE_IDENTITY_SCOPES, GOOGLE_GMAIL_READ_SCOPE, GOOGLE_CALENDAR_READ_SCOPE, GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE],
      'calendar'
    );
    expect(upgradeLegacyCalendar).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(upgradeLegacyCalendar).toContain(GOOGLE_CALENDAR_READ_SCOPE);
    expect(upgradeLegacyCalendar).toContain(GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE);
    expect(upgradeLegacyCalendar).toContain(GOOGLE_CALENDAR_EVENTS_SCOPE);
    expect(upgradeLegacyCalendar).toContain(GOOGLE_CALENDAR_LIST_READ_SCOPE);
    expect(upgradeLegacyCalendar.some((s) => s.endsWith('/calendar'))).toBe(false);

    // Adding Gmail later MUST preserve calendarlist.readonly & calendar.events scopes
    const addGmailAfterCalendar = buildRequestedScopes(
      [...GOOGLE_IDENTITY_SCOPES, GOOGLE_CALENDAR_EVENTS_SCOPE, GOOGLE_CALENDAR_LIST_READ_SCOPE],
      'gmail'
    );
    expect(addGmailAfterCalendar).toContain(GOOGLE_GMAIL_READ_SCOPE);
    expect(addGmailAfterCalendar).toContain(GOOGLE_CALENDAR_EVENTS_SCOPE);
    expect(addGmailAfterCalendar).toContain(GOOGLE_CALENDAR_LIST_READ_SCOPE);

    // Capability flags distinguish owned-only vs full calendar.events vs missing calendarList read
    const missingListCaps = deriveCapabilityFlags([
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
    ]);
    expect(missingListCaps.calendarEnabled).toBe(true);
    expect(missingListCaps.calendarWriteEnabled).toBe(true);
    expect(missingListCaps.calendarFullEventsEnabled).toBe(false);
    expect(missingListCaps.calendarListEnabled).toBe(false);
    expect(missingListCaps.calendarSyncEnabled).toBe(false);

    const fullCalEventsCaps = deriveCapabilityFlags([
      ...GOOGLE_IDENTITY_SCOPES,
      GOOGLE_CALENDAR_EVENTS_SCOPE,
      GOOGLE_CALENDAR_LIST_READ_SCOPE,
    ]);
    expect(fullCalEventsCaps.calendarEnabled).toBe(true);
    expect(fullCalEventsCaps.calendarListEnabled).toBe(true);
    expect(fullCalEventsCaps.calendarSyncEnabled).toBe(true);
    expect(fullCalEventsCaps.calendarFullEventsEnabled).toBe(true);
    expect(fullCalEventsCaps.calendarWriteEnabled).toBe(true);

    const existing: IntegrationConnection = {
      id: 'conn-1',
      user_id: 'u-1',
      provider: 'google',
      google_sub: 'sub-original',
      account_email: 'owner@gmail.com',
      status: 'connected',
      granted_scopes: ['openid', 'email', 'profile'],
      gmail_enabled: false,
      calendar_enabled: false,
      token_status: 'valid',
      last_error_code: null,
      last_checked_at: null,
      created_at: '',
      updated_at: '',
    };

    // Different Google account MUST be rejected without overwriting
    const mismatch = resolveGoogleConnectionTransition({
      existingConnection: existing,
      hasExistingSecret: true,
      verifiedIdentity: {
        sub: 'sub-different',
        email: 'other@gmail.com',
        emailVerified: true,
        issuer: 'https://accounts.google.com',
      },
      incomingScopes: [GOOGLE_GMAIL_READ_SCOPE],
      incomingRefreshToken: '1//new-token',
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.errorCode).toBe('account_mismatch');

    // Same Google account WITHOUT incoming refresh_token preserves existing secret cleanly
    const preserve = resolveGoogleConnectionTransition({
      existingConnection: existing,
      hasExistingSecret: true,
      verifiedIdentity: {
        sub: 'sub-original',
        email: 'owner@gmail.com',
        emailVerified: true,
        issuer: 'https://accounts.google.com',
      },
      incomingScopes: [GOOGLE_GMAIL_READ_SCOPE],
      incomingRefreshToken: undefined,
    });
    expect(preserve.ok).toBe(true);
    if (preserve.ok) {
      expect(preserve.secretAction).toBe('preserve_existing');
      expect(preserve.mergedScopes).toContain('openid');
      expect(preserve.mergedScopes).toContain(GOOGLE_GMAIL_READ_SCOPE);
    }
  });

  it('never leaks secrets, ciphertexts, google_sub, or OAuth client secrets in safe status DTO', () => {
    process.env.GOOGLE_CLIENT_ID = 'pub-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'super-secret-google-client-secret';
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY = TEST_KEY_V1;
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

    const runtime = getRuntimeStatus();
    const dto = buildSafeGoogleStatusDto(runtime, {
      id: 'conn-1',
      user_id: 'u-1',
      provider: 'google',
      google_sub: 'sensitive-sub-identifier',
      account_email: 'owner@gmail.com',
      status: 'connected',
      granted_scopes: ['openid', 'email', 'profile'],
      gmail_enabled: false,
      calendar_enabled: false,
      token_status: 'valid',
      last_error_code: null,
      last_checked_at: '2026-12-12T08:00:00Z',
      created_at: '2026-12-12T08:00:00Z',
      updated_at: '2026-12-12T08:00:00Z',
    });

    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain('super-secret-google-client-secret');
    expect(serialized).not.toContain(TEST_KEY_V1);
    expect(serialized).not.toContain('sensitive-sub-identifier');
    expect(serialized).not.toContain('refresh_token');
    expect(dto.connection.gmailSyncImplemented).toBe(false);
    expect(dto.connection.calendarSyncImplemented).toBe(true);
    expect(dto.connection.calendarListPermissionGranted).toBe(false);
    expect(dto.connection.calendarSyncPermissionGranted).toBe(false);
    expect(dto.connection.calendarWritePermissionGranted).toBe(false);

    const grantedDto = buildSafeGoogleStatusDto(runtime, {
      id: 'conn-2',
      user_id: 'u-1',
      provider: 'google',
      google_sub: 'sensitive-sub-identifier',
      account_email: 'owner@gmail.com',
      status: 'connected',
      granted_scopes: [
        'openid',
        'email',
        'profile',
        GOOGLE_GMAIL_READ_SCOPE,
        GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
        GOOGLE_CALENDAR_LIST_READ_SCOPE,
      ],
      gmail_enabled: true,
      calendar_enabled: true,
      token_status: 'valid',
      last_error_code: null,
      last_checked_at: '2026-12-12T08:00:00Z',
      created_at: '2026-12-12T08:00:00Z',
      updated_at: '2026-12-12T08:00:00Z',
    });
    expect(grantedDto.connection.gmailPermissionGranted).toBe(true);
    expect(grantedDto.connection.calendarListPermissionGranted).toBe(true);
    expect(grantedDto.connection.calendarReadPermissionGranted).toBe(true);
    expect(grantedDto.connection.calendarSyncPermissionGranted).toBe(true);
    expect(grantedDto.connection.calendarFullEventsPermissionGranted).toBe(false);
    expect(grantedDto.connection.calendarWritePermissionGranted).toBe(true);

    const upgradedDto = buildSafeGoogleStatusDto(runtime, {
      id: 'conn-3',
      user_id: 'u-1',
      provider: 'google',
      google_sub: 'sensitive-sub-identifier',
      account_email: 'owner@gmail.com',
      status: 'connected',
      granted_scopes: [
        'openid',
        'email',
        'profile',
        GOOGLE_GMAIL_READ_SCOPE,
        GOOGLE_CALENDAR_EVENTS_SCOPE,
        GOOGLE_CALENDAR_LIST_READ_SCOPE,
      ],
      gmail_enabled: true,
      calendar_enabled: true,
      token_status: 'valid',
      last_error_code: null,
      last_checked_at: '2026-12-12T08:00:00Z',
      created_at: '2026-12-12T08:00:00Z',
      updated_at: '2026-12-12T08:00:00Z',
    });
    expect(upgradedDto.connection.calendarFullEventsPermissionGranted).toBe(true);
  });

  it('rejects open-redirect bypass vectors in returnTo while preserving approved internal paths', () => {
    // Legitimate internal routes preserved
    expect(sanitizeReturnToPath('/')).toBe('/');
    expect(sanitizeReturnToPath('/calendar')).toBe('/calendar');
    expect(sanitizeReturnToPath('/settings')).toBe('/settings');
    expect(sanitizeReturnToPath('/business?tab=ventures')).toBe('/business');
    expect(sanitizeReturnToPath('/study')).toBe('/study');

    // Malicious external / protocol-relative / backslash / encoded / arbitrary redirects rejected -> /business
    const attacks = [
      '',
      'https://evil.com',
      'http://evil.com/phish',
      '//evil.com',
      '///evil.com',
      '/\\evil.com',
      '\\evil.com',
      '/%2f/evil.com',
      '/%5cevil.com',
      '/%2Fevil.com',
      '/business@evil.com',
      ' /settings',
      '/settings\r\nLocation: https://evil.com',
      'javascript:alert(1)',
      '/api/auth/logout',
      '/admin-unapproved',
    ];
    for (const payload of attacks) {
      expect(sanitizeReturnToPath(payload)).toBe('/business');
    }
  });

  it('enforces bounded cleanup of expired OAuth nonces without deleting unexpired records and handles simultaneous races atomically', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-nonce-race-'));
    const noncesFile = path.join(tmpDir, 'nonces.json');
    const nowMs = Date.UTC(2026, 11, 12, 9, 0, 0);

    try {
      // Seed 5 unconsumed nonces expiring at nowMs + 20s, and 2 active nonces expiring at nowMs + 200s
      for (let i = 0; i < 5; i++) {
        await issueOAuthNonce(
          {
            nonce: `old-nonce-${i}`,
            userId: 'u-1',
            expiresAtMs: nowMs + 20_000 + i * 1000,
            nowMs,
          },
          { localNoncesFile: noncesFile }
        );
      }
      await issueOAuthNonce(
        {
          nonce: 'active-nonce-1',
          userId: 'u-1',
          expiresAtMs: nowMs + 200_000,
          nowMs,
        },
        { localNoncesFile: noncesFile }
      );
      await issueOAuthNonce(
        {
          nonce: 'active-nonce-2',
          userId: 'u-1',
          expiresAtMs: nowMs + 240_000,
          nowMs,
        },
        { localNoncesFile: noncesFile }
      );

      // Consume active-nonce-1 once cleanly
      const firstActive = await consumeOAuthNonceOnce(
        { nonce: 'active-nonce-1', userId: 'u-1', nowMs },
        { localNoncesFile: noncesFile }
      );
      expect(firstActive.ok).toBe(true);

      // Advance clock to nowMs + 50s: 5 old nonces are expired, 2 active nonces are still valid
      const tCleanup = nowMs + 50_000;

      // First bounded cleanup with limit=3 drops at most 3 oldest expired, preserving all unexpired
      const dropped1 = await cleanupExpiredOAuthNonces(
        { nowMs: tCleanup, limit: 3 },
        { localNoncesFile: noncesFile }
      );
      expect(dropped1).toBe(3);

      // Consumed unexpired nonce still blocks replay!
      const stillBlocked = await consumeOAuthNonceOnce(
        {
          nonce: 'active-nonce-1',
          userId: 'u-1',
          nowMs: tCleanup,
        },
        { localNoncesFile: noncesFile }
      );
      expect(stillBlocked.ok).toBe(false);
      if (!stillBlocked.ok) expect(stillBlocked.errorCode).toBe('nonce_replayed');

      // Second cleanup drops remaining 2 expired nonces and retains both unexpired nonces
      const dropped2 = await cleanupExpiredOAuthNonces(
        { nowMs: tCleanup, limit: 10 },
        { localNoncesFile: noncesFile }
      );
      expect(dropped2).toBe(2);
      const rawJson = JSON.parse(await fs.readFile(noncesFile, 'utf8')) as {
        nonces: Array<{ nonce: string }>;
      };
      expect(rawJson.nonces.map((n) => n.nonce).sort()).toEqual([
        'active-nonce-1',
        'active-nonce-2',
      ]);

      // Issue unconsumed nonce, then fire 10 simultaneous concurrent consume calls: strictly ONE winner, 9 rejected
      await issueOAuthNonce(
        {
          nonce: 'concurrent-single-use-nonce',
          userId: 'u-1',
          expiresAtMs: tCleanup + 60_000,
          nowMs: tCleanup,
        },
        { localNoncesFile: noncesFile }
      );
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          consumeOAuthNonceOnce(
            {
              nonce: 'concurrent-single-use-nonce',
              userId: 'u-1',
              nowMs: tCleanup,
            },
            { localNoncesFile: noncesFile }
          )
        )
      );
      const successes = results.filter((r) => r.ok);
      const replays = results.filter((r) => !r.ok && r.errorCode === 'nonce_replayed');
      expect(successes).toHaveLength(1);
      expect(replays).toHaveLength(9);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

async function transpileVaultBundleForChildProcess(outDir: string) {
  const files: Array<{ src: string; out: string }> = [
    { src: path.join(process.cwd(), 'src/lib/config.ts'), out: 'config.cjs' },
    { src: path.join(process.cwd(), 'src/lib/integrations/token-crypto.ts'), out: 'token-crypto.cjs' },
    { src: path.join(process.cwd(), 'src/lib/integrations/token-vault.ts'), out: 'token-vault.cjs' },
  ];
  for (const f of files) {
    let source = await fs.readFile(f.src, 'utf8');
    source = source
      .replaceAll("'@/lib/config'", "'./config.cjs'")
      .replaceAll('"@/lib/config"', '"./config.cjs"')
      .replaceAll("'@/lib/integrations/token-crypto'", "'./token-crypto.cjs'")
      .replaceAll('"@/lib/integrations/token-crypto"', '"./token-crypto.cjs"');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    await fs.writeFile(path.join(outDir, f.out), transpiled.outputText, 'utf8');
  }
}

function runChildProcess(scriptPath: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: '',
        NODE_PATH: path.join(process.cwd(), 'node_modules'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += String(d);
    });
    child.stderr.on('data', (d) => {
      stderr += String(d);
    });
    child.on('close', (code) => {
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

describe('Phase 3.1 — Exclusive File Lock Lease, Multi-Process & Recovery', () => {
  it('keeps an active slow lock protected past 5 seconds via heartbeat without allowing another caller to reclaim it', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-lock-slow-'));
    const targetFile = path.join(tmpDir, 'target.json');
    const events: string[] = [];

    try {
      const holderA = withExclusiveFileLock(targetFile, async () => {
        events.push('A_start');
        // Hold > 5s (default leaseMs is 5000ms) while active heartbeat keeps lease alive
        await new Promise((r) => setTimeout(r, 5500));
        events.push('A_end');
        return 'A_done';
      });

      await new Promise((r) => setTimeout(r, 300));
      const waiterB = withExclusiveFileLock(targetFile, async () => {
        events.push('B_start');
        events.push('B_end');
        return 'B_done';
      });

      const [resA, resB] = await Promise.all([holderA, waiterB]);
      expect(resA).toBe('A_done');
      expect(resB).toBe('B_done');
      expect(events).toEqual(['A_start', 'A_end', 'B_start', 'B_end']);

      const remaining = await fs.readdir(tmpDir);
      expect(remaining.some((f) => f.includes('.lock'))).toBe(false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 15_000);

  it('enforces mutual exclusion across simultaneous separate OS processes for both file locks and OAuth nonce consumption', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-lock-mp-'));
    const targetFile = path.join(tmpDir, 'shared.json');
    const traceFile = path.join(tmpDir, 'trace.log');
    const noncesFile = path.join(tmpDir, 'nonces.json');

    try {
      await issueOAuthNonce(
        {
          nonce: 'multi-process-shared-nonce',
          userId: 'user-mp',
          expiresAtMs: Date.now() + 60_000,
        },
        { localNoncesFile: noncesFile }
      );
      await transpileVaultBundleForChildProcess(tmpDir);
      const workerScript = path.join(tmpDir, 'worker.cjs');
      await fs.writeFile(
        workerScript,
        `
        const fs = require('node:fs/promises');
        const vault = require('./token-vault.cjs');
        (async () => {
          const workerId = process.argv[2];
          const targetFile = process.argv[3];
          const traceFile = process.argv[4];
          const noncesFile = process.argv[5];
          const lockStatus = await vault.withExclusiveFileLock(targetFile, async () => {
            await fs.appendFile(traceFile, 'START:' + workerId + '\\n', 'utf8');
            await new Promise((r) => setTimeout(r, 45));
            await fs.appendFile(traceFile, 'END:' + workerId + '\\n', 'utf8');
            return 'ok';
          });
          const nonceRes = await vault.consumeOAuthNonceOnce(
            {
              nonce: 'multi-process-shared-nonce',
              userId: 'user-mp',
            },
            { localNoncesFile: noncesFile }
          );
          console.log(JSON.stringify({ workerId, lockStatus, nonceRes }));
        })().catch((err) => {
          console.error(err);
          process.exit(1);
        });
        `,
        'utf8'
      );

      const runs = await Promise.all(
        ['w1', 'w2', 'w3', 'w4'].map((id) =>
          runChildProcess(workerScript, [id, targetFile, traceFile, noncesFile])
        )
      );

      for (const r of runs) {
        expect(r.code, r.stderr).toBe(0);
      }

      // Every START:<id> must immediately precede END:<id> (zero concurrent overlap)
      const traceLines = (await fs.readFile(traceFile, 'utf8')).trim().split('\n');
      expect(traceLines).toHaveLength(8);
      for (let i = 0; i < traceLines.length; i += 2) {
        const startId = traceLines[i].split(':')[1]?.trim();
        const endId = traceLines[i + 1].split(':')[1]?.trim();
        expect(traceLines[i].startsWith('START:')).toBe(true);
        expect(traceLines[i + 1].startsWith('END:')).toBe(true);
        expect(endId).toBe(startId);
      }

      // Across 4 simultaneous OS processes, strictly ONE wins the OAuth nonce lock
      const parsedOutputs = runs.map((r) => JSON.parse(r.stdout.trim()) as {
        nonceRes: { ok: boolean; errorCode?: string };
      });
      const nonceWinners = parsedOutputs.filter((o) => o.nonceRes.ok);
      const nonceReplays = parsedOutputs.filter(
        (o) => !o.nonceRes.ok && o.nonceRes.errorCode === 'nonce_replayed'
      );
      expect(nonceWinners).toHaveLength(1);
      expect(nonceReplays).toHaveLength(3);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 15_000);

  it('recovers cleanly when the lock owner process has genuinely died and leaves lock clean after exceptions', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-lock-dead-'));
    const targetFile = path.join(tmpDir, 'dead-test.json');
    const lockPath = `${targetFile}.lock`;

    try {
      // Spawn a child that writes an abandoned lock with its PID and crashes immediately without cleanup
      const crashScript = path.join(tmpDir, 'crash.cjs');
      await fs.writeFile(
        crashScript,
        `
        const fs = require('node:fs');
        fs.writeFileSync(process.argv[2], JSON.stringify({
          ownerId: process.pid + ':abandoned',
          pid: process.pid,
          acquiredAtMs: Date.now(),
          heartbeatAtMs: Date.now(),
          leaseMs: 5000
        }));
        process.exit(1);
        `,
        'utf8'
      );
      const crashed = await runChildProcess(crashScript, [lockPath]);
      expect(crashed.code).toBe(1);

      // New caller detects dead PID (ESRCH), safely reclaims lock, runs work cleanly
      const recovered = await withExclusiveFileLock(targetFile, async () => 'reclaimed_ok');
      expect(recovered).toBe('reclaimed_ok');

      // Exception inside locked callback still releases lock cleanly so subsequent call succeeds
      await expect(
        withExclusiveFileLock(targetFile, async () => {
          throw new Error('simulated callback failure');
        })
      ).rejects.toThrow('simulated callback failure');

      const filesAfter = await fs.readdir(tmpDir);
      expect(filesAfter.some((f) => f.includes('.lock'))).toBe(false);

      const afterError = await withExclusiveFileLock(targetFile, async () => 'post_error_ok');
      expect(afterError).toBe('post_error_ok');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
