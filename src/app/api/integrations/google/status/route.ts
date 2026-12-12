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

  return NextResponse.json(buildSafeGoogleStatusDto(runtime, connection));
}
