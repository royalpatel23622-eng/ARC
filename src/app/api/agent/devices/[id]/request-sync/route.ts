import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/session';
import { updateCloudAgentDevice } from '@/lib/integrations/cloud-agent-store';

/**
 * Cloud-aware sync trigger: marks sync_requested_at on the user's paired device so the
 * Windows Local Agent uploads approved aggregates on its next outbound HTTPS cycle.
 * Never attempts a loopback 127.0.0.1 connection from Vercel.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid device ID.' }, { status: 400 });
  }

  try {
    const updated = await updateCloudAgentDevice(auth.user.id, id, { request_sync: true });
    if (!updated) {
      return NextResponse.json({ error: 'Device not found.' }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      status: 'sync_pending',
      device: updated,
      message: updated.cloud_sync_enabled
        ? `Cloud sync requested for ${updated.device_name}. It will upload approved aggregates on its next heartbeat.`
        : `Sync queued for ${updated.device_name}, but cloud activity upload is currently disabled for this device.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to request cloud sync.';
    return NextResponse.json({ error: msg }, { status: /revoked/i.test(msg) ? 409 : 500 });
  }
}
