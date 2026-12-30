import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe, getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { FreefallConnectionManager } from '@/integrations/freefall/freefall-client';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';

const updatePrefsSchema = z.object({
  default_provider: z.string().min(1).max(60).optional(),
  model_routing: z.record(z.string(), z.string()).optional(),
  privacy_mode: z.enum(['hybrid', 'local_only', 'cloud_preferred']).optional(),
  emergency_stop: z.boolean().optional(),
  allowed_directories: z.array(z.string().min(1)).max(25).optional(),
  max_actions_per_task: z.number().int().min(1).max(100).optional(),
  task_timeout_seconds: z.number().int().min(10).max(900).optional(),
  wake_enabled: z.boolean().optional(),
  wake_phrases: z.array(z.string().min(1).max(80)).max(12).optional(),
  wake_engine: z.enum(['openwakeword', 'porcupine', 'hotkey', 'disabled']).optional(),
  wake_sensitivity: z.number().min(0.1).max(0.99).optional(),
  wake_hotkey: z.string().min(1).max(60).optional(),
  microphone_device_id: z.string().min(1).max(120).optional(),
  voice_language: z.string().min(2).max(20).optional(),
  standby_timeout_seconds: z.number().int().min(10).max(300).optional(),
  launch_on_startup: z.boolean().optional(),
  orb_preferences: z
    .object({
      position: z.enum(['bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom']),
      monitorIndex: z.number().int().min(0).max(10),
      alwaysOnTop: z.boolean(),
      scale: z.number().min(0.5).max(2),
    })
    .optional(),
  leadsense_base_url: z.string().max(300).optional(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const prefState = await getAgentPreferencesSafe(repo, auth.user.id);
  const prefs = prefState.preferences;

  const [localAgent, freefallHealth, leadsenseHealth] = await Promise.all([
    new LocalAgentBridge({ ownerUserId: auth.user.id }).getStatus(),
    new FreefallConnectionManager().getHealth(),
    new LeadSenseAdapter({ baseUrl: prefs.leadsense_base_url || undefined, cacheScope: auth.user.id }).checkHealth(),
  ]);

  return NextResponse.json({
    preferences: prefs,
    migrationRequired: prefState.migrationRequired,
    migrationError: prefState.migrationError,
    diagnostics: {
      localAgent,
      freefall: freefallHealth,
      leadsense: leadsenseHealth,
    },
  });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = updatePrefsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid agent preferences.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  try {
    const existing = await getOrCreateAgentPreferences(repo, auth.user.id);
    const updated = await repo.update('agent_preferences', auth.user.id, existing.id, parsed.data);
    return NextResponse.json({ preferences: updated || existing });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json(
        { error: MIGRATION_0008_MESSAGE, code: 'MIGRATION_0008_REQUIRED' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save agent preferences.' },
      { status: 500 }
    );
  }
}
