import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import {
  extractEventsFromGitHubSnapshot,
  extractEventsFromInfraSnapshot,
  deriveLiveSignalsFromIntegrations,
} from '@/lib/domain/project-events';
import { syncGitHubRepository } from '@/lib/integrations/github-connector';
import {
  syncRenderService,
  syncSupabaseProjectHealth,
  syncVercelProject,
} from '@/lib/integrations/infra-connector';
import { fetchExtendedLeadSenseSnapshot } from '@/lib/integrations/leadsense-extended';
import {
  ProjectIntegrationStore,
  type MaskedProjectIntegration,
  type ProjectIntegrationConfig,
} from '@/lib/integrations/project-integration-store';
import {
  isValidGitHubRepoSlug,
  validateIntegrationUrl,
} from '@/lib/integrations/ssrf-guard';

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('connect'),
    provider: z.enum(['github_repo', 'vercel', 'render', 'supabase', 'leadsense']),
    label: z.string().min(1).max(100),
    target: z.string().min(1).max(300),
    token: z.string().max(400).optional(),
    webhookSecret: z.string().max(300).optional(),
    refreshIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  }),
  z.object({
    action: z.literal('sync'),
    configId: z.string().min(1).optional(),
    force: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('disconnect'),
    configId: z.string().min(1),
  }),
  z.object({
    action: z.literal('create_suggested_task'),
    eventId: z.string().min(1),
    title: z.string().min(1).max(240).optional(),
  }),
  z.object({
    action: z.literal('dismiss_event'),
    eventId: z.string().min(1),
  }),
]);

async function runSyncForConfig(
  store: ProjectIntegrationStore,
  cfg: ProjectIntegrationConfig,
  force = false
): Promise<{
  masked: MaskedProjectIntegration | null;
  newEventsCount: number;
}> {
  const token = store.decryptToken(cfg);
  const nowIso = new Date().toISOString();

  if (cfg.provider === 'github_repo') {
    try {
      const snap = await syncGitHubRepository({
        repo: cfg.target,
        token,
        previousEtag: force ? null : cfg.etag,
      });

      if (snap.notModified && cfg.cachedSnapshot) {
        const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
          lastSyncedAt: nowIso,
          lastStatus: 'connected',
          lastError: null,
          rateLimitRemaining: snap.rateLimitRemaining,
          rateLimitResetAt: snap.rateLimitResetAt,
        });
        return { masked, newEventsCount: 0 };
      }

      const candidates = extractEventsFromGitHubSnapshot(snap);
      const added = await store.addEventsDeduped(cfg.userId, cfg.projectId, candidates);
      const status =
        snap.endpointErrors.length > 0
          ? snap.commits.length === 0 && snap.issues.length === 0
            ? 'unavailable'
            : 'degraded'
          : 'connected';

      const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
        etag: snap.etag,
        lastSyncedAt: nowIso,
        lastStatus: status,
        lastError: snap.endpointErrors.length > 0 ? snap.endpointErrors.join('; ') : null,
        rateLimitRemaining: snap.rateLimitRemaining,
        rateLimitResetAt: snap.rateLimitResetAt,
        cachedSnapshot: snap as unknown as Record<string, unknown>,
      });
      return { masked, newEventsCount: added.length };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub sync failed.';
      const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
        lastStatus: 'unavailable',
        lastError: msg,
      });
      return { masked, newEventsCount: 0 };
    }
  }

  if (cfg.provider === 'vercel') {
    const snap = await syncVercelProject({ projectId: cfg.target, token });
    const added = await store.addEventsDeduped(
      cfg.userId,
      cfg.projectId,
      extractEventsFromInfraSnapshot(snap)
    );
    const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
      lastSyncedAt: nowIso,
      lastStatus: snap.status,
      lastError: snap.status === 'connected' ? null : snap.statusNote,
      cachedSnapshot: snap as unknown as Record<string, unknown>,
    });
    return { masked, newEventsCount: added.length };
  }

  if (cfg.provider === 'render') {
    const snap = await syncRenderService({ serviceId: cfg.target, token });
    const added = await store.addEventsDeduped(
      cfg.userId,
      cfg.projectId,
      extractEventsFromInfraSnapshot(snap)
    );
    const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
      lastSyncedAt: nowIso,
      lastStatus: snap.status,
      lastError: snap.status === 'connected' ? null : snap.statusNote,
      cachedSnapshot: snap as unknown as Record<string, unknown>,
    });
    return { masked, newEventsCount: added.length };
  }

  if (cfg.provider === 'supabase') {
    const snap = await syncSupabaseProjectHealth({ projectUrl: cfg.target, token });
    const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
      lastSyncedAt: nowIso,
      lastStatus: snap.status,
      lastError: snap.status === 'connected' ? null : snap.statusNote,
      cachedSnapshot: snap as unknown as Record<string, unknown>,
    });
    return { masked, newEventsCount: 0 };
  }

  // LeadSense
  const snap = await fetchExtendedLeadSenseSnapshot({
    baseUrl: cfg.target,
    apiToken: token || undefined,
    cacheScope: `${cfg.userId}:${cfg.id}`,
  });
  const masked = await store.updateSyncState(cfg.userId, cfg.projectId, cfg.id, {
    lastSyncedAt: nowIso,
    lastStatus: snap.state,
    lastError: snap.state === 'connected' ? null : snap.health.statusNote,
    cachedSnapshot: snap as unknown as Record<string, unknown>,
  });
  return { masked, newEventsCount: 0 };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const project = await repo.getById('projects', auth.user.id, id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const store = new ProjectIntegrationStore();
  const [integrations, events] = await Promise.all([
    store.listMasked(auth.user.id, id),
    store.listEvents(auth.user.id, id),
  ]);
  const liveSignals = deriveLiveSignalsFromIntegrations(integrations);

  return NextResponse.json({
    integrations,
    events,
    liveSignals,
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  const repo = getRepository();
  const project = await repo.getById('projects', auth.user.id, id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid integration payload.' },
      { status: 400 }
    );
  }

  const store = new ProjectIntegrationStore();
  const data = parsed.data;

  if (data.action === 'connect') {
    if (data.provider === 'github_repo' && !isValidGitHubRepoSlug(data.target)) {
      return NextResponse.json(
        { error: 'GitHub repository must be formatted as "owner/repo".' },
        { status: 400 }
      );
    }
    if (data.provider === 'supabase' || data.provider === 'leadsense') {
      const check = validateIntegrationUrl(data.target, {
        allowLoopback: data.provider === 'leadsense' || data.provider === 'supabase',
        requireHttps: data.provider === 'supabase',
      });
      if (!check.ok) {
        return NextResponse.json({ error: check.reason || 'Invalid URL.' }, { status: 400 });
      }
    }

    try {
      const saved = await store.upsert({
        userId: auth.user.id,
        projectId: id,
        provider: data.provider,
        label: data.label,
        target: data.target,
        token: data.token,
        webhookSecret: data.webhookSecret,
        refreshIntervalMinutes: data.refreshIntervalMinutes,
      });
      const raw = await store.getRaw(auth.user.id, id, saved.id);
      const syncResult = raw ? await runSyncForConfig(store, raw, true) : { masked: saved, newEventsCount: 0 };
      return NextResponse.json(
        {
          integration: syncResult.masked || saved,
          newEventsCount: syncResult.newEventsCount,
        },
        { status: 201 }
      );
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Failed to store integration.' },
        { status: 500 }
      );
    }
  }

  if (data.action === 'sync') {
    const configs = data.configId
      ? [await store.getRaw(auth.user.id, id, data.configId)].filter(
          (c): c is ProjectIntegrationConfig => Boolean(c)
        )
      : await store.listRawByProject(auth.user.id, id);

    let totalNewEvents = 0;
    const synced: MaskedProjectIntegration[] = [];
    for (const cfg of configs) {
      const r = await runSyncForConfig(store, cfg, Boolean(data.force));
      if (r.masked) synced.push(r.masked);
      totalNewEvents += r.newEventsCount;
    }

    const events = await store.listEvents(auth.user.id, id);
    return NextResponse.json({
      integrations: await store.listMasked(auth.user.id, id),
      syncedCount: synced.length,
      newEventsCount: totalNewEvents,
      events,
      liveSignals: deriveLiveSignalsFromIntegrations(await store.listMasked(auth.user.id, id)),
    });
  }

  if (data.action === 'disconnect') {
    const ok = await store.remove(auth.user.id, id, data.configId);
    if (!ok) {
      return NextResponse.json({ error: 'Integration not found.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  }

  if (data.action === 'dismiss_event') {
    const updated = await store.markEventLinkedOrDismissed(auth.user.id, id, data.eventId, {
      dismissed: true,
    });
    if (!updated) return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
    return NextResponse.json({ event: updated });
  }

  // create_suggested_task — duplicate-safe conversion from failed build / GitHub issue
  const events = await store.listEvents(auth.user.id, id);
  const event = events.find((e) => e.id === data.eventId);
  if (!event) {
    return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
  }
  if (event.linkedTaskId) {
    return NextResponse.json({
      duplicate: true,
      taskId: event.linkedTaskId,
      message: 'A linked ARC task already exists for this event.',
    });
  }

  const taskTitle = (data.title || event.suggestedTaskTitle || event.title).trim().slice(0, 240);
  const existingTasks = await repo.list('tasks', auth.user.id);
  const dupTask = existingTasks.find(
    (t) =>
      t.project_id === id &&
      t.status !== 'done' &&
      t.title.trim().toLowerCase() === taskTitle.toLowerCase()
  );
  if (dupTask) {
    await store.markEventLinkedOrDismissed(auth.user.id, id, event.id, { linkedTaskId: dupTask.id });
    return NextResponse.json({ duplicate: true, taskId: dupTask.id });
  }

  const created = await repo.insert('tasks', auth.user.id, {
    title: taskTitle,
    description: `${event.detail}${event.sourceUrl ? `\nSource: ${event.sourceUrl}` : ''}`,
    status: 'todo',
    priority: event.kind === 'failed_build' || event.kind === 'failed_deployment' ? 'urgent' : 'high',
    due_date: null,
    start_date: null,
    is_top_three: false,
    project_id: id,
    goal_id: null,
    subject_id: null,
    chapter_id: null,
    topic_id: null,
    recurrence: 'none',
    reminder_at: null,
    estimated_minutes: 45,
    actual_minutes: null,
    completed_at: null,
  });

  await store.markEventLinkedOrDismissed(auth.user.id, id, event.id, { linkedTaskId: created.id });
  return NextResponse.json({ task: created, duplicate: false }, { status: 201 });
}
