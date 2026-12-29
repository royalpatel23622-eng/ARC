import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { isCloudDeployment } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { createDefaultTrackingSettings } from '@/lib/domain/productivity-intelligence';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';

const projectRuleSchema = z.object({
  id: z.string().min(1).max(80),
  project_id: z.string().min(1).max(80),
  label: z.string().max(80).optional(),
  app_names: z.array(z.string().max(80)).max(20),
  path_keywords: z.array(z.string().max(120)).max(20),
  window_keywords: z.array(z.string().max(120)).max(20),
  category: z
    .enum(['coding', 'study', 'meeting', 'content', 'focus', 'browsing', 'communication', 'break', 'idle', 'other'])
    .optional(),
  enabled: z.boolean(),
});

const settingsPatchSchema = z.object({
  tracking_enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  local_only: z.boolean().optional(),
  sync_aggregates_only: z.boolean().optional(),
  idle_threshold_seconds: z.number().int().min(60).max(3600).optional(),
  poll_interval_seconds: z.number().int().min(5).max(300).optional(),
  retention_days: z.number().int().min(1).max(365).optional(),
  excluded_apps: z.array(z.string().max(80)).max(100).optional(),
  allowed_project_dirs: z.array(z.string().max(260)).max(50).optional(),
  category_permissions: z
    .object({
      coding: z.boolean(),
      study: z.boolean(),
      meeting: z.boolean(),
      content: z.boolean(),
      browsing: z.boolean(),
      communication: z.boolean(),
      other: z.boolean(),
    })
    .optional(),
  project_rules: z.array(projectRuleSchema).max(50).optional(),
  focus_mode_shortcut: z.string().trim().min(3).max(40).optional(),
});

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const repo = getRepository();
  const rows = await repo.list('activity_tracking_settings', auth.user.id).catch(() => []);
  const settings = rows[0] || {
    id: 'default',
    ...createDefaultTrackingSettings(auth.user.id),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (url.searchParams.get('export') === '1') {
    const events = await repo.list('activity_events', auth.user.id, {
      orderBy: 'started_at',
      ascending: false,
    });
    return new NextResponse(
      JSON.stringify({ exportedAt: new Date().toISOString(), settings, events }, null, 2),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="arc-activity-history.json"',
        },
      }
    );
  }

  return NextResponse.json({ settings });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = settingsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid tracking settings payload.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existingRows = await repo.list('activity_tracking_settings', auth.user.id);
  const patch = parsed.data;

  const saved = existingRows[0]
    ? await repo.update('activity_tracking_settings', auth.user.id, existingRows[0].id, patch)
    : await repo.insert('activity_tracking_settings', auth.user.id, {
        ...createDefaultTrackingSettings(auth.user.id),
        ...patch,
      });

  if (!saved) {
    return NextResponse.json({ error: 'Unable to save tracking settings.' }, { status: 500 });
  }

  // Push privacy configuration + local project attribution rules to paired Windows Local Agent (local mode only)
  if (isCloudDeployment()) {
    return NextResponse.json({
      settings: saved,
      agentSync: {
        ok: false,
        skippedCloud: true,
        message:
          'Settings saved in cloud. Your paired Windows Local Agent will respect updated privacy/sync permissions on its next heartbeat.',
      },
    });
  }
  const projects = await repo.list('projects', auth.user.id).catch(() => []);
  const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
  const agentSync = await bridge
    .configureActivity({
      trackingEnabled: saved.tracking_enabled,
      paused: saved.paused,
      localOnly: saved.local_only,
      idleThresholdSeconds: saved.idle_threshold_seconds,
      pollIntervalSeconds: saved.poll_interval_seconds,
      retentionDays: saved.retention_days,
      excludedApps: saved.excluded_apps,
      allowedProjectDirs: saved.allowed_project_dirs,
      categoryPermissions: saved.category_permissions,
      projectRules: saved.project_rules,
      knownProjects: projects.map((p) => ({ id: p.id, name: p.name })),
    })
    .catch(() => ({ ok: false as const, error: 'Local agent unreachable.' }));

  return NextResponse.json({ settings: saved, agentSync });
}

export async function DELETE() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const events = await repo.list('activity_events', auth.user.id);
  if (events.length > 0) {
    await Promise.all(events.map((e) => repo.remove('activity_events', auth.user.id, e.id)));
  }

  if (!isCloudDeployment()) {
    const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
    await bridge.clearLocalActivity().catch(() => null);
  }

  return NextResponse.json({ ok: true, deletedCount: events.length });
}
