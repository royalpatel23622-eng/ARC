import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  buildSafeGoogleStatusDto,
  revokeGoogleRefreshToken,
} from '@/lib/integrations/google-oauth';
import {
  deleteRefreshTokenSecret,
  getRefreshTokenSecret,
} from '@/lib/integrations/token-vault';

export async function POST() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const runtime = getRuntimeStatus();
  const repo = getRepository();
  const rows = await repo.list('integration_connections', auth.user.id, {
    eq: { provider: 'google' },
  });
  const connection = rows[0] || null;

  if (!connection) {
    return NextResponse.json({
      ok: true,
      revokedWithGoogle: false,
      ...buildSafeGoogleStatusDto(runtime, null),
    });
  }

  let revokedWithGoogle = false;
  try {
    const secret = await getRefreshTokenSecret({
      userId: auth.user.id,
      connectionId: connection.id,
    });
    if (secret?.refreshToken) {
      revokedWithGoogle = await revokeGoogleRefreshToken(secret.refreshToken);
    }
  } catch {
    // Still delete local/cloud secret material even if decryption or remote revocation fails
  }

  await deleteRefreshTokenSecret({
    userId: auth.user.id,
    connectionId: connection.id,
  });

  // Clean up cached Google Calendar records belonging to the disconnected connection
  try {
    const [calEvents, cals] = await Promise.all([
      repo.list('google_calendar_events', auth.user.id).catch(() => []),
      repo.list('google_calendars', auth.user.id).catch(() => []),
    ]);
    for (const ev of calEvents) {
      await repo.remove('google_calendar_events', auth.user.id, ev.id).catch(() => false);
    }
    for (const cal of cals) {
      await repo.remove('google_calendars', auth.user.id, cal.id).catch(() => false);
    }
  } catch {
    // Ignore cleanup failures if Phase 3.2 migration is not yet applied
  }

  const updated = await repo.update('integration_connections', auth.user.id, connection.id, {
    google_sub: '',
    account_email: '',
    status: 'revoked',
    granted_scopes: [],
    gmail_enabled: false,
    calendar_enabled: false,
    token_status: 'revoked',
    last_error_code: null,
    last_checked_at: new Date().toISOString(),
  });

  return NextResponse.json({
    ok: true,
    revokedWithGoogle,
    ...buildSafeGoogleStatusDto(runtime, updated || connection),
  });
}
