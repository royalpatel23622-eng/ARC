import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getAgentRuntimeMode } from '@/lib/config';
import {
  listCloudAgentDevices,
  registerCloudAgentDevice,
} from '@/lib/integrations/cloud-agent-store';

const registerDeviceSchema = z.object({
  device_name: z.string().trim().min(1).max(60).default('Windows PC'),
  platform: z.enum(['windows', 'macos', 'linux']).optional().default('windows'),
  agent_version: z.string().trim().min(1).max(24).optional().default('1.0.0'),
  heartbeat_consent: z.boolean().optional().default(false),
  cloud_sync_enabled: z.boolean().optional().default(false),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const devices = await listCloudAgentDevices(auth.user.id);
    return NextResponse.json({
      mode: getAgentRuntimeMode(),
      devices,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to list paired devices.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = registerDeviceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid device registration payload.' },
      { status: 400 }
    );
  }

  try {
    const result = await registerCloudAgentDevice({
      userId: auth.user.id,
      deviceName: parsed.data.device_name,
      platform: parsed.data.platform,
      agentVersion: parsed.data.agent_version,
      heartbeatConsent: parsed.data.heartbeat_consent,
      cloudSyncEnabled: parsed.data.cloud_sync_enabled,
    });
    return NextResponse.json(
      {
        device: result.device,
        // Returned ONCE upon registration — only the SHA-256 hash is stored server-side.
        deviceToken: result.deviceToken,
        notice:
          'Copy this device token into your Windows Local Agent .env.local as ARC_CLOUD_DEVICE_TOKEN. It will not be shown again.',
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to register device.' },
      { status: 500 }
    );
  }
}
