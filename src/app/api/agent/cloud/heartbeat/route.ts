import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authenticateCloudDeviceToken,
  recordDeviceHeartbeat,
} from '@/lib/integrations/cloud-agent-store';

const heartbeatSchema = z.object({
  capture_state: z
    .enum([
      'unknown',
      'disabled',
      'paused',
      'emergency_stop',
      'locked',
      'idle',
      'capturing',
      'no_window',
      'probe_error',
      'waiting',
    ])
    .optional()
    .default('unknown'),
  agent_version: z.string().trim().min(1).max(24).optional(),
  pending_sync_count: z.number().int().min(0).max(10_000).optional().default(0),
  emergency_stop_active: z.boolean().optional().default(false),
  freefall_available: z.boolean().optional(),
  wake_engine: z.enum(['openwakeword', 'porcupine', 'hotkey', 'disabled']).optional(),
  local_only: z.boolean().optional(),
});

/**
 * Outbound HTTPS device heartbeat endpoint authenticated exclusively via revocable
 * device-scoped Bearer token (arcdev_...). Keeps heartbeat separate from activity uploads
 * and never accepts unrestricted remote command execution.
 */
export async function POST(request: Request) {
  const auth = await authenticateCloudDeviceToken(request.headers.get('authorization'));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  if (auth.device.heartbeat_consent === false) {
    return NextResponse.json(
      { ok: false, error: 'Device heartbeat consent is disabled for this device.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = heartbeatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Invalid heartbeat payload.' },
      { status: 400 }
    );
  }

  try {
    const result = await recordDeviceHeartbeat({
      device: auth.device,
      userId: auth.userId,
      captureState: parsed.data.capture_state,
      agentVersion: parsed.data.agent_version,
      pendingSyncCount: parsed.data.pending_sync_count,
      emergencyStopActive: parsed.data.emergency_stop_active,
      freefallAvailable: parsed.data.freefall_available,
      wakeEngine: parsed.data.wake_engine,
      localOnly: parsed.data.local_only,
    });
    return NextResponse.json({ ok: true, revoked: false, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Heartbeat processing failed.' },
      { status: 500 }
    );
  }
}
