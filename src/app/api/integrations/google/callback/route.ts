import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireApiAuth } from '@/lib/auth/session';
import { getGoogleOAuthConfig, isIntegrationVaultConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  createGoogleOAuthClient,
  deriveCapabilityFlags,
  GOOGLE_OAUTH_STATE_COOKIE,
  resolveGoogleConnectionTransition,
  sanitizeReturnToPath,
  verifyGoogleIdToken,
  verifySignedOAuthState,
} from '@/lib/integrations/google-oauth';
import {
  consumeOAuthNonceOnce,
  hasRefreshTokenSecret,
  saveRefreshTokenSecret,
} from '@/lib/integrations/token-vault';

function getSafeRedirectOrigin(request: Request): string {
  const oauthCfg = getGoogleOAuthConfig();
  if (oauthCfg.redirectUri) {
    try {
      return new URL(oauthCfg.redirectUri).origin;
    } catch {
      // Fallback below
    }
  }
  const forwardedHost = request.headers.get('x-forwarded-host');
  const host = forwardedHost || request.headers.get('host');
  const proto =
    request.headers.get('x-forwarded-proto') ||
    new URL(request.url).protocol.replace(':', '');
  if (host) {
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

function redirectWithClear(request: Request, path: string, query: Record<string, string>) {
  const origin = getSafeRedirectOrigin(request);
  const target = new URL(sanitizeReturnToPath(path), origin);
  for (const [k, v] of Object.entries(query)) {
    target.searchParams.set(k, v);
  }
  const isHttps =
    request.headers.get('x-forwarded-proto') === 'https' ||
    origin.startsWith('https://');
  const res = NextResponse.redirect(target);
  res.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/api/integrations/google/callback',
    maxAge: 0,
  });
  return res;
}

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const providerError = url.searchParams.get('error');
  const code = url.searchParams.get('code');
  const queryState = url.searchParams.get('state');

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;

  const stateCheck = verifySignedOAuthState({
    queryState,
    cookieToken: stateCookie,
    expectedUserId: auth.user.id,
  });

  const safeReturnTo = stateCheck.ok ? stateCheck.payload.returnTo : '/business';

  if (!stateCheck.ok) {
    return redirectWithClear(request, safeReturnTo, {
      google_error: stateCheck.errorCode,
    });
  }

  // Durable cross-instance single-use replay rejection (`consumed_at IS NULL`)
  let nonceLock: Awaited<ReturnType<typeof consumeOAuthNonceOnce>>;
  try {
    nonceLock = await consumeOAuthNonceOnce({
      nonce: stateCheck.payload.nonce,
      userId: auth.user.id,
    });
  } catch {
    const correlationId = crypto.randomUUID();
    console.error('[ARC Google OAuth] Nonce verification failed', {
      code: 'nonce_verification_failed',
      correlationId,
    });
    return redirectWithClear(request, safeReturnTo, {
      google_error: 'nonce_verification_failed',
    });
  }

  if (!nonceLock.ok) {
    return redirectWithClear(request, safeReturnTo, {
      google_error: nonceLock.errorCode,
    });
  }

  if (providerError) {
    return redirectWithClear(request, safeReturnTo, {
      google_error: providerError === 'access_denied' ? 'access_denied' : 'oauth_declined',
    });
  }

  if (!code) {
    return redirectWithClear(request, safeReturnTo, {
      google_error: 'missing_code',
    });
  }

  if (!isIntegrationVaultConfigured()) {
    return redirectWithClear(request, safeReturnTo, {
      google_error: 'vault_unconfigured',
    });
  }

  try {
    const { cfg, client } = createGoogleOAuthClient();
    const { tokens } = await client.getToken({
      code,
      codeVerifier: stateCheck.payload.codeVerifier,
      redirect_uri: cfg.redirectUri,
    });

    if (!tokens.id_token) {
      return redirectWithClear(request, safeReturnTo, {
        google_error: 'missing_id_token',
      });
    }

    const verifiedIdentity = await verifyGoogleIdToken(
      client,
      tokens.id_token,
      cfg.clientId,
      stateCheck.payload.nonce
    );

    const repo = getRepository();
    const existingList = await repo.list('integration_connections', auth.user.id, {
      eq: { provider: 'google' },
    });
    const existingConnection = existingList[0] || null;
    const hasSecret = existingConnection
      ? await hasRefreshTokenSecret({
          userId: auth.user.id,
          connectionId: existingConnection.id,
        }).catch(() => false)
      : false;

    const grantedFromResponse = (tokens.scope || '')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const transition = resolveGoogleConnectionTransition({
      existingConnection,
      hasExistingSecret: hasSecret,
      verifiedIdentity,
      incomingScopes:
        grantedFromResponse.length > 0
          ? grantedFromResponse
          : stateCheck.payload.requestedScopes,
      incomingRefreshToken: tokens.refresh_token,
    });

    if (!transition.ok) {
      if (existingConnection) {
        await repo.update('integration_connections', auth.user.id, existingConnection.id, {
          last_error_code: transition.errorCode,
          last_checked_at: new Date().toISOString(),
        });
      }
      return redirectWithClear(request, safeReturnTo, {
        google_error: transition.errorCode,
      });
    }

    const caps = deriveCapabilityFlags(transition.mergedScopes);
    const nowIso = new Date().toISOString();

    const connection = existingConnection
      ? await repo.update('integration_connections', auth.user.id, existingConnection.id, {
          google_sub: verifiedIdentity.sub,
          account_email: verifiedIdentity.email,
          status: 'connected',
          granted_scopes: transition.mergedScopes,
          gmail_enabled: caps.gmailEnabled,
          calendar_enabled: caps.calendarEnabled,
          token_status: 'valid',
          last_error_code: null,
          last_checked_at: nowIso,
        })
      : await repo.insert('integration_connections', auth.user.id, {
          provider: 'google',
          google_sub: verifiedIdentity.sub,
          account_email: verifiedIdentity.email,
          status: 'connected',
          granted_scopes: transition.mergedScopes,
          gmail_enabled: caps.gmailEnabled,
          calendar_enabled: caps.calendarEnabled,
          token_status: 'valid',
          last_error_code: null,
          last_checked_at: nowIso,
        });

    if (!connection) {
      return redirectWithClear(request, safeReturnTo, {
        google_error: 'connection_save_failed',
      });
    }

    if (transition.secretAction === 'save_new' && transition.refreshToken) {
      await saveRefreshTokenSecret({
        userId: auth.user.id,
        connectionId: connection.id,
        refreshToken: transition.refreshToken,
        tokenExpiresAt:
          typeof tokens.expiry_date === 'number'
            ? new Date(tokens.expiry_date).toISOString()
            : null,
      });
    }

    return redirectWithClear(request, safeReturnTo, {
      google: 'connected',
    });
  } catch (err) {
    const correlationId = crypto.randomUUID();
    const msg = err instanceof Error ? err.message : 'unknown_error';
    console.error('[ARC Google OAuth] Token exchange failed', {
      code: 'oauth_exchange_failed',
      correlationId,
      detail: msg.slice(0, 120),
    });
    return redirectWithClear(request, safeReturnTo, {
      google_error: 'oauth_exchange_failed',
    });
  }
}
