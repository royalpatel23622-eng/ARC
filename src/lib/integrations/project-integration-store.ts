import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isSupabaseConfigured, resolveSupabaseServiceRoleKey } from '@/lib/config';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';
import {
  decryptRefreshToken,
  encryptRefreshToken,
  loadIntegrationKeyringFromEnv,
  type EncryptedTokenEnvelope,
  type IntegrationKeyring,
} from '@/lib/integrations/token-crypto';

if (typeof window !== 'undefined') {
  throw new Error('project-integration-store is strictly server-only.');
}

export type ProjectIntegrationProvider =
  | 'github_repo'
  | 'vercel'
  | 'render'
  | 'supabase'
  | 'leadsense';

export interface ProjectIntegrationConfig {
  id: string;
  userId: string;
  projectId: string;
  provider: ProjectIntegrationProvider;
  label: string;
  target: string; // e.g., owner/repo, Vercel projectId, Render serviceId, base URL
  refreshIntervalMinutes: number;
  encryptedToken: EncryptedTokenEnvelope | null;
  encryptedWebhookSecret: EncryptedTokenEnvelope | null;
  etag: string | null;
  lastSyncedAt: string | null;
  lastStatus: 'connected' | 'degraded' | 'unavailable' | 'unconfigured';
  lastError: string | null;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
  cachedSnapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaskedProjectIntegration {
  id: string;
  projectId: string;
  provider: ProjectIntegrationProvider;
  label: string;
  target: string;
  refreshIntervalMinutes: number;
  hasToken: boolean;
  hasWebhookSecret: boolean;
  lastSyncedAt: string | null;
  lastStatus: 'connected' | 'degraded' | 'unavailable' | 'unconfigured';
  lastError: string | null;
  stale: boolean;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
  cachedSnapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectIntegrationEventRecord {
  id: string;
  userId: string;
  projectId: string;
  dedupeKey: string;
  kind: 'failed_build' | 'new_issue' | 'new_release' | 'new_prospect' | 'failed_deployment' | 'weekly_report';
  title: string;
  detail: string;
  sourceUrl: string | null;
  suggestedTaskTitle: string | null;
  createdAt: string;
  dismissed: boolean;
  linkedTaskId: string | null;
}

interface IntegrationStoreData {
  version: number;
  configs: ProjectIntegrationConfig[];
  webhookDeliveries: Array<{ id: string; projectId: string; receivedAt: string }>;
  events: ProjectIntegrationEventRecord[];
}

const DEFAULT_DATA_DIR = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
const DEFAULT_STORE_FILE = path.join(DEFAULT_DATA_DIR, 'project-integrations.json');
const MAX_DELIVERIES = 500;
const MAX_EVENTS_PER_PROJECT = 100;

let storeLock: Promise<void> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = storeLock.then(fn, fn);
  storeLock = next.then(() => undefined, () => undefined);
  return next;
}

/**
 * Fails closed: ARC_INTEGRATION_ENCRYPTION_KEY is ALWAYS required when encrypting/decrypting
 * integration credentials. No predictable working-directory fallback is permitted.
 */
function getKeyring(): IntegrationKeyring {
  try {
    return loadIntegrationKeyringFromEnv();
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? `ARC_INTEGRATION_ENCRYPTION_KEY is required to securely store or read integration credentials (${err.message}).`
        : 'ARC_INTEGRATION_ENCRYPTION_KEY is required to securely store or read integration credentials.'
    );
  }
}

function tryCreateSupabaseAdminClient() {
  if (!isSupabaseConfigured()) return null;
  const serviceKey = resolveSupabaseServiceRoleKey();
  const { url } = getSupabasePublicConfig();
  if (!serviceKey || !url) return null;
  return createClient(url, serviceKey, buildServiceRoleClientOptions(serviceKey));
}

function mapConnectionRow(row: Record<string, unknown>): ProjectIntegrationConfig {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    provider: row.provider as ProjectIntegrationProvider,
    label: String(row.label || ''),
    target: String(row.target || ''),
    refreshIntervalMinutes: Number(row.refresh_interval_minutes ?? 30),
    encryptedToken: (row.encrypted_token as EncryptedTokenEnvelope | null) ?? null,
    encryptedWebhookSecret: (row.encrypted_webhook_secret as EncryptedTokenEnvelope | null) ?? null,
    etag: typeof row.etag === 'string' ? row.etag : null,
    lastSyncedAt: typeof row.last_synced_at === 'string' ? row.last_synced_at : null,
    lastStatus: (row.last_status as ProjectIntegrationConfig['lastStatus']) || 'unconfigured',
    lastError: typeof row.last_error === 'string' ? row.last_error : null,
    rateLimitRemaining:
      typeof row.rate_limit_remaining === 'number' ? row.rate_limit_remaining : null,
    rateLimitResetAt: typeof row.rate_limit_reset_at === 'string' ? row.rate_limit_reset_at : null,
    cachedSnapshot: (row.cached_snapshot as Record<string, unknown> | null) ?? null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function mapEventRow(row: Record<string, unknown>): ProjectIntegrationEventRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    dedupeKey: String(row.dedupe_key),
    kind: row.kind as ProjectIntegrationEventRecord['kind'],
    title: String(row.title || ''),
    detail: String(row.detail || ''),
    sourceUrl: typeof row.source_url === 'string' ? row.source_url : null,
    suggestedTaskTitle: typeof row.suggested_task_title === 'string' ? row.suggested_task_title : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    dismissed: Boolean(row.dismissed),
    linkedTaskId: typeof row.linked_task_id === 'string' ? row.linked_task_id : null,
  };
}

function emptyData(): IntegrationStoreData {
  return { version: 1, configs: [], webhookDeliveries: [], events: [] };
}

async function readData(file: string): Promise<IntegrationStoreData> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<IntegrationStoreData>;
    return {
      version: 1,
      configs: Array.isArray(parsed.configs) ? parsed.configs : [],
      webhookDeliveries: Array.isArray(parsed.webhookDeliveries) ? parsed.webhookDeliveries : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return emptyData();
    try {
      const bak = await fs.readFile(/*turbopackIgnore: true*/ `${file}.bak`, 'utf8');
      const parsed = JSON.parse(bak) as Partial<IntegrationStoreData>;
      return {
        version: 1,
        configs: Array.isArray(parsed.configs) ? parsed.configs : [],
        webhookDeliveries: Array.isArray(parsed.webhookDeliveries) ? parsed.webhookDeliveries : [],
        events: Array.isArray(parsed.events) ? parsed.events : [],
      };
    } catch {
      return emptyData();
    }
  }
}

async function writeData(data: IntegrationStoreData, file: string): Promise<void> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const bak = `${file}.bak`;
  const payload = JSON.stringify(data, null, 2);
  await fs.writeFile(/*turbopackIgnore: true*/ tmp, payload, 'utf8');
  try {
    await fs.rename(/*turbopackIgnore: true*/ file, /*turbopackIgnore: true*/ bak);
  } catch {
    // Missing on first write
  }
  try {
    await fs.rename(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ file);
  } catch {
    await fs.writeFile(/*turbopackIgnore: true*/ file, payload, 'utf8');
    await fs.unlink(/*turbopackIgnore: true*/ tmp).catch(() => {});
  }
}

export function isSnapshotStale(cfg: Pick<ProjectIntegrationConfig, 'lastSyncedAt' | 'refreshIntervalMinutes'>): boolean {
  if (!cfg.lastSyncedAt) return false;
  const lastMs = Date.parse(cfg.lastSyncedAt);
  if (!Number.isFinite(lastMs)) return true;
  const ttlMs = Math.max(5, cfg.refreshIntervalMinutes || 30) * 60 * 1000;
  return Date.now() - lastMs > ttlMs;
}

export function maskConfig(cfg: ProjectIntegrationConfig): MaskedProjectIntegration {
  return {
    id: cfg.id,
    projectId: cfg.projectId,
    provider: cfg.provider,
    label: cfg.label,
    target: cfg.target,
    refreshIntervalMinutes: cfg.refreshIntervalMinutes,
    hasToken: Boolean(cfg.encryptedToken),
    hasWebhookSecret: Boolean(cfg.encryptedWebhookSecret),
    lastSyncedAt: cfg.lastSyncedAt,
    lastStatus: cfg.lastStatus,
    lastError: cfg.lastError,
    stale: isSnapshotStale(cfg),
    rateLimitRemaining: cfg.rateLimitRemaining,
    rateLimitResetAt: cfg.rateLimitResetAt,
    cachedSnapshot: cfg.cachedSnapshot,
    createdAt: cfg.createdAt,
    updatedAt: cfg.updatedAt,
  };
}

export class ProjectIntegrationStore {
  constructor(private readonly file = DEFAULT_STORE_FILE) {}

  private shouldUseSupabase(): boolean {
    return this.file === DEFAULT_STORE_FILE && isSupabaseConfigured() && Boolean(resolveSupabaseServiceRoleKey());
  }

  async listMasked(userId: string, projectId: string): Promise<MaskedProjectIntegration[]> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_connections')
        .select('*')
        .eq('user_id', userId)
        .eq('project_id', projectId);
      if (error) throw new Error(error.message);
      return (data || []).map((r) => maskConfig(mapConnectionRow(r as Record<string, unknown>)));
    }
    const data = await readData(this.file);
    return data.configs
      .filter((c) => c.userId === userId && c.projectId === projectId)
      .map(maskConfig);
  }

  async getRaw(userId: string, projectId: string, configId: string): Promise<ProjectIntegrationConfig | null> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_connections')
        .select('*')
        .eq('id', configId)
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? mapConnectionRow(data as Record<string, unknown>) : null;
    }
    const data = await readData(this.file);
    return (
      data.configs.find((c) => c.id === configId && c.userId === userId && c.projectId === projectId) ||
      null
    );
  }

  async listRawByProject(userId: string, projectId: string): Promise<ProjectIntegrationConfig[]> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_connections')
        .select('*')
        .eq('user_id', userId)
        .eq('project_id', projectId);
      if (error) throw new Error(error.message);
      return (data || []).map((r) => mapConnectionRow(r as Record<string, unknown>));
    }
    const data = await readData(this.file);
    return data.configs.filter((c) => c.userId === userId && c.projectId === projectId);
  }

  async findWebhookConfigsForProject(projectId: string, repoSlug?: string): Promise<ProjectIntegrationConfig[]> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_connections')
        .select('*')
        .eq('project_id', projectId)
        .eq('provider', 'github_repo');
      if (error) throw new Error(error.message);
      return (data || [])
        .map((r) => mapConnectionRow(r as Record<string, unknown>))
        .filter((c) => !repoSlug || c.target.toLowerCase() === repoSlug.toLowerCase());
    }
    const data = await readData(this.file);
    return data.configs.filter(
      (c) =>
        c.projectId === projectId &&
        c.provider === 'github_repo' &&
        (!repoSlug || c.target.toLowerCase() === repoSlug.toLowerCase())
    );
  }

  decryptToken(cfg: ProjectIntegrationConfig): string | null {
    if (!cfg.encryptedToken) return null;
    return decryptRefreshToken(cfg.encryptedToken, { userId: cfg.userId, connectionId: cfg.id }, getKeyring());
  }

  decryptWebhookSecret(cfg: ProjectIntegrationConfig): string | null {
    if (!cfg.encryptedWebhookSecret) return null;
    return decryptRefreshToken(cfg.encryptedWebhookSecret, { userId: cfg.userId, connectionId: `${cfg.id}:wh` }, getKeyring());
  }

  async upsert(params: {
    userId: string;
    projectId: string;
    provider: ProjectIntegrationProvider;
    label: string;
    target: string;
    refreshIntervalMinutes?: number;
    token?: string;
    webhookSecret?: string;
  }): Promise<MaskedProjectIntegration> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const keyring = params.token || params.webhookSecret ? getKeyring() : null;
      const { data: existingRows, error: findErr } = await sb
        .from('project_integration_connections')
        .select('*')
        .eq('user_id', params.userId)
        .eq('project_id', params.projectId)
        .eq('provider', params.provider);
      if (findErr) throw new Error(findErr.message);
      const existing = (existingRows || []).find(
        (r) => String(r.target || '').toLowerCase() === params.target.trim().toLowerCase()
      ) as Record<string, unknown> | undefined;
      const id = existing ? String(existing.id) : crypto.randomUUID();
      const now = new Date().toISOString();
      const encryptedToken =
        params.token && params.token.trim() && keyring
          ? encryptRefreshToken(params.token.trim(), { userId: params.userId, connectionId: id }, keyring)
          : (existing?.encrypted_token as EncryptedTokenEnvelope | null) ?? null;
      const encryptedWebhookSecret =
        params.webhookSecret && params.webhookSecret.trim() && keyring
          ? encryptRefreshToken(
              params.webhookSecret.trim(),
              { userId: params.userId, connectionId: `${id}:wh` },
              keyring
            )
          : (existing?.encrypted_webhook_secret as EncryptedTokenEnvelope | null) ?? null;

      const dbRow = {
        id,
        user_id: params.userId,
        project_id: params.projectId,
        provider: params.provider,
        label: params.label.trim() || params.target.trim(),
        target: params.target.trim(),
        refresh_interval_minutes: Math.min(1440, Math.max(5, params.refreshIntervalMinutes ?? 30)),
        encrypted_token: encryptedToken,
        encrypted_webhook_secret: encryptedWebhookSecret,
        updated_at: now,
      };
      const { data: saved, error: saveErr } = existing
        ? await sb
            .from('project_integration_connections')
            .update(dbRow)
            .eq('id', id)
            .eq('user_id', params.userId)
            .select('*')
            .single()
        : await sb
            .from('project_integration_connections')
            .insert({ ...dbRow, last_status: 'unconfigured', created_at: now })
            .select('*')
            .single();
      if (saveErr) throw new Error(saveErr.message);
      return maskConfig(mapConnectionRow(saved as Record<string, unknown>));
    }

    return withLock(async () => {
      const data = await readData(this.file);
      const now = new Date().toISOString();
      const idx = data.configs.findIndex(
        (c) =>
          c.userId === params.userId &&
          c.projectId === params.projectId &&
          c.provider === params.provider &&
          c.target.toLowerCase() === params.target.toLowerCase()
      );
      const keyring = params.token || params.webhookSecret ? getKeyring() : null;
      const id = idx >= 0 ? data.configs[idx].id : crypto.randomUUID();
      const encryptedToken =
        params.token && params.token.trim() && keyring
          ? encryptRefreshToken(params.token.trim(), { userId: params.userId, connectionId: id }, keyring)
          : idx >= 0
            ? data.configs[idx].encryptedToken
            : null;
      const encryptedWebhookSecret =
        params.webhookSecret && params.webhookSecret.trim() && keyring
          ? encryptRefreshToken(
              params.webhookSecret.trim(),
              { userId: params.userId, connectionId: `${id}:wh` },
              keyring
            )
          : idx >= 0
            ? data.configs[idx].encryptedWebhookSecret
            : null;

      const record: ProjectIntegrationConfig = {
        id,
        userId: params.userId,
        projectId: params.projectId,
        provider: params.provider,
        label: params.label.trim() || params.target.trim(),
        target: params.target.trim(),
        refreshIntervalMinutes: Math.min(1440, Math.max(5, params.refreshIntervalMinutes ?? 30)),
        encryptedToken,
        encryptedWebhookSecret,
        etag: idx >= 0 ? data.configs[idx].etag : null,
        lastSyncedAt: idx >= 0 ? data.configs[idx].lastSyncedAt : null,
        lastStatus: idx >= 0 ? data.configs[idx].lastStatus : 'unconfigured',
        lastError: idx >= 0 ? data.configs[idx].lastError : null,
        rateLimitRemaining: idx >= 0 ? data.configs[idx].rateLimitRemaining : null,
        rateLimitResetAt: idx >= 0 ? data.configs[idx].rateLimitResetAt : null,
        cachedSnapshot: idx >= 0 ? data.configs[idx].cachedSnapshot : null,
        createdAt: idx >= 0 ? data.configs[idx].createdAt : now,
        updatedAt: now,
      };

      if (idx >= 0) data.configs[idx] = record;
      else data.configs.push(record);
      await writeData(data, this.file);
      return maskConfig(record);
    });
  }

  async updateSyncState(
    userId: string,
    projectId: string,
    configId: string,
    patch: Partial<
      Pick<
        ProjectIntegrationConfig,
        | 'etag'
        | 'lastSyncedAt'
        | 'lastStatus'
        | 'lastError'
        | 'rateLimitRemaining'
        | 'rateLimitResetAt'
        | 'cachedSnapshot'
      >
    >
  ): Promise<MaskedProjectIntegration | null> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.etag !== undefined) dbPatch.etag = patch.etag;
      if (patch.lastSyncedAt !== undefined) dbPatch.last_synced_at = patch.lastSyncedAt;
      if (patch.lastStatus !== undefined) dbPatch.last_status = patch.lastStatus;
      if (patch.lastError !== undefined) dbPatch.last_error = patch.lastError;
      if (patch.rateLimitRemaining !== undefined) dbPatch.rate_limit_remaining = patch.rateLimitRemaining;
      if (patch.rateLimitResetAt !== undefined) dbPatch.rate_limit_reset_at = patch.rateLimitResetAt;
      if (patch.cachedSnapshot !== undefined) dbPatch.cached_snapshot = patch.cachedSnapshot;
      const { data, error } = await sb
        .from('project_integration_connections')
        .update(dbPatch)
        .eq('id', configId)
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .select('*')
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? maskConfig(mapConnectionRow(data as Record<string, unknown>)) : null;
    }

    return withLock(async () => {
      const data = await readData(this.file);
      const idx = data.configs.findIndex(
        (c) => c.id === configId && c.userId === userId && c.projectId === projectId
      );
      if (idx < 0) return null;
      data.configs[idx] = {
        ...data.configs[idx],
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      await writeData(data, this.file);
      return maskConfig(data.configs[idx]);
    });
  }

  async remove(userId: string, projectId: string, configId: string): Promise<boolean> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_connections')
        .delete()
        .eq('id', configId)
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }

    return withLock(async () => {
      const data = await readData(this.file);
      const before = data.configs.length;
      data.configs = data.configs.filter(
        (c) => !(c.id === configId && c.userId === userId && c.projectId === projectId)
      );
      if (data.configs.length === before) return false;
      await writeData(data, this.file);
      return true;
    });
  }

  async recordWebhookDelivery(deliveryId: string, projectId: string): Promise<{ duplicate: boolean }> {
    return withLock(async () => {
      const data = await readData(this.file);
      if (data.webhookDeliveries.some((d) => d.id === deliveryId && d.projectId === projectId)) {
        return { duplicate: true };
      }
      data.webhookDeliveries.unshift({ id: deliveryId, projectId, receivedAt: new Date().toISOString() });
      data.webhookDeliveries = data.webhookDeliveries.slice(0, MAX_DELIVERIES);
      await writeData(data, this.file);
      return { duplicate: false };
    });
  }

  async addEventsDeduped(
    userId: string,
    projectId: string,
    incoming: Array<Omit<ProjectIntegrationEventRecord, 'id' | 'userId' | 'projectId' | 'createdAt' | 'dismissed' | 'linkedTaskId'>>
  ): Promise<ProjectIntegrationEventRecord[]> {
    if (incoming.length === 0) return [];
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data: existingRows } = await sb
        .from('project_integration_events')
        .select('dedupe_key')
        .eq('user_id', userId)
        .eq('project_id', projectId);
      const existingKeys = new Set((existingRows || []).map((r) => String(r.dedupe_key)));
      const toInsert = incoming
        .filter((item) => !existingKeys.has(item.dedupeKey))
        .map((item) => ({
          user_id: userId,
          project_id: projectId,
          dedupe_key: item.dedupeKey,
          kind: item.kind,
          title: item.title,
          detail: item.detail,
          source_url: item.sourceUrl,
          suggested_task_title: item.suggestedTaskTitle,
          dismissed: false,
          linked_task_id: null,
        }));
      if (toInsert.length === 0) return [];
      const { data, error } = await sb
        .from('project_integration_events')
        .insert(toInsert)
        .select('*');
      if (error) throw new Error(error.message);
      return (data || []).map((r) => mapEventRow(r as Record<string, unknown>));
    }

    return withLock(async () => {
      const data = await readData(this.file);
      const existingKeys = new Set(
        data.events.filter((e) => e.userId === userId && e.projectId === projectId).map((e) => e.dedupeKey)
      );
      const added: ProjectIntegrationEventRecord[] = [];
      const now = new Date().toISOString();
      for (const item of incoming) {
        if (existingKeys.has(item.dedupeKey)) continue;
        const rec: ProjectIntegrationEventRecord = {
          id: crypto.randomUUID(),
          userId,
          projectId,
          ...item,
          createdAt: now,
          dismissed: false,
          linkedTaskId: null,
        };
        added.push(rec);
        existingKeys.add(item.dedupeKey);
      }
      if (added.length > 0) {
        const others = data.events.filter((e) => !(e.userId === userId && e.projectId === projectId));
        const mine = [
          ...added,
          ...data.events.filter((e) => e.userId === userId && e.projectId === projectId),
        ].slice(0, MAX_EVENTS_PER_PROJECT);
        data.events = [...mine, ...others];
        await writeData(data, this.file);
      }
      return added;
    });
  }

  async listEvents(userId: string, projectId: string): Promise<ProjectIntegrationEventRecord[]> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const { data, error } = await sb
        .from('project_integration_events')
        .select('*')
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .eq('dismissed', false)
        .order('created_at', { ascending: false })
        .limit(MAX_EVENTS_PER_PROJECT);
      if (error) throw new Error(error.message);
      return (data || []).map((r) => mapEventRow(r as Record<string, unknown>));
    }
    const data = await readData(this.file);
    return data.events.filter((e) => e.userId === userId && e.projectId === projectId && !e.dismissed);
  }

  async markEventLinkedOrDismissed(
    userId: string,
    projectId: string,
    eventId: string,
    patch: { dismissed?: boolean; linkedTaskId?: string | null }
  ): Promise<ProjectIntegrationEventRecord | null> {
    const sb = this.shouldUseSupabase() ? tryCreateSupabaseAdminClient() : null;
    if (sb) {
      const dbPatch: Record<string, unknown> = {};
      if (patch.dismissed !== undefined) dbPatch.dismissed = patch.dismissed;
      if (patch.linkedTaskId !== undefined) dbPatch.linked_task_id = patch.linkedTaskId;
      const { data, error } = await sb
        .from('project_integration_events')
        .update(dbPatch)
        .eq('id', eventId)
        .eq('user_id', userId)
        .eq('project_id', projectId)
        .select('*')
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? mapEventRow(data as Record<string, unknown>) : null;
    }

    return withLock(async () => {
      const data = await readData(this.file);
      const idx = data.events.findIndex(
        (e) => e.id === eventId && e.userId === userId && e.projectId === projectId
      );
      if (idx < 0) return null;
      data.events[idx] = { ...data.events[idx], ...patch };
      await writeData(data, this.file);
      return data.events[idx];
    });
  }
}
