import crypto from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client, type TokenPayload } from 'google-auth-library';
import { getGoogleOAuthConfig, isIntegrationVaultConfigured, type RuntimeStatus } from '@/lib/config';
import type { IntegrationConnection } from '@/lib/types';

if (typeof window !== 'undefined') {
  throw new Error('google-oauth cannot be imported in client/browser code.');
}

export const GOOGLE_IDENTITY_SCOPES = ['openid', 'email', 'profile'] as const;
export const GOOGLE_GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GOOGLE_CALENDAR_LIST_READ_SCOPE =
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
export const GOOGLE_CALENDAR_READ_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.owned.readonly';
export const GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.owned';
export const GOOGLE_CALENDAR_EVENTS_SCOPE =
  'https://www.googleapis.com/auth/calendar.events';

const PRESERVED_KNOWN_GOOGLE_SCOPES = new Set<string>([
  ...GOOGLE_IDENTITY_SCOPES,
  GOOGLE_GMAIL_READ_SCOPE,
  GOOGLE_CALENDAR_LIST_READ_SCOPE,
  'https://www.googleapis.com/auth/calendar.calendarlist',
  GOOGLE_CALENDAR_READ_SCOPE,
  'https://www.googleapis.com/auth/calendar.events.readonly',
  GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar',
]);

export const GOOGLE_OAUTH_STATE_COOKIE = 'arc_google_oauth_state';
export const OAUTH_STATE_TTL_MS = 5 * 60 * 1000;

export type OAuthScopeBundle = 'identity' | 'gmail' | 'calendar_read' | 'calendar';
export type OAuthActionMode = 'connect' | 'incremental' | 'reconnect';

const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getOAuthStateSigningSecret(): string {
  const key =
    process.env.ARC_INTEGRATION_ENCRYPTION_KEY?.trim() ||
    process.env.ARC_SESSION_SECRET?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    '';
  if (!key) {
    throw new Error(
      'Server OAuth state signing secret is unavailable. Configure ARC_INTEGRATION_ENCRYPTION_KEY.'
    );
  }
  return crypto.createHash('sha256').update(`arc:google-oauth-state:${key}`).digest('hex');
}

export function buildRequestedScopes(
  existingScopes: string[],
  bundle: OAuthScopeBundle
): string[] {
  const scopeSet = new Set<string>(GOOGLE_IDENTITY_SCOPES);
  for (const s of existingScopes) {
    if (PRESERVED_KNOWN_GOOGLE_SCOPES.has(s)) {
      scopeSet.add(s);
    }
  }
  if (bundle === 'gmail') {
    scopeSet.add(GOOGLE_GMAIL_READ_SCOPE);
  } else if (bundle === 'calendar_read') {
    scopeSet.add(GOOGLE_CALENDAR_READ_SCOPE);
    scopeSet.add(GOOGLE_CALENDAR_LIST_READ_SCOPE);
  } else if (bundle === 'calendar') {
    scopeSet.add(GOOGLE_CALENDAR_EVENTS_SCOPE);
    scopeSet.add(GOOGLE_CALENDAR_LIST_READ_SCOPE);
  }
  return Array.from(scopeSet);
}

export function deriveCapabilityFlags(scopes: string[]): {
  gmailEnabled: boolean;
  calendarEnabled: boolean;
  calendarListEnabled: boolean;
  calendarSyncEnabled: boolean;
  calendarFullEventsEnabled: boolean;
  calendarWriteEnabled: boolean;
} {
  const set = new Set(scopes);
  const calendarFullEventsEnabled =
    set.has(GOOGLE_CALENDAR_EVENTS_SCOPE) ||
    set.has('https://www.googleapis.com/auth/calendar');
  const calendarWriteEnabled =
    calendarFullEventsEnabled || set.has(GOOGLE_CALENDAR_EVENTS_OWNED_SCOPE);
  const calendarEnabled =
    set.has(GOOGLE_CALENDAR_READ_SCOPE) ||
    set.has('https://www.googleapis.com/auth/calendar.events.readonly') ||
    set.has('https://www.googleapis.com/auth/calendar.readonly') ||
    calendarWriteEnabled;
  const calendarListEnabled =
    set.has(GOOGLE_CALENDAR_LIST_READ_SCOPE) ||
    set.has('https://www.googleapis.com/auth/calendar.calendarlist') ||
    set.has('https://www.googleapis.com/auth/calendar.readonly') ||
    set.has('https://www.googleapis.com/auth/calendar');
  return {
    gmailEnabled: set.has(GOOGLE_GMAIL_READ_SCOPE),
    calendarEnabled,
    calendarListEnabled,
    calendarSyncEnabled: calendarEnabled && calendarListEnabled,
    calendarFullEventsEnabled,
    calendarWriteEnabled,
  };
}

export function computePkceS256Challenge(codeVerifier: string): string {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) {
    throw new Error('PKCE code verifier length must be between 43 and 128 characters.');
  }
  return crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export interface SignedOAuthStatePayload {
  userId: string;
  stateParam: string;
  nonce: string;
  codeVerifier: string;
  requestedScopes: string[];
  bundle: OAuthScopeBundle;
  mode: OAuthActionMode;
  returnTo: string;
  iat: number;
  exp: number;
}

export const APPROVED_OAUTH_RETURN_PATHS = new Set<string>([
  '/',
  '/calendar',
  '/business',
  '/settings',
  '/study',
  '/plan',
  '/progress',
  '/finance',
  '/network',
  '/content',
  '/vault',
  '/personal',
  '/quotes',
  '/arc',
  '/briefings',
  '/search',
]);

function hasControlOrUnsafeRedirectChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return /[\\@:]/.test(value) || /%2f|%5c|%00|%0a|%0d/i.test(value);
}

/**
 * Strictly validates `returnTo` against approved internal ARC paths.
 * Rejects absolute URLs, protocol-relative URLs, backslashes, encoded slashes,
 * control characters, credentials, and arbitrary external/unapproved paths.
 */
export function sanitizeReturnToPath(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') {
    return '/business';
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw) {
    return '/business';
  }
  if (
    hasControlOrUnsafeRedirectChar(trimmed) ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//')
  ) {
    return '/business';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'https://arc.local');
  } catch {
    return '/business';
  }

  if (parsed.origin !== 'https://arc.local') {
    return '/business';
  }

  if (!APPROVED_OAUTH_RETURN_PATHS.has(parsed.pathname)) {
    return '/business';
  }

  // Return strictly the canonical approved pathname
  return parsed.pathname;
}

export function createSignedOAuthState(params: {
  userId: string;
  codeVerifier: string;
  requestedScopes: string[];
  bundle: OAuthScopeBundle;
  mode: OAuthActionMode;
  returnTo?: string;
  nowMs?: number;
}): { stateParam: string; nonce: string; cookieToken: string } {
  const nowMs = params.nowMs ?? Date.now();
  const stateParam = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');

  const payload: SignedOAuthStatePayload = {
    userId: params.userId,
    stateParam,
    nonce,
    codeVerifier: params.codeVerifier,
    requestedScopes: params.requestedScopes,
    bundle: params.bundle,
    mode: params.mode,
    returnTo: sanitizeReturnToPath(params.returnTo),
    iat: nowMs,
    exp: nowMs + OAUTH_STATE_TTL_MS,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOAuthStateSigningSecret())
    .update(encoded)
    .digest('base64url');

  return {
    stateParam,
    nonce,
    cookieToken: `${encoded}.${sig}`,
  };
}

export type VerifyOAuthStateResult =
  | { ok: true; payload: SignedOAuthStatePayload }
  | { ok: false; errorCode: string; error: string };

export function verifySignedOAuthState(params: {
  queryState: string | null;
  cookieToken: string | null | undefined;
  expectedUserId: string;
  nowMs?: number;
}): VerifyOAuthStateResult {
  const nowMs = params.nowMs ?? Date.now();

  if (!params.queryState || !params.cookieToken) {
    return { ok: false, errorCode: 'missing_state', error: 'Missing OAuth state or security cookie.' };
  }

  const parts = params.cookieToken.split('.');
  if (parts.length !== 2) {
    return { ok: false, errorCode: 'malformed_state', error: 'Malformed OAuth state cookie.' };
  }
  const [encoded, sig] = parts;
  if (!encoded || !sig) {
    return { ok: false, errorCode: 'malformed_state', error: 'Malformed OAuth state cookie.' };
  }

  let expectedSig: string;
  try {
    expectedSig = crypto
      .createHmac('sha256', getOAuthStateSigningSecret())
      .update(encoded)
      .digest('base64url');
  } catch {
    return { ok: false, errorCode: 'crypto_unconfigured', error: 'OAuth state verification key missing.' };
  }

  if (!timingSafeMatch(sig, expectedSig)) {
    return { ok: false, errorCode: 'invalid_signature', error: 'Invalid OAuth state signature.' };
  }

  let payload: SignedOAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedOAuthStatePayload;
  } catch {
    return { ok: false, errorCode: 'malformed_payload', error: 'Unreadable OAuth state payload.' };
  }

  if (!payload.exp || nowMs > payload.exp) {
    return { ok: false, errorCode: 'expired_state', error: 'OAuth session expired. Please try again.' };
  }

  if (!timingSafeMatch(payload.stateParam || '', params.queryState)) {
    return { ok: false, errorCode: 'state_mismatch', error: 'OAuth state mismatch (CSRF protection triggered).' };
  }

  if (payload.userId !== params.expectedUserId) {
    return { ok: false, errorCode: 'user_mismatch', error: 'OAuth callback user does not match active session.' };
  }

  if (!payload.nonce || !payload.codeVerifier) {
    return { ok: false, errorCode: 'nonce_missing', error: 'OAuth nonce or PKCE verifier missing.' };
  }

  return { ok: true, payload };
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  issuer: string;
}

export function validateGoogleIdTokenClaims(
  payload: Partial<TokenPayload> | undefined | null,
  params: {
    expectedAudience: string;
    expectedNonce: string;
    nowSec?: number;
  }
): { ok: true; identity: VerifiedGoogleIdentity } | { ok: false; error: string } {
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  if (!payload) {
    return { ok: false, error: 'Missing Google ID token payload.' };
  }
  if (!payload.iss || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
    return { ok: false, error: 'Invalid Google ID token issuer.' };
  }
  if (!payload.aud || payload.aud !== params.expectedAudience) {
    return { ok: false, error: 'Google ID token audience mismatch.' };
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, error: 'Google ID token has expired.' };
  }
  if (!payload.nonce || !timingSafeMatch(payload.nonce, params.expectedNonce)) {
    return { ok: false, error: 'Google ID token nonce mismatch.' };
  }
  if (payload.email_verified !== true || !payload.email || !payload.email.trim()) {
    return { ok: false, error: 'Google account email must be verified.' };
  }
  if (!payload.sub || !payload.sub.trim()) {
    return { ok: false, error: 'Google ID token missing subject identifier (sub).' };
  }
  return {
    ok: true,
    identity: {
      sub: payload.sub.trim(),
      email: payload.email.trim().toLowerCase(),
      emailVerified: true,
      issuer: payload.iss,
    },
  };
}

export async function verifyGoogleIdToken(
  client: OAuth2Client,
  idToken: string,
  expectedAudience: string,
  expectedNonce: string
): Promise<VerifiedGoogleIdentity> {
  const ticket = await client.verifyIdToken({
    idToken,
    audience: expectedAudience,
  });
  const checked = validateGoogleIdTokenClaims(ticket.getPayload(), {
    expectedAudience,
    expectedNonce,
  });
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  return checked.identity;
}

export type ConnectionTransitionOutcome =
  | {
      ok: true;
      secretAction: 'save_new' | 'preserve_existing';
      refreshToken?: string;
      mergedScopes: string[];
    }
  | {
      ok: false;
      errorCode: 'account_mismatch' | 'missing_refresh_token';
      errorMessage: string;
    };

export function resolveGoogleConnectionTransition(params: {
  existingConnection: IntegrationConnection | null;
  hasExistingSecret: boolean;
  verifiedIdentity: VerifiedGoogleIdentity;
  incomingScopes: string[];
  incomingRefreshToken?: string | null;
}): ConnectionTransitionOutcome {
  const { existingConnection, hasExistingSecret, verifiedIdentity, incomingScopes, incomingRefreshToken } =
    params;

  if (
    existingConnection &&
    existingConnection.google_sub &&
    existingConnection.status !== 'revoked' &&
    existingConnection.google_sub !== verifiedIdentity.sub
  ) {
    return {
      ok: false,
      errorCode: 'account_mismatch',
      errorMessage: `ARC is already linked to ${existingConnection.account_email}. Disconnect it before connecting a different Google account.`,
    };
  }

  const sameAccount = Boolean(
    existingConnection?.google_sub && existingConnection.google_sub === verifiedIdentity.sub
  );
  const mergedScopes = Array.from(
    new Set([
      ...(sameAccount ? existingConnection?.granted_scopes || [] : []),
      ...incomingScopes.filter(Boolean),
    ])
  );

  const trimmedIncoming = incomingRefreshToken?.trim() || '';
  if (trimmedIncoming) {
    return {
      ok: true,
      secretAction: 'save_new',
      refreshToken: trimmedIncoming,
      mergedScopes,
    };
  }

  if (sameAccount && hasExistingSecret) {
    return {
      ok: true,
      secretAction: 'preserve_existing',
      mergedScopes,
    };
  }

  return {
    ok: false,
    errorCode: 'missing_refresh_token',
    errorMessage:
      'Google did not issue an offline refresh token. Please retry with Reconnect to grant offline access.',
  };
}

export function createGoogleOAuthClient() {
  const cfg = getGoogleOAuthConfig();
  if (!cfg.configured) {
    throw new Error(cfg.error || 'Google OAuth credentials are not configured on the server.');
  }
  return {
    cfg,
    client: new OAuth2Client(cfg.clientId, cfg.clientSecret, cfg.redirectUri),
  };
}

export async function generateGoogleAuthRedirect(params: {
  userId: string;
  existingConnection: IntegrationConnection | null;
  hasExistingSecret: boolean;
  bundle: OAuthScopeBundle;
  mode: OAuthActionMode;
  returnTo?: string;
}): Promise<{ authUrl: string; cookieToken: string; nonce: string; expiresAtMs: number }> {
  const { client } = createGoogleOAuthClient();
  if (!isIntegrationVaultConfigured()) {
    throw new Error('Encrypted token vault is not configured (ARC_INTEGRATION_ENCRYPTION_KEY required).');
  }

  const pkce = await client.generateCodeVerifierAsync();
  const requestedScopes = buildRequestedScopes(
    params.existingConnection?.granted_scopes || [],
    params.bundle
  );

  const nowMs = Date.now();
  const { stateParam, nonce, cookieToken } = createSignedOAuthState({
    userId: params.userId,
    codeVerifier: pkce.codeVerifier,
    requestedScopes,
    bundle: params.bundle,
    mode: params.mode,
    returnTo: params.returnTo,
    nowMs,
  });

  // Only force consent screen when no encrypted refresh token exists or user explicitly requested reconnect
  const needsConsentPrompt =
    params.mode === 'reconnect' ||
    !params.existingConnection ||
    params.existingConnection.status !== 'connected' ||
    !params.hasExistingSecret;

  const authUrl = client.generateAuthUrl({
    access_type: 'offline',
    include_granted_scopes: true,
    scope: requestedScopes,
    state: stateParam,
    nonce,
    code_challenge: pkce.codeChallenge || computePkceS256Challenge(pkce.codeVerifier),
    code_challenge_method: CodeChallengeMethod.S256,
    ...(needsConsentPrompt ? { prompt: 'consent' } : {}),
    ...(params.existingConnection?.account_email && params.mode !== 'connect'
      ? { login_hint: params.existingConnection.account_email }
      : {}),
  });

  return { authUrl, cookieToken, nonce, expiresAtMs: nowMs + OAUTH_STATE_TTL_MS };
}

export async function revokeGoogleRefreshToken(refreshToken: string): Promise<boolean> {
  const body = new URLSearchParams({ token: refreshToken });
  try {
    const res = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    // Google returns 200 on revoke; 400 invalid_token if already revoked by user
    return res.ok;
  } catch {
    return false;
  }
}

export interface SafeGoogleIntegrationStatusDto {
  configured: boolean;
  partial: boolean;
  vaultReady: boolean;
  configError: string | null;
  connection: {
    status: IntegrationConnection['status'];
    accountEmail: string;
    grantedScopes: string[];
    gmailPermissionGranted: boolean;
    calendarListPermissionGranted: boolean;
    calendarReadPermissionGranted: boolean;
    calendarSyncPermissionGranted: boolean;
    calendarFullEventsPermissionGranted: boolean;
    calendarWritePermissionGranted: boolean;
    gmailSyncImplemented: false;
    calendarSyncImplemented: true;
    lastCalendarSyncedAt: string | null;
    syncedCalendarsCount: number;
    tokenStatus: IntegrationConnection['token_status'];
    lastErrorCode: string | null;
    updatedAt: string | null;
  };
}

export function buildSafeGoogleStatusDto(
  runtime: RuntimeStatus,
  connection: IntegrationConnection | null,
  calendarMeta?: { lastCalendarSyncedAt?: string | null; syncedCalendarsCount?: number }
): SafeGoogleIntegrationStatusDto {
  const scopes = connection?.granted_scopes || [];
  const caps = deriveCapabilityFlags(scopes);
  return {
    configured: runtime.googleOAuthConfigured,
    partial: runtime.googleOAuthPartial,
    vaultReady: runtime.integrationVaultReady,
    configError: runtime.googleOAuthError,
    connection: {
      status: connection?.status || 'disconnected',
      accountEmail: connection?.account_email || '',
      grantedScopes: scopes,
      gmailPermissionGranted: caps.gmailEnabled,
      calendarListPermissionGranted: caps.calendarListEnabled,
      calendarReadPermissionGranted: caps.calendarEnabled,
      calendarSyncPermissionGranted: caps.calendarSyncEnabled,
      calendarFullEventsPermissionGranted: caps.calendarFullEventsEnabled,
      calendarWritePermissionGranted: caps.calendarWriteEnabled,
      gmailSyncImplemented: false,
      calendarSyncImplemented: true,
      lastCalendarSyncedAt: calendarMeta?.lastCalendarSyncedAt ?? null,
      syncedCalendarsCount: calendarMeta?.syncedCalendarsCount ?? 0,
      tokenStatus: connection?.token_status || 'none',
      lastErrorCode: connection?.last_error_code || null,
      updatedAt: connection?.updated_at || null,
    },
  };
}
