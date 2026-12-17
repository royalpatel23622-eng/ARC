import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { createBuiltInSkillRegistry } from '@/skills/core-skills';

const toggleSkillSchema = z.object({
  skillId: z.string().min(1).max(80),
  enabled: z.boolean(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const registry = createBuiltInSkillRegistry(repo);
  const overrides = await repo.list('arc_skill_registry', auth.user.id);
  const overrideMap = new Map(overrides.map((o) => [o.skill_id, o]));

  const skills = registry.list().map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    version: s.version,
    defaultRiskLevel: s.defaultRiskLevel,
    requiredPermissions: s.requiredPermissions,
    enabled: overrideMap.get(s.id)?.enabled ?? true,
  }));

  return NextResponse.json({ skills });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = toggleSkillSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid skill toggle request.' }, { status: 400 });
  }

  const repo = getRepository();
  const existing = (await repo.list('arc_skill_registry', auth.user.id)).find(
    (s) => s.skill_id === parsed.data.skillId
  );
  if (existing) {
    const updated = await repo.update('arc_skill_registry', auth.user.id, existing.id, {
      enabled: parsed.data.enabled,
    });
    return NextResponse.json({ record: updated });
  }

  await getOrCreateAgentPreferences(repo, auth.user.id);
  const created = await repo.insert('arc_skill_registry', auth.user.id, {
    skill_id: parsed.data.skillId,
    enabled: parsed.data.enabled,
    config: {},
  });
  return NextResponse.json({ record: created });
}
