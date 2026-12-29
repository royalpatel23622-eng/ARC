import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import {
  deleteCloudAgentDevice,
  updateCloudAgentDevice,
} from '@/lib/integrations/cloud-agent-store';

const patchDeviceSchema = z.object({
  device_name: z.string().trim().min(1).max(60).optional(),
  heartbeat_consent: z.boolean().optional(),
  cloud_sync_enabled: z.boolean().optional(),
  action: z.enum(['revoke', 'request_sync']).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid device ID.' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchDeviceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid device update payload.' },
      { status: 400 }
    );
  }

  try {
    const updated = await updateCloudAgentDevice(auth.user.id, id, {
      device_name: parsed.data.device_name,
      heartbeat_consent: parsed.data.heartbeat_consent,
      cloud_sync_enabled: parsed.data.cloud_sync_enabled,
      revoke: parsed.data.action === 'revoke',
      request_sync: parsed.data.action === 'request_sync',
    });
    if (!updated) {
      return NextResponse.json({ error: 'Device not found.' }, { status: 404 });
    }
    return NextResponse.json({ device: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update device.';
    const status = /revoked/i.test(msg) ? 409 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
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
    const deleted = await deleteCloudAgentDevice(auth.user.id, id);
    if (!deleted) {
      return NextResponse.json({ error: 'Device not found.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, deletedId: id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete device.' },
      { status: 500 }
    );
  }
}
