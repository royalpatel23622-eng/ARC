import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAgentPreferencesSafe, getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import { MODEL_REGISTRY, PROVIDER_REGISTRY } from '@/models/registry';
import { getRecentModelUsage, listProviderHealthStatuses } from '@/models/router';

const updateModelsSchema = z.object({
  default_provider: z.enum(['groq', 'openai', 'anthropic', 'gemini', 'ollama', 'openai_compatible']).optional(),
  privacy_mode: z.enum(['hybrid', 'local_only', 'cloud_preferred']).optional(),
  model_routing: z.record(z.string(), z.string()).optional(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const [prefState, providers] = await Promise.all([
    getAgentPreferencesSafe(repo, auth.user.id),
    listProviderHealthStatuses(),
  ]);
  const prefs = prefState.preferences;

  return NextResponse.json({
    providers,
    registry: MODEL_REGISTRY,
    providerDescriptors: Object.values(PROVIDER_REGISTRY),
    preferences: {
      default_provider: prefs.default_provider,
      privacy_mode: prefs.privacy_mode,
      model_routing: prefs.model_routing,
    },
    recentUsage: getRecentModelUsage(25),
    migrationRequired: prefState.migrationRequired,
    migrationError: prefState.migrationError,
  });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = updateModelsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid model settings.' },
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
      { error: err instanceof Error ? err.message : 'Unable to save model settings.' },
      { status: 500 }
    );
  }
}
