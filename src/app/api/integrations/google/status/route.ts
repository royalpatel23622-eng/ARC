import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { getRuntimeStatus } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { buildSafeGoogleStatusDto } from '@/lib/integrations/google-oauth';
import { hasRefreshTokenSecret } from '@/lib/integrations/token-vault';

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const runtime = getRuntimeStatus();
  const repo = getRepository();
  const rows = await repo.list('integration_connections', auth.user.id, {
    eq: { provider: 'google' },
  });
  let connection = rows[0] || null;

  // Verify encrypted vault presence cleanly without ever exposing tokens/ciphertexts
  if (connection && connection.status === 'connected' && runtime.integrationVaultReady) {
    const hasSecret = await hasRefreshTokenSecret({
      userId: auth.user.id,
      connectionId: connection.id,
    }).catch(() => false);
    if (!hasSecret) {
      connection =
        (await repo.update('integration_connections', auth.user.id, connection.id, {
          status: 'expired',
          token_status: 'expired',
          last_error_code: 'missing_vault_secret',
          last_checked_at: new Date().toISOString(),
        })) || connection;
    }
  }

  let lastCalendarSyncedAt: string | null = null;
  let syncedCalendarsCount = 0;
  if (connection && connection.status === 'connected') {
    const calendars = await repo.list('google_calendars', auth.user.id).catch(() => []);
    syncedCalendarsCount = calendars.length;
    for (const cal of calendars) {
      if (cal.last_synced_at && (!lastCalendarSyncedAt || cal.last_synced_at > lastCalendarSyncedAt)) {
        lastCalendarSyncedAt = cal.last_synced_at;
      }
    }
  }

  return NextResponse.json(
    buildSafeGoogleStatusDto(runtime, connection, {
      lastCalendarSyncedAt,
      syncedCalendarsCount,
    })
  );
}
