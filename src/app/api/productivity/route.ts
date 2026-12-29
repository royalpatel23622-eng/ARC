import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getAgentRuntimeMode, isCloudDeployment } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  listCloudAgentDevices,
  updateCloudAgentDevice,
} from '@/lib/integrations/cloud-agent-store';
import { addDaysToDateOnly, getTodayDateStr } from '@/lib/domain/calculations';
import {
  buildProjectProductivitySnapshot,
  buildProductivityCommandSnapshot,
  classifyAppCategory,
  createDefaultTrackingSettings,
  matchActivityToProject,
  normalizeAppName,
  sanitizeActivityLabel,
  shouldCaptureActivity,
  stripForbiddenActivityFields,
} from '@/lib/domain/productivity-intelligence';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';

const userSyncChains = new Map<string, Promise<unknown>>();

/**
 * Serializes concurrent sync_from_agent calls per user within the server process
 * so multiple tabs/clicks never double-insert overlapping activity records.
 */
async function runWithUserSyncLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const previous = userSyncChains.get(userId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => gate);
  userSyncChains.set(userId, tail);
  await previous.catch(() => undefined);
  try {
    return await work();
  } finally {
    release();
    if (userSyncChains.get(userId) === tail) {
      userSyncChains.delete(userId);
    }
  }
}

const activityPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('log_manual'),
    app_name: z.string().trim().min(1).max(80).default('Manual Entry'),
    label: z.string().trim().max(160).default(''),
    project_id: z.string().nullable().optional().default(null),
    category: z
      .enum(['coding', 'study', 'meeting', 'content', 'focus', 'browsing', 'communication', 'break', 'idle', 'other'])
      .optional(),
    started_at: z.string().min(1),
    ended_at: z.string().min(1),
  }),
  z.object({
    action: z.literal('correct_project'),
    event_id: z.string().trim().min(1),
    project_id: z.string().nullable(),
  }),
  z.object({
    action: z.literal('ingest_batch'),
    active_focus_project_id: z.string().nullable().optional().default(null),
    events: z
      .array(
        z.object({
          app_name: z.string().min(1).max(80),
          window_label: z.string().max(160).optional().default(''),
          repo_path_hint: z.string().max(240).nullable().optional().default(null),
          started_at: z.string().min(1),
          ended_at: z.string().min(1),
          duration_seconds: z.number().int().min(0).max(86_400),
          is_idle: z.boolean().optional().default(false),
          metadata: z.record(z.string(), z.unknown()).optional(),
        })
      )
      .max(100),
  }),
  z.object({
    action: z.literal('delete_event'),
    event_id: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('sync_from_agent'),
    aggregates_only: z.boolean().optional(),
  }),
]);

export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(request.url);
  const repo = getRepository();
  const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
  const todayStr = getTodayDateStr(profile.timezone);

  const rangeParam = url.searchParams.get('range') || '7d';
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');
  const projectFilter = url.searchParams.get('projectId') || '';
  const appFilter = (url.searchParams.get('app') || '').toLowerCase().trim();
  const typeFilter = url.searchParams.get('type') || '';
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 60));
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);

  let fromDate = fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : '';
  let toDate = toParam && /^\d{4}-\d{2}-\d{2}$/.test(toParam) ? toParam : todayStr;
  if (!fromDate) {
    const daysBack = rangeParam === '90d' ? 89 : rangeParam === '30d' ? 29 : rangeParam === '1d' ? 0 : 6;
    fromDate = addDaysToDateOnly(toDate, -daysBack);
  }
  if (fromDate > toDate) {
    const tmp = fromDate;
    fromDate = toDate;
    toDate = tmp;
  }

  const [activityEvents, studySessions, tasks, projects, goals, milestones, calendarEvents, settingsRows] =
    await Promise.all([
      repo.list('activity_events', auth.user.id, { orderBy: 'started_at', ascending: false }).catch(() => []),
      repo.list('study_sessions', auth.user.id, { orderBy: 'started_at', ascending: false }),
      repo.list('tasks', auth.user.id),
      repo.list('projects', auth.user.id),
      repo.list('goals', auth.user.id),
      repo.list('milestones', auth.user.id),
      repo.list('google_calendar_events', auth.user.id).catch(() => []),
      repo.list('activity_tracking_settings', auth.user.id).catch(() => []),
    ]);

  const settings = settingsRows[0] || {
    id: 'default',
    ...createDefaultTrackingSettings(auth.user.id),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (url.searchParams.get('scope') === 'project' && projectFilter) {
    const proj = projects.find((p) => p.id === projectFilter);
    if (!proj) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    const projectSnapshot = buildProjectProductivitySnapshot({
      project: proj,
      activityEvents,
      studySessions,
      tasks,
      timeZone: profile.timezone,
      todayStr,
    });
    return NextResponse.json({ projectProductivity: projectSnapshot });
  }

  const snapshot = buildProductivityCommandSnapshot({
    activityEvents,
    studySessions,
    tasks,
    projects,
    goals,
    milestones,
    calendarEvents,
    dailyStudyGoalMinutes: profile.daily_study_goal_minutes || 180,
    timeZone: profile.timezone,
    todayStr,
    fromDate,
    toDate,
  });

  // Apply timeline filters & pagination
  const filteredTimeline = snapshot.timeline.filter((e) => {
    if (projectFilter && e.projectId !== projectFilter) return false;
    if (appFilter && !e.appName.toLowerCase().includes(appFilter)) return false;
    if (typeFilter && e.category !== typeFilter && e.source !== typeFilter) return false;
    return true;
  });

  const agentMode = getAgentRuntimeMode();
  const cloudDevices = await listCloudAgentDevices(auth.user.id).catch(() => []);
  const activeCloudDevice =
    cloudDevices.find((d) => d.freshness_state !== 'revoked' && d.is_live) ||
    cloudDevices.find((d) => d.freshness_state !== 'revoked') ||
    null;

  const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
  let localAgentStatus = isCloudDeployment()
    ? {
        ok: false as const,
        connectionState: 'cloud_mode' as const,
        error: activeCloudDevice
          ? `Cloud mode active — monitoring paired device "${activeCloudDevice.device_name}" via outbound HTTPS.`
          : 'Cloud mode active — pair a Windows device below to receive live heartbeats and sync approved activity aggregates.',
      }
    : await bridge
        .getActivityStatus()
        .catch(() => ({ ok: false as const, error: 'Local agent unreachable.' }));

  const agentProjectRuleCount =
    localAgentStatus.ok && 'status' in localAgentStatus && localAgentStatus.status
      ? (localAgentStatus.status as { projectRuleCount?: unknown }).projectRuleCount
      : undefined;
  // Auto-hydrate project rules onto a freshly restarted local agent (never alters tracking/privacy toggles)
  if (
    !isCloudDeployment() &&
    localAgentStatus.ok &&
    settings.project_rules.length > 0 &&
    typeof agentProjectRuleCount === 'number' &&
    agentProjectRuleCount === 0
  ) {
    const syncRules = await bridge
      .configureActivity({
        projectRules: settings.project_rules,
        knownProjects: projects.map((p) => ({ id: p.id, name: p.name })),
      })
      .catch(() => null);
    if (syncRules?.ok && syncRules.status) {
      localAgentStatus = { ok: true, status: syncRules.status };
    }
  }

  const localActivityPreview =
    !isCloudDeployment() && localAgentStatus.ok
      ? await bridge.getLocalActivityPreview(25).catch(() => ({ ok: false as const }))
      : { ok: false as const };

  return NextResponse.json({
    ...snapshot,
    timeline: filteredTimeline.slice(offset, offset + limit),
    timelineMeta: {
      total: filteredTimeline.length,
      limit,
      offset,
      hasMore: offset + limit < filteredTimeline.length,
    },
    projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status })),
    settings,
    agentMode,
    cloudDevices,
    activeCloudDevice,
    localAgent: localAgentStatus,
    localActivityPreview: localActivityPreview.ok ? localActivityPreview : null,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = activityPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid productivity request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const data = parsed.data;

  if (data.action === 'delete_event') {
    const cleanId = data.event_id.replace(/^act-/, '');
    const deleted = await repo.remove('activity_events', auth.user.id, cleanId);
    if (!deleted) {
      return NextResponse.json({ error: 'Activity event not found.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, deletedId: cleanId });
  }

  if (data.action === 'correct_project') {
    const cleanId = data.event_id.replace(/^act-/, '');
    const projects = await repo.list('projects', auth.user.id);
    if (data.project_id && !projects.some((p) => p.id === data.project_id)) {
      return NextResponse.json({ error: 'Target project not found.' }, { status: 404 });
    }
    const updated = await repo.update('activity_events', auth.user.id, cleanId, {
      project_id: data.project_id,
      confidence: data.project_id ? 'high' : 'none',
      match_reason: data.project_id
        ? `Manually assigned to ${projects.find((p) => p.id === data.project_id)?.name || 'project'}`
        : 'Manually unassigned',
      manual_override: true,
    });
    if (!updated) {
      return NextResponse.json({ error: 'Activity event not found.' }, { status: 404 });
    }
    return NextResponse.json({ event: updated });
  }

  if (data.action === 'log_manual') {
    const startMs = Date.parse(data.started_at);
    const endMs = Date.parse(data.ended_at);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return NextResponse.json({ error: 'End time must be after start time.' }, { status: 400 });
    }
    const projects = await repo.list('projects', auth.user.id);
    if (data.project_id && !projects.some((p) => p.id === data.project_id)) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    const category = data.category || classifyAppCategory(data.app_name, data.label);
    const created = await repo.insert('activity_events', auth.user.id, {
      project_id: data.project_id,
      app_name: sanitizeActivityLabel(data.app_name, 60),
      sanitized_label: sanitizeActivityLabel(data.label || data.app_name, 80),
      repo_path_hint: null,
      category,
      source: 'manual',
      started_at: new Date(startMs).toISOString(),
      ended_at: new Date(endMs).toISOString(),
      duration_seconds: Math.round((endMs - startMs) / 1000),
      confidence: data.project_id ? 'high' : 'none',
      match_reason: 'Manually logged session',
      manual_override: Boolean(data.project_id),
      is_idle: category === 'idle' || category === 'break',
      is_calendar_scheduled: false,
      metadata: {},
    });
    return NextResponse.json({ event: created }, { status: 201 });
  }

  // sync_from_agent: pulls authorized sanitized records from paired Windows Local Agent /activity/sync
  if (data.action === 'sync_from_agent') {
    return runWithUserSyncLock(auth.user.id, async () => {
    const [settingsRows, projects, existingEvents] = await Promise.all([
      repo.list('activity_tracking_settings', auth.user.id),
      repo.list('projects', auth.user.id),
      repo.list('activity_events', auth.user.id),
    ]);
    const settings = settingsRows[0] || createDefaultTrackingSettings(auth.user.id);
    if (!settings.tracking_enabled || settings.paused) {
      return NextResponse.json(
        { ok: false, reason: 'Tracking is disabled or paused.' },
        { status: 403 }
      );
    }
    if (settings.local_only) {
      return NextResponse.json(
        {
          ok: true,
          localOnly: true,
          acceptedCount: 0,
          message: 'Local-only mode is active — raw desktop activity was not uploaded to ARC server.',
        },
        { status: 200 }
      );
    }

    // Cloud-aware sync path: never attempt a 127.0.0.1 loopback call from Vercel/cloud deployments
    if (isCloudDeployment()) {
      const devices = await listCloudAgentDevices(auth.user.id).catch(() => []);
      const target =
        devices.find((d) => d.freshness_state !== 'revoked' && d.is_live) ||
        devices.find((d) => d.freshness_state !== 'revoked') ||
        null;
      if (!target) {
        return NextResponse.json(
          {
            ok: false,
            mode: 'cloud',
            error: 'No paired Windows device found. Register your PC in Paired Windows Devices first.',
          },
          { status: 404 }
        );
      }
      const requested = await updateCloudAgentDevice(auth.user.id, target.id, { request_sync: true });
      return NextResponse.json({
        ok: true,
        mode: 'cloud',
        status: 'sync_pending',
        deviceId: target.id,
        deviceName: target.device_name,
        device: requested,
        message: target.cloud_sync_enabled
          ? `Cloud sync requested for ${target.device_name}. It will upload approved aggregates on its next outbound heartbeat.`
          : `Sync requested for ${target.device_name}, but Cloud Upload is currently disabled for this device.`,
      });
    }

    // Request option can NEVER weaken persisted sync_aggregates_only privacy preference
    const aggregatesOnly = settings.sync_aggregates_only || Boolean(data.aggregates_only);
    const bridge = new LocalAgentBridge({ ownerUserId: auth.user.id });
    const syncRes = await bridge.syncActivity({
      sinceIso: settings.last_synced_at || undefined,
      aggregatesOnly,
    });
    if (!syncRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          connectionState: syncRes.connectionState,
          latencyMs: syncRes.latencyMs,
          error: syncRes.error || 'Local agent sync failed.',
        },
        { status: 502 }
      );
    }
    if (syncRes.localOnly) {
      return NextResponse.json({
        ok: true,
        localOnly: true,
        acceptedCount: 0,
        message: 'Local agent has local-only mode enabled.',
      });
    }

    const retentionCutoffMs = Date.now() - Math.max(1, settings.retention_days) * 86_400_000;
    const existingKeys = new Set<string>();
    const existingIntervals = new Map<string, Array<[number, number]>>();
    for (const e of existingEvents) {
      const normApp = normalizeAppName(e.app_name);
      existingKeys.add(`${e.source}|${normApp}|${e.started_at}|${e.ended_at}`);
      existingKeys.add(`${e.source}|${e.app_name}|${e.started_at}|${e.ended_at}`);
      const dk = (e.metadata as Record<string, unknown> | undefined)?.dedupeKey;
      if (typeof dk === 'string' && dk) existingKeys.add(dk);
      const sMs = Date.parse(e.started_at);
      const eMs = Date.parse(e.ended_at);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
        const bKey = `${normApp}|${e.is_idle}|${e.project_id || ''}`;
        const list = existingIntervals.get(bKey) || [];
        list.push([sMs, eMs]);
        existingIntervals.set(bKey, list);
      }
    }
    let acceptedCount = 0;
    let rejectedCount = 0;
    let dedupedCount = 0;
    let maxWatermarkMs = settings.last_synced_at ? Date.parse(settings.last_synced_at) : 0;
    const advanceWatermark = (iso: string) => {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > maxWatermarkMs) {
        maxWatermarkMs = ms;
      }
    };

    if (aggregatesOnly && Array.isArray(syncRes.aggregates)) {
      const validProjectIds = new Set(projects.map((p) => p.id));
      for (const agg of syncRes.aggregates) {
        const startMs = agg.startedAt ? Date.parse(agg.startedAt) : NaN;
        const endMs = agg.endedAt ? Date.parse(agg.endedAt) : NaN;
        const measuredSec = Math.max(0, Math.round(agg.totalSeconds));
        // Require actual measured bounds & positive duration (never synthesize sync-interval durations)
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || measuredSec <= 0) {
          rejectedCount += 1;
          continue;
        }
        if (endMs < retentionCutoffMs) {
          rejectedCount += 1;
          continue;
        }
        const category = agg.isIdle
          ? 'idle'
          : (agg.category && ['coding', 'study', 'meeting', 'content', 'focus', 'browsing', 'communication', 'break', 'idle', 'other'].includes(agg.category)
              ? (agg.category as 'coding' | 'study' | 'meeting' | 'content' | 'focus' | 'browsing' | 'communication' | 'break' | 'idle' | 'other')
              : classifyAppCategory(agg.appName, ''));
        const gate = shouldCaptureActivity({ appName: agg.appName, category, settings });
        if (!gate.allow) {
          rejectedCount += 1;
          continue;
        }
        // Only accept project attribution for a project owned by the authenticated user
        const verifiedProjectId =
          !agg.isIdle && agg.projectId && validProjectIds.has(agg.projectId) ? agg.projectId : null;
        const confidence = verifiedProjectId && (agg.confidence === 'high' || agg.confidence === 'medium')
          ? agg.confidence
          : 'none';
        const startedAt = new Date(startMs).toISOString();
        const endedAt = new Date(endMs).toISOString();
        const projPart = verifiedProjectId || '';
        const normAggApp = normalizeAppName(agg.appName);
        const key = `local_agent|agg|${normAggApp}|${agg.isIdle}|${projPart}|${startedAt}|${endedAt}`;
        if (
          existingKeys.has(key) ||
          (!projPart && existingKeys.has(`local_agent|${normAggApp}|${startedAt}|${endedAt}`)) ||
          (!projPart && existingKeys.has(`local_agent|${agg.appName}|${startedAt}|${endedAt}`))
        ) {
          dedupedCount += 1;
          advanceWatermark(endedAt);
          continue;
        }
        const bKey = `${normAggApp}|${agg.isIdle}|${projPart}`;
        const prior = existingIntervals.get(bKey) || [];
        const coveredSeconds = prior
          .filter(([ps, pe]) => ps < endMs && pe > startMs)
          .reduce((acc, [ps, pe]) => acc + Math.max(0, Math.min(endMs, pe) - Math.max(startMs, ps)) / 1000, 0);
        const nonOverlappingSec = Math.max(0, Math.round(measuredSec - coveredSeconds));
        if (nonOverlappingSec <= 0) {
          dedupedCount += 1;
          advanceWatermark(endedAt);
          continue;
        }

        const matchedProjName = verifiedProjectId
          ? projects.find((p) => p.id === verifiedProjectId)?.name
          : null;
        await repo.insert('activity_events', auth.user.id, {
          project_id: verifiedProjectId,
          app_name: sanitizeActivityLabel(agg.appName, 60),
          sanitized_label: matchedProjName
            ? `Aggregated ${category} · ${matchedProjName}`
            : `Aggregated ${category} block`,
          repo_path_hint: null,
          category,
          source: 'local_agent',
          started_at: startedAt,
          ended_at: endedAt,
          duration_seconds: nonOverlappingSec,
          confidence,
          match_reason: verifiedProjectId
            ? `On-device project rule matched ${matchedProjName || 'project'} (aggregate-only; no raw window titles uploaded)`
            : 'Aggregate-only sync (measured duration; no raw window labels uploaded)',
          manual_override: false,
          is_idle: agg.isIdle,
          is_calendar_scheduled: false,
          metadata: { aggregateOnly: true, dedupeKey: key, entryCount: agg.entryCount ?? 1 },
        });
        existingKeys.add(key);
        prior.push([startMs, endMs]);
        existingIntervals.set(bKey, prior);
        advanceWatermark(endedAt);
        acceptedCount += 1;
      }
    } else {
      for (const ev of syncRes.entries || []) {
        if (Date.parse(ev.endedAt) < retentionCutoffMs) {
          rejectedCount += 1;
          continue;
        }
        const cleanLabel = sanitizeActivityLabel(ev.sanitizedLabel, 80);
        const category = ev.isIdle ? 'idle' : classifyAppCategory(ev.appName, cleanLabel);
        const gate = shouldCaptureActivity({
          appName: ev.appName,
          category,
          repoPathHint: ev.repoPathHint,
          settings,
        });
        if (!gate.allow) {
          rejectedCount += 1;
          continue;
        }
        const dedupeKey = `local_agent|${normalizeAppName(ev.appName)}|${ev.startedAt}|${ev.endedAt}`;
        if (existingKeys.has(dedupeKey) || existingKeys.has(`local_agent|${ev.appName}|${ev.startedAt}|${ev.endedAt}`)) {
          dedupedCount += 1;
          advanceWatermark(ev.endedAt);
          continue;
        }
        const match = ev.isIdle
          ? { projectId: null, confidence: 'none' as const, reason: 'Idle period' }
          : matchActivityToProject({
              appName: ev.appName,
              repoPathHint: ev.repoPathHint,
              sanitizedLabel: cleanLabel,
              rules: settings.project_rules,
              projects,
            });
        await repo.insert('activity_events', auth.user.id, {
          project_id: match.projectId,
          app_name: sanitizeActivityLabel(ev.appName, 60),
          sanitized_label: cleanLabel,
          repo_path_hint: ev.repoPathHint ? sanitizeActivityLabel(ev.repoPathHint, 120) : null,
          category: match.category || category,
          source: 'local_agent',
          started_at: ev.startedAt,
          ended_at: ev.endedAt,
          duration_seconds: Math.max(0, ev.durationSeconds),
          confidence: match.confidence,
          match_reason: match.reason,
          manual_override: false,
          is_idle: ev.isIdle,
          is_calendar_scheduled: false,
          metadata: { dedupeKey },
        });
        existingKeys.add(dedupeKey);
        advanceWatermark(ev.endedAt);
        acceptedCount += 1;
      }
    }

    if (settingsRows[0] && maxWatermarkMs > (settings.last_synced_at ? Date.parse(settings.last_synced_at) : 0)) {
      await repo.update('activity_tracking_settings', auth.user.id, settingsRows[0].id, {
        last_synced_at: new Date(maxWatermarkMs).toISOString(),
      });
    }
    return NextResponse.json({
      ok: true,
      aggregatesOnly,
      acceptedCount,
      rejectedCount,
      dedupedCount,
      latencyMs: syncRes.latencyMs,
    });
    });
  }

  // ingest_batch: strictly respects opt-in, pause, privacy exclusions, retention, aggregate-only, and local_only
  const [settingsRows, projects, existingBatchEvents] = await Promise.all([
    repo.list('activity_tracking_settings', auth.user.id),
    repo.list('projects', auth.user.id),
    repo.list('activity_events', auth.user.id),
  ]);
  const settings = settingsRows[0] || createDefaultTrackingSettings(auth.user.id);
  if (!settings.tracking_enabled || settings.paused) {
    return NextResponse.json(
      { ok: false, skipped: data.events.length, reason: 'Tracking is disabled or paused.' },
      { status: 403 }
    );
  }
  if (settings.local_only) {
    return NextResponse.json(
      { ok: false, skipped: data.events.length, reason: 'Local-only mode is active; server sync blocked.' },
      { status: 403 }
    );
  }

  const retentionCutoffMs = Date.now() - Math.max(1, settings.retention_days) * 86_400_000;
  const dedupeSet = new Set(
    existingBatchEvents.map((e) => `${e.source}|${normalizeAppName(e.app_name)}|${e.started_at}|${e.ended_at}`)
  );
  const accepted = [];
  let rejected = 0;
  for (const ev of data.events) {
    if (Date.parse(ev.ended_at) < retentionCutoffMs) {
      rejected += 1;
      continue;
    }
    const rawLabel = sanitizeActivityLabel(ev.window_label, 80);
    const cleanLabel = settings.sync_aggregates_only ? 'Aggregated activity block' : rawLabel;
    const safeRepoHint = settings.sync_aggregates_only ? null : ev.repo_path_hint;
    const category = ev.is_idle ? 'idle' : classifyAppCategory(ev.app_name, rawLabel);
    const gate = shouldCaptureActivity({
      appName: ev.app_name,
      category,
      repoPathHint: ev.repo_path_hint,
      settings,
    });
    if (!gate.allow) {
      rejected += 1;
      continue;
    }
    const dedupeKey = `local_agent|${normalizeAppName(ev.app_name)}|${ev.started_at}|${ev.ended_at}`;
    if (dedupeSet.has(dedupeKey)) {
      rejected += 1;
      continue;
    }
    const match = ev.is_idle
      ? { projectId: null, confidence: 'none' as const, reason: 'Idle period' }
      : matchActivityToProject({
          appName: ev.app_name,
          repoPathHint: safeRepoHint,
          sanitizedLabel: cleanLabel,
          activeFocusProjectId: data.active_focus_project_id,
          rules: settings.project_rules,
          projects,
        });
    const inserted = await repo.insert('activity_events', auth.user.id, {
      project_id: match.projectId,
      app_name: sanitizeActivityLabel(ev.app_name, 60),
      sanitized_label: cleanLabel,
      repo_path_hint: safeRepoHint ? sanitizeActivityLabel(safeRepoHint, 120) : null,
      category: match.category || category,
      source: 'local_agent',
      started_at: ev.started_at,
      ended_at: ev.ended_at,
      duration_seconds: Math.max(0, ev.duration_seconds),
      confidence: match.confidence,
      match_reason: match.reason,
      manual_override: false,
      is_idle: ev.is_idle,
      is_calendar_scheduled: false,
      metadata: settings.sync_aggregates_only
        ? { aggregateOnly: true }
        : stripForbiddenActivityFields(ev.metadata),
    });
    dedupeSet.add(dedupeKey);
    accepted.push(inserted);
  }

  if (settingsRows[0]) {
    await repo.update('activity_tracking_settings', auth.user.id, settingsRows[0].id, {
      last_synced_at: new Date().toISOString(),
    });
  }

  return NextResponse.json({
    ok: true,
    acceptedCount: accepted.length,
    rejectedCount: rejected,
  });
}
