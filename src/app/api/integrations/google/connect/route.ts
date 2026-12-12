import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getGoogleOAuthConfig, isIntegrationVaultConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  generateGoogleAuthRedirect,
  GOOGLE_OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_MS,
  type OAuthActionMode,
  type OAuthScopeBundle,
} from '@/lib/integrations/google-oauth';
import {
  hasRefreshTokenSecret,
  issueOAuthNonce,
} from '@/lib/integrations/token-vault';

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const rawBundle = searchParams.get('scope') || 'identity';
  const rawMode = searchParams.get('mode') || 'connect';
  const returnTo = searchParams.get('returnTo') || '/business';
  const format = searchParams.get('format') || 'redirect';

  const bundle: OAuthScopeBundle =
    rawBundle === 'gmail' || rawBundle === 'calendar_read' || rawBundle === 'calendar'
      ? rawBundle
      : 'identity';
  const mode: OAuthActionMode =
    rawMode === 'incremental' || rawMode === 'reconnect' ? rawMode : 'connect';

  const cfg = getGoogleOAuthConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      { error: cfg.error || 'Google OAuth credentials are not configured on the server.' },
      { status: 503 }
    );
  }
  if (!isIntegrationVaultConfigured()) {
    return NextResponse.json(
      {
        error:
          'Integration token vault is not configured (ARC_INTEGRATION_ENCRYPTION_KEY and, in Supabase mode, SUPABASE_SERVICE_ROLE_KEY are required).',
      },
      { status: 503 }
    );
  }

  const repo = getRepository();
  const list = await repo.list('integration_connections', auth.user.id, {
    eq: { provider: 'google' },
  });
  const existingConnection = list[0] || null;
  const hasSecret = existingConnection
    ? await hasRefreshTokenSecret({
        userId: auth.user.id,
        connectionId: existingConnection.id,
      }).catch(() => false)
    : false;

  const { authUrl, cookieToken, nonce, expiresAtMs } = await generateGoogleAuthRedirect({
    userId: auth.user.id,
    existingConnection,
    hasExistingSecret: hasSecret,
    bundle,
    mode,
    returnTo,
  });

  // Persist nonce unconsumed (`consumed_at = null`) + bounded cleanup before issuing auth redirect
  await issueOAuthNonce({
    nonce,
    userId: auth.user.id,
    expiresAtMs,
    cleanupLimit: 100,
  });

  const res =
    format === 'json'
      ? NextResponse.json({ authUrl })
      : NextResponse.redirect(authUrl);

  const isHttps =
    request.headers.get('x-forwarded-proto') === 'https' ||
    new URL(request.url).protocol === 'https:' ||
    cfg.redirectUri.startsWith('https://');

  res.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, cookieToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/api/integrations/google/callback',
    maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
  });

  return res;
}
