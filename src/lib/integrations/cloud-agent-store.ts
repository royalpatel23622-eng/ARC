import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isSupabaseConfigured, resolveSupabaseServiceRoleKey } from '@/lib/config';
import { getRepository } from '@/lib/db';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';
import {
  classifyAppCategory,
  createDefaultTrackingSettings,
  normalizeAppName,
  sanitizeActivityLabel,
  shouldCaptureActivity,
} from '@/lib/domain/productivity-intelligence';
import type {
  ActivityCategory,
  ActivityEventRecord,
  ActivityTrackingSettingsRecord,
  AgentDeviceRecord,
  CloudAgentDeviceDto,
  DeviceFreshnessState,
  Project,
} from '@/lib/types';

export const DEVICE_TOKEN_PREFIX = 'arcdev_';
export const HEARTBEAT_STALE_SECONDS = 120;
export const HEARTBEAT_OFFLINE_SECONDS = 600;

const ALLOWED_CAPTURE_STATES = new Set([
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
]);

const ALLOWED_CATEGORIES = new Set<ActivityCategory>([
  'coding',
  'study',
  'meeting',
  'content',
  'focus',
  'browsing',
  'communication',
  'break',
  'idle',
  'other',
]);

interface LocalCredentialRecord {
  id: string;
  device_id: string;
  user_id: string;
  token_hash: string;
  token_prefix: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LocalCloudAgentFile {
  credentials: LocalCredentialRecord[];
}

function getLocalCredFilePath(): string {
  const dir = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
  return path.join(dir, 'agent-device-credentials.json');
}

function hashDeviceToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

function safeHashEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function generateDeviceToken(): { token: string; tokenHash: string; tokenPrefix: string } {
  const raw = crypto.randomBytes(32).toString('base64url');
  const token = `${DEVICE_TOKEN_PREFIX}${raw}`;
  return {
    token,
    tokenHash: hashDeviceToken(token),
    tokenPrefix: token.slice(0, 14),
  };
}

export function extractBearerDeviceToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || '';
  if (!token || !token.startsWith(DEVICE_TOKEN_PREFIX) || token.length < 24) return null;
  return token;
}

export function computeDeviceFreshness(
  device: Pick<
    AgentDeviceRecord,
    'status' | 'last_seen_at' | 'revoked_at' | 'capture_state' | 'pending_sync_count' | 'sync_requested_at' | 'last_cloud_sync_at' | 'emergency_stop_active'
  >,
  nowMs = Date.now()
): {
  freshness_state: DeviceFreshnessState;
  last_seen_age_seconds: number | null;
  is_live: boolean;
} {
  if (device.revoked_at || device.status === 'revoked') {
    const age = device.last_seen_at
      ? Math.max(0, Math.round((nowMs - Date.parse(device.last_seen_at)) / 1000))
      : null;
    return { freshness_state: 'revoked', last_seen_age_seconds: age, is_live: false };
  }
  if (!device.last_seen_at) {
    return { freshness_state: 'disconnected', last_seen_age_seconds: null, is_live: false };
  }
  const seenMs = Date.parse(device.last_seen_at);
  if (!Number.isFinite(seenMs)) {
    return { freshness_state: 'disconnected', last_seen_age_seconds: null, is_live: false };
  }
  const ageSec = Math.max(0, Math.round((nowMs - seenMs) / 1000));
  if (ageSec > HEARTBEAT_OFFLINE_SECONDS) {
    return { freshness_state: 'offline', last_seen_age_seconds: ageSec, is_live: false };
  }
  if (ageSec > HEARTBEAT_STALE_SECONDS) {
    return { freshness_state: 'stale', last_seen_age_seconds: ageSec, is_live: false };
  }
  if (
    device.emergency_stop_active ||
    device.status === 'paused' ||
    device.capture_state === 'paused' ||
    device.capture_state === 'emergency_stop'
  ) {
    return { freshness_state: 'paused', last_seen_age_seconds: ageSec, is_live: true };
  }
  const reqMs = device.sync_requested_at ? Date.parse(device.sync_requested_at) : 0;
  const syncMs = device.last_cloud_sync_at ? Date.parse(device.last_cloud_sync_at) : 0;
  if ((device.pending_sync_count ?? 0) > 0 || (reqMs > 0 && reqMs > syncMs)) {
    return { freshness_state: 'sync_pending', last_seen_age_seconds: ageSec, is_live: true };
  }
  return { freshness_state: 'online', last_seen_age_seconds: ageSec, is_live: true };
}

export function toCloudDeviceDto(device: AgentDeviceRecord, nowMs = Date.now()): CloudAgentDeviceDto {
  const freshness = computeDeviceFreshness(device, nowMs);
  return {
    id: device.id,
    user_id: device.user_id,
    device_name: device.device_name,
    platform: device.platform,
    agent_version: device.agent_version,
    loopback_port: device.loopback_port,
    pairing_fingerprint: device.pairing_fingerprint,
    status: device.status,
    freefall_available: device.freefall_available,
    wake_engine: device.wake_engine,
    last_seen_at: device.last_seen_at,
    capabilities: device.capabilities || {},
    credential_prefix: device.credential_prefix || '',
    heartbeat_consent: device.heartbeat_consent ?? false,
    cloud_sync_enabled: device.cloud_sync_enabled ?? false,
    capture_state: device.capture_state || 'unknown',
    last_cloud_sync_at: device.last_cloud_sync_at ?? null,
    pending_sync_count: device.pending_sync_count ?? 0,
    sync_requested_at: device.sync_requested_at ?? null,
    revoked_at: device.revoked_at ?? null,
    emergency_stop_active: Boolean(device.emergency_stop_active),
    created_at: device.created_at,
    updated_at: device.updated_at,
    ...freshness,
  };
}

export function buildCloudSyncIdempotencyKey(params: {
  deviceId: string;
  appName: string;
  isIdle: boolean;
  projectId: string | null;
  startedAt: string;
  endedAt: string;
}): string {
  const norm = normalizeAppName(params.appName);
  const raw = `${params.deviceId}|${norm}|${params.isIdle ? '1' : '0'}|${params.projectId || ''}|${params.startedAt}|${params.endedAt}`;
  return `cloud_agg_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)}`;
}

function getSupabaseAdminClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const serviceKey = resolveSupabaseServiceRoleKey();
  if (!serviceKey) return null;
  const { url } = getSupabasePublicConfig();
  return createClient(url, serviceKey, buildServiceRoleClientOptions(serviceKey));
}

function isSupabaseBackend(): boolean {
  return isSupabaseConfigured();
}

let localCredLock: Promise<void> = Promise.resolve();

async function withLocalCredLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = localCredLock;
  let release!: () => void;
  localCredLock = new Promise<void>((r) => {
    release = r;
  });
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
  }
}

async function readLocalCredentials(): Promise<LocalCloudAgentFile> {
  const file = getLocalCredFilePath();
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalCloudAgentFile>;
    return { credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [] };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      try {
        const bakRaw = await fs.readFile(/*turbopackIgnore: true*/ `${file}.bak`, 'utf8');
        const parsed = JSON.parse(bakRaw) as Partial<LocalCloudAgentFile>;
        return { credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [] };
      } catch {
        return { credentials: [] };
      }
    }
    return { credentials: [] };
  }
}

async function writeLocalCredentials(data: LocalCloudAgentFile): Promise<void> {
  const file = getLocalCredFilePath();
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  const serialized = JSON.stringify(data, null, 2);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(/*turbopackIgnore: true*/ tmp, serialized, 'utf8');
  try {
    await fs.copyFile(/*turbopackIgnore: true*/ file, /*turbopackIgnore: true*/ `${file}.bak`);
  } catch {
    // ignore missing initial file
  }
  await fs.rename(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ file);
}

/**
 * Registers a new Windows device under the authenticated user and issues ONE revocable device token.
 * The raw token is returned exactly once; only its SHA-256 hash is stored server-side.
 */
export async function registerCloudAgentDevice(params: {
  userId: string;
  deviceName: string;
  platform?: string;
  agentVersion?: string;
  heartbeatConsent?: boolean;
  cloudSyncEnabled?: boolean;
}): Promise<{ device: CloudAgentDeviceDto; deviceToken: string }> {
  const cleanName = sanitizeActivityLabel(params.deviceName, 60) || 'Windows PC';
  const { token, tokenHash, tokenPrefix } = generateDeviceToken();
  const nowIso = new Date().toISOString();
  const payload = {
    device_name: cleanName,
    platform: params.platform || 'windows',
    agent_version: sanitizeActivityLabel(params.agentVersion || '1.0.0', 24),
    loopback_port: 47821,
    pairing_fingerprint: tokenHash.slice(0, 12),
    status: 'disconnected' as const,
    freefall_available: false,
    wake_engine: 'hotkey' as const,
    last_seen_at: null,
    capabilities: { cloud_sync_v1: true, aggregates_only: true },
    credential_prefix: tokenPrefix,
    heartbeat_consent: params.heartbeatConsent ?? false,
    cloud_sync_enabled: params.cloudSyncEnabled ?? false,
    capture_state: 'unknown',
    last_cloud_sync_at: null,
    pending_sync_count: 0,
    sync_requested_at: null,
    revoked_at: null,
    emergency_stop_active: false,
  };

  if (isSupabaseBackend()) {
    const admin = getSupabaseAdminClient();
    if (!admin) {
      throw new Error('Server-only Supabase admin key is not configured for device credential storage.');
    }
    const { data: inserted, error: devErr } = await admin
      .from('agent_devices')
      .insert({ user_id: params.userId, ...payload })
      .select('*')
      .single();
    if (devErr || !inserted) {
      throw new Error(devErr?.message || 'Failed to register Windows device.');
    }
    const device = inserted as AgentDeviceRecord;
    const { error: credErr } = await admin.from('agent_device_credentials').insert({
      device_id: device.id,
      user_id: params.userId,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
      revoked_at: null,
    });
    if (credErr) {
      await admin.from('agent_devices').delete().eq('id', device.id);
      throw new Error(credErr.message || 'Failed to persist device credential.');
    }
    return { device: toCloudDeviceDto(device), deviceToken: token };
  }

  const repo = getRepository();
  const device = await repo.insert('agent_devices', params.userId, payload);
  await withLocalCredLock(async () => {
    const store = await readLocalCredentials();
    store.credentials.push({
      id: crypto.randomUUID(),
      device_id: device.id,
      user_id: params.userId,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
      revoked_at: null,
      last_used_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await writeLocalCredentials(store);
  });
  return { device: toCloudDeviceDto(device), deviceToken: token };
}

export async function listCloudAgentDevices(userId: string): Promise<CloudAgentDeviceDto[]> {
  const repo = getRepository();
  const rows = await repo.list('agent_devices', userId, { orderBy: 'created_at', ascending: false }).catch(() => []);
  const nowMs = Date.now();
  return rows.map((d) => toCloudDeviceDto(d, nowMs));
}

export async function updateCloudAgentDevice(
  userId: string,
  deviceId: string,
  patch: {
    device_name?: string;
    heartbeat_consent?: boolean;
    cloud_sync_enabled?: boolean;
    revoke?: boolean;
    request_sync?: boolean;
  }
): Promise<CloudAgentDeviceDto | null> {
  const nowIso = new Date().toISOString();
  const updateFields: Partial<AgentDeviceRecord> = {};
  if (patch.device_name !== undefined) {
    updateFields.device_name = sanitizeActivityLabel(patch.device_name, 60) || 'Windows PC';
  }
  if (typeof patch.heartbeat_consent === 'boolean') {
    updateFields.heartbeat_consent = patch.heartbeat_consent;
  }
  if (typeof patch.cloud_sync_enabled === 'boolean') {
    updateFields.cloud_sync_enabled = patch.cloud_sync_enabled;
    // Clear any stale pending sync request when cloud upload consent is withdrawn
    if (patch.cloud_sync_enabled === false) {
      updateFields.sync_requested_at = null;
      updateFields.pending_sync_count = 0;
    }
  }
  if (patch.revoke) {
    updateFields.revoked_at = nowIso;
    updateFields.status = 'revoked';
    updateFields.cloud_sync_enabled = false;
    updateFields.sync_requested_at = null;
  }
  if (patch.request_sync && !patch.revoke) {
    updateFields.sync_requested_at = nowIso;
  }

  if (isSupabaseBackend()) {
    const admin = getSupabaseAdminClient();
    if (!admin) throw new Error('Server-only Supabase admin key is not configured.');
    const { data: existing } = await admin
      .from('agent_devices')
      .select('*')
      .eq('id', deviceId)
      .eq('user_id', userId)
      .maybeSingle();
    if (!existing) return null;
    if (patch.request_sync && (existing as AgentDeviceRecord).revoked_at) {
      throw new Error('Cannot request sync for a revoked device.');
    }
    const { data: updated, error } = await admin
      .from('agent_devices')
      .update(updateFields)
      .eq('id', deviceId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error || !updated) return null;
    if (patch.revoke) {
      await admin
        .from('agent_device_credentials')
        .update({ revoked_at: nowIso })
        .eq('device_id', deviceId)
        .eq('user_id', userId);
    }
    return toCloudDeviceDto(updated as AgentDeviceRecord);
  }

  const repo = getRepository();
  const existing = await repo.getById('agent_devices', userId, deviceId);
  if (!existing) return null;
  if (patch.request_sync && existing.revoked_at) {
    throw new Error('Cannot request sync for a revoked device.');
  }
  const updated = await repo.update('agent_devices', userId, deviceId, updateFields);
  if (!updated) return null;
  if (patch.revoke) {
    await withLocalCredLock(async () => {
      const store = await readLocalCredentials();
      store.credentials = store.credentials.map((c) =>
        c.device_id === deviceId && c.user_id === userId ? { ...c, revoked_at: nowIso, updated_at: nowIso } : c
      );
      await writeLocalCredentials(store);
    });
  }
  return toCloudDeviceDto(updated);
}

export async function deleteCloudAgentDevice(userId: string, deviceId: string): Promise<boolean> {
  if (isSupabaseBackend()) {
    const admin = getSupabaseAdminClient();
    if (!admin) throw new Error('Server-only Supabase admin key is not configured.');
    await admin
      .from('agent_device_credentials')
      .delete()
      .eq('device_id', deviceId)
      .eq('user_id', userId);
    const { error, count } = await admin
      .from('agent_devices')
      .delete({ count: 'exact' })
      .eq('id', deviceId)
      .eq('user_id', userId);
    return !error && (count ?? 0) > 0;
  }

  const repo = getRepository();
  const removed = await repo.remove('agent_devices', userId, deviceId);
  if (removed) {
    await withLocalCredLock(async () => {
      const store = await readLocalCredentials();
      store.credentials = store.credentials.filter((c) => !(c.device_id === deviceId && c.user_id === userId));
      await writeLocalCredentials(store);
    });
  }
  return removed;
}

export type AuthenticatedDeviceResult =
  | { ok: true; device: AgentDeviceRecord; userId: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

/**
 * Authenticates a device-scoped revocable Bearer token (arcdev_...) via SHA-256 + timing-safe comparison.
 * Immediately rejects revoked devices or missing credentials. Never trusts client-supplied userId/deviceId.
 */
export async function authenticateCloudDeviceToken(
  authorizationHeader: string | null | undefined
): Promise<AuthenticatedDeviceResult> {
  const token = extractBearerDeviceToken(authorizationHeader);
  if (!token) {
    return { ok: false, status: 401, error: 'Missing or invalid device credential.' };
  }
  const incomingHash = hashDeviceToken(token);
  const nowIso = new Date().toISOString();

  if (isSupabaseBackend()) {
    const admin = getSupabaseAdminClient();
    if (!admin) {
      return { ok: false, status: 503, error: 'Cloud device authentication backend is not configured.' };
    }
    const { data: cred, error: credErr } = await admin
      .from('agent_device_credentials')
      .select('id, device_id, user_id, token_hash, revoked_at')
      .eq('token_hash', incomingHash)
      .maybeSingle();
    if (credErr || !cred || !safeHashEquals(String(cred.token_hash || ''), incomingHash)) {
      return { ok: false, status: 401, error: 'Invalid device credential.' };
    }
    if (cred.revoked_at) {
      return { ok: false, status: 403, error: 'Device credential has been revoked.' };
    }
    const { data: device, error: devErr } = await admin
      .from('agent_devices')
      .select('*')
      .eq('id', cred.device_id)
      .eq('user_id', cred.user_id)
      .maybeSingle();
    if (devErr || !device) {
      return { ok: false, status: 401, error: 'Paired device not found.' };
    }
    const dev = device as AgentDeviceRecord;
    if (dev.revoked_at || dev.status === 'revoked') {
      return { ok: false, status: 403, error: 'Device has been revoked.' };
    }
    await admin
      .from('agent_device_credentials')
      .update({ last_used_at: nowIso })
      .eq('id', cred.id);
    return { ok: true, device: dev, userId: dev.user_id };
  }

  const credStore = await readLocalCredentials();
  const matched = credStore.credentials.find((c) => safeHashEquals(c.token_hash, incomingHash));
  if (!matched) {
    return { ok: false, status: 401, error: 'Invalid device credential.' };
  }
  if (matched.revoked_at) {
    return { ok: false, status: 403, error: 'Device credential has been revoked.' };
  }
  const repo = getRepository();
  const device = await repo.getById('agent_devices', matched.user_id, matched.device_id);
  if (!device) {
    return { ok: false, status: 401, error: 'Paired device not found.' };
  }
  if (device.revoked_at || device.status === 'revoked') {
    return { ok: false, status: 403, error: 'Device has been revoked.' };
  }
  await withLocalCredLock(async () => {
    const store = await readLocalCredentials();
    store.credentials = store.credentials.map((c) =>
      c.id === matched.id ? { ...c, last_used_at: nowIso, updated_at: nowIso } : c
    );
    await writeLocalCredentials(store);
  });
  return { ok: true, device, userId: device.user_id };
}

export async function recordDeviceHeartbeat(params: {
  device: AgentDeviceRecord;
  userId: string;
  captureState?: string;
  agentVersion?: string;
  pendingSyncCount?: number;
  emergencyStopActive?: boolean;
  freefallAvailable?: boolean;
  wakeEngine?: 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';
  localOnly?: boolean;
}): Promise<{
  device: CloudAgentDeviceDto;
  syncRequested: boolean;
  cloudSyncAllowed: boolean;
  localOnly: boolean;
  serverTime: string;
  heartbeatConsent: boolean;
}> {
  const nowIso = new Date().toISOString();
  const captureState =
    params.captureState && ALLOWED_CAPTURE_STATES.has(params.captureState)
      ? params.captureState
      : 'unknown';
  const nextStatus: AgentDeviceRecord['status'] = params.emergencyStopActive
    ? 'paused'
    : captureState === 'paused' || captureState === 'emergency_stop'
      ? 'paused'
      : captureState === 'probe_error'
        ? 'degraded'
        : 'online';

  const patch: Partial<AgentDeviceRecord> = {
    last_seen_at: nowIso,
    status: nextStatus,
    capture_state: captureState,
    pending_sync_count: Math.max(0, Math.min(10000, Math.round(params.pendingSyncCount ?? 0))),
    emergency_stop_active: Boolean(params.emergencyStopActive),
    ...(params.agentVersion ? { agent_version: sanitizeActivityLabel(params.agentVersion, 24) } : {}),
    ...(typeof params.freefallAvailable === 'boolean' ? { freefall_available: params.freefallAvailable } : {}),
    ...(params.wakeEngine ? { wake_engine: params.wakeEngine } : {}),
  };

  let updatedDevice: AgentDeviceRecord;
  let settings: Omit<ActivityTrackingSettingsRecord, 'id' | 'created_at' | 'updated_at'> | ActivityTrackingSettingsRecord;

  if (isSupabaseBackend()) {
    const admin = getSupabaseAdminClient();
    if (!admin) throw new Error('Supabase admin key missing.');
    const [devRes, settingsRes] = await Promise.all([
      admin
        .from('agent_devices')
        .update(patch)
        .eq('id', params.device.id)
        .eq('user_id', params.userId)
        .select('*')
        .single(),
      admin
        .from('activity_tracking_settings')
        .select('*')
        .eq('user_id', params.userId)
        .maybeSingle(),
    ]);
    if (devRes.error || !devRes.data) throw new Error(devRes.error?.message || 'Heartbeat update failed.');
    updatedDevice = devRes.data as AgentDeviceRecord;
    settings = (settingsRes.data as ActivityTrackingSettingsRecord | null) || createDefaultTrackingSettings(params.userId);
  } else {
    const repo = getRepository();
    const [updated, settingsRows] = await Promise.all([
      repo.update('agent_devices', params.userId, params.device.id, patch),
      repo.list('activity_tracking_settings', params.userId),
    ]);
    updatedDevice = updated || { ...params.device, ...patch };
    settings = settingsRows[0] || createDefaultTrackingSettings(params.userId);
  }

  const effectiveLocalOnly = Boolean(settings.local_only) || Boolean(params.localOnly);
  const cloudSyncAllowed = Boolean(
    updatedDevice.cloud_sync_enabled &&
      settings.tracking_enabled &&
      !settings.paused &&
      !effectiveLocalOnly &&
      !params.emergencyStopActive
  );
  const reqMs = updatedDevice.sync_requested_at ? Date.parse(updatedDevice.sync_requested_at) : 0;
  const syncMs = updatedDevice.last_cloud_sync_at ? Date.parse(updatedDevice.last_cloud_sync_at) : 0;
  const syncRequested = cloudSyncAllowed && reqMs > syncMs;

  return {
    device: toCloudDeviceDto(updatedDevice),
    syncRequested,
    cloudSyncAllowed,
    localOnly: effectiveLocalOnly,
    serverTime: nowIso,
    heartbeatConsent: updatedDevice.heartbeat_consent ?? false,
  };
}

export interface CloudAggregateItem {
  appName: string;
  totalSeconds: number;
  isIdle: boolean;
  startedAt: string;
  endedAt: string;
  entryCount?: number;
  projectId?: string | null;
  category?: string;
  confidence?: 'high' | 'medium' | 'none';
}

const localCloudSyncLocks = new Map<string, Promise<unknown>>();

async function withLocalSyncLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = localCloudSyncLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const tail = prev.catch(() => undefined).then(() => new Promise<void>((r) => { release = r; }));
  localCloudSyncLocks.set(key, tail);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (localCloudSyncLocks.get(key) === tail) localCloudSyncLocks.delete(key);
  }
}

/**
 * Server-side aggregate-only cloud ingestion with DB-level idempotency (unique index on user_id + sync_idempotency_key).
 * Never accepts raw window titles, file paths, screenshots, or keystrokes.
 */
export async function ingestCloudActivityAggregates(params: {
  device: AgentDeviceRecord;
  userId: string;
  aggregates: CloudAggregateItem[];
  pendingRemaining?: number;
}): Promise<{
  ok: true;
  acceptedCount: number;
  dedupedCount: number;
  rejectedCount: number;
  lastCloudSyncAt: string;
}> {
  const nowIso = new Date().toISOString();
  const exec = async () => {
    const admin = isSupabaseBackend() ? getSupabaseAdminClient() : null;
    if (isSupabaseBackend() && !admin) {
      throw new Error('Server-only Supabase admin key is not configured.');
    }

    let settingsRow: ActivityTrackingSettingsRecord | null = null;
    let projects: Project[] = [];
    let existingEvents: ActivityEventRecord[] = [];

    if (admin) {
      const [settingsRes, projRes, evRes] = await Promise.all([
        admin.from('activity_tracking_settings').select('*').eq('user_id', params.userId).maybeSingle(),
        admin.from('projects').select('*').eq('user_id', params.userId),
        admin.from('activity_events').select('id, source, app_name, started_at, ended_at, duration_seconds, category, is_idle, project_id, device_id, metadata, sync_idempotency_key').eq('user_id', params.userId),
      ]);
      settingsRow = (settingsRes.data as ActivityTrackingSettingsRecord | null) || null;
      projects = (projRes.data as Project[] | null) || [];
      existingEvents = (evRes.data as ActivityEventRecord[] | null) || [];
    } else {
      const repo = getRepository();
      const [sRows, pRows, eRows] = await Promise.all([
        repo.list('activity_tracking_settings', params.userId),
        repo.list('projects', params.userId),
        repo.list('activity_events', params.userId),
      ]);
      settingsRow = sRows[0] || null;
      projects = pRows;
      existingEvents = eRows;
    }

    const settings = settingsRow || createDefaultTrackingSettings(params.userId);
    if (!params.device.cloud_sync_enabled) {
      throw Object.assign(new Error('Cloud activity upload is disabled for this device.'), { status: 403 });
    }
    if (!settings.tracking_enabled || settings.paused) {
      throw Object.assign(new Error('Activity tracking is disabled or paused.'), { status: 403 });
    }
    if (settings.local_only) {
      throw Object.assign(new Error('Local-only mode is active; cloud activity upload is blocked.'), { status: 403 });
    }

    const validProjectIds = new Set(projects.map((p) => p.id));
    const projectNameMap = new Map(projects.map((p) => [p.id, p.name]));
    const retentionCutoffMs = Date.now() - Math.max(1, settings.retention_days) * 86_400_000;

    const existingKeys = new Set<string>();
    const existingByStart = new Map<string, ActivityEventRecord>();
    for (const e of existingEvents) {
      if (e.sync_idempotency_key) existingKeys.add(e.sync_idempotency_key);
      const dk = (e.metadata as Record<string, unknown> | undefined)?.dedupeKey;
      if (typeof dk === 'string' && dk) existingKeys.add(dk);
      existingKeys.add(`${e.source}|${normalizeAppName(e.app_name)}|${e.started_at}|${e.ended_at}`);
      const sMs = Date.parse(e.started_at);
      if (Number.isFinite(sMs) && e.source === 'local_agent') {
        const startBucket = `${e.device_id || ''}|${normalizeAppName(e.app_name)}|${e.is_idle ? '1' : '0'}|${e.project_id || ''}|${e.category}|${Math.floor(sMs / 1000)}`;
        const prev = existingByStart.get(startBucket);
        if (!prev || (e.duration_seconds || 0) > (prev.duration_seconds || 0)) {
          existingByStart.set(startBucket, e);
        }
      }
    }

    let acceptedCount = 0;
    let dedupedCount = 0;
    let rejectedCount = 0;
    let maxWatermarkMs = settings.last_synced_at ? Date.parse(settings.last_synced_at) : 0;

    for (const agg of params.aggregates) {
      const startMs = Date.parse(agg.startedAt);
      const endMs = Date.parse(agg.endedAt);
      const measuredSec = Math.max(0, Math.round(agg.totalSeconds));
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || measuredSec <= 0) {
        rejectedCount += 1;
        continue;
      }
      if (endMs < retentionCutoffMs) {
        rejectedCount += 1;
        continue;
      }
      const cleanApp = sanitizeActivityLabel(agg.appName, 60);
      if (!cleanApp) {
        rejectedCount += 1;
        continue;
      }
      const category: ActivityCategory = agg.isIdle
        ? 'idle'
        : agg.category && ALLOWED_CATEGORIES.has(agg.category as ActivityCategory)
          ? (agg.category as ActivityCategory)
          : classifyAppCategory(cleanApp, '');

      const gate = shouldCaptureActivity({ appName: cleanApp, category, settings });
      if (!gate.allow) {
        rejectedCount += 1;
        continue;
      }

      const verifiedProjectId =
        !agg.isIdle && agg.projectId && validProjectIds.has(agg.projectId) ? agg.projectId : null;
      const confidence: 'high' | 'medium' | 'none' =
        verifiedProjectId && (agg.confidence === 'high' || agg.confidence === 'medium')
          ? agg.confidence
          : 'none';
      const startedAt = new Date(startMs).toISOString();
      const endedAt = new Date(endMs).toISOString();
      const idempotencyKey = buildCloudSyncIdempotencyKey({
        deviceId: params.device.id,
        appName: cleanApp,
        isIdle: agg.isIdle,
        projectId: verifiedProjectId,
        startedAt,
        endedAt,
      });

      const legacyKey = `local_agent|agg|${normalizeAppName(cleanApp)}|${agg.isIdle}|${verifiedProjectId || ''}|${startedAt}|${endedAt}`;
      if (existingKeys.has(idempotencyKey) || existingKeys.has(legacyKey)) {
        dedupedCount += 1;
        if (endMs > maxWatermarkMs) maxWatermarkMs = endMs;
        continue;
      }

      // Collapse cumulative running aggregates for the same start bucket by updating in-place
      const clampedDuration = Math.min(measuredSec, 86_400);
      const startBucket = `${params.device.id}|${normalizeAppName(cleanApp)}|${agg.isIdle ? '1' : '0'}|${verifiedProjectId || ''}|${category}|${Math.floor(startMs / 1000)}`;
      const existingSameStart = existingByStart.get(startBucket);
      if (existingSameStart) {
        if (clampedDuration <= (existingSameStart.duration_seconds || 0)) {
          dedupedCount += 1;
          existingKeys.add(idempotencyKey);
          if (endMs > maxWatermarkMs) maxWatermarkMs = endMs;
          continue;
        }
        const updatePayload = {
          ended_at: endedAt,
          duration_seconds: clampedDuration,
          sync_idempotency_key: idempotencyKey,
          metadata: {
            ...(existingSameStart.metadata || {}),
            aggregateOnly: true,
            cloudSync: true,
            deviceId: params.device.id,
            deviceName: params.device.device_name,
            dedupeKey: idempotencyKey,
            entryCount: Math.max(1, Math.round(agg.entryCount ?? 1)),
          },
        };
        if (admin) {
          const { error: updErr } = await admin
            .from('activity_events')
            .update(updatePayload)
            .eq('id', existingSameStart.id)
            .eq('user_id', params.userId);
          if (updErr && updErr.code === '23505') {
            dedupedCount += 1;
          } else if (updErr) {
            rejectedCount += 1;
            continue;
          } else {
            acceptedCount += 1;
          }
        } else {
          const repo = getRepository();
          await repo.update('activity_events', params.userId, existingSameStart.id, updatePayload);
          acceptedCount += 1;
        }
        existingSameStart.ended_at = endedAt;
        existingSameStart.duration_seconds = clampedDuration;
        existingSameStart.sync_idempotency_key = idempotencyKey;
        existingKeys.add(idempotencyKey);
        if (endMs > maxWatermarkMs) maxWatermarkMs = endMs;
        continue;
      }

      const matchedProjName = verifiedProjectId ? projectNameMap.get(verifiedProjectId) : null;
      const eventRecord = {
        user_id: params.userId,
        project_id: verifiedProjectId,
        device_id: params.device.id,
        sync_idempotency_key: idempotencyKey,
        app_name: cleanApp,
        sanitized_label: matchedProjName
          ? `Aggregated ${category} · ${matchedProjName}`
          : `Aggregated ${category} block`,
        repo_path_hint: null, // Strictly never stored on cloud aggregate upload
        category,
        source: 'local_agent' as const,
        started_at: startedAt,
        ended_at: endedAt,
        duration_seconds: Math.min(measuredSec, 86_400),
        confidence,
        match_reason: verifiedProjectId
          ? `Cloud aggregate sync from ${params.device.device_name} · matched ${matchedProjName} (no raw titles/paths uploaded)`
          : `Cloud aggregate sync from ${params.device.device_name} (measured duration; no raw titles/paths uploaded)`,
        manual_override: false,
        is_idle: agg.isIdle,
        is_calendar_scheduled: false,
        metadata: {
          aggregateOnly: true,
          cloudSync: true,
          deviceId: params.device.id,
          deviceName: params.device.device_name,
          dedupeKey: idempotencyKey,
          entryCount: Math.max(1, Math.round(agg.entryCount ?? 1)),
        },
      };

      if (admin) {
        const { error } = await admin.from('activity_events').insert(eventRecord);
        if (error) {
          // 23505 = unique_violation on (user_id, sync_idempotency_key) across concurrent serverless invocations
          if (error.code === '23505') {
            dedupedCount += 1;
            existingKeys.add(idempotencyKey);
            if (endMs > maxWatermarkMs) maxWatermarkMs = endMs;
            continue;
          }
          rejectedCount += 1;
          continue;
        }
      } else {
        const repo = getRepository();
        const { user_id: _omit, ...insertPayload } = eventRecord;
        void _omit;
        await repo.insert('activity_events', params.userId, insertPayload);
      }

      existingKeys.add(idempotencyKey);
      existingByStart.set(startBucket, {
        ...eventRecord,
        id: idempotencyKey,
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (endMs > maxWatermarkMs) maxWatermarkMs = endMs;
      acceptedCount += 1;
    }

    const devPatch: Partial<AgentDeviceRecord> = {
      last_seen_at: nowIso,
      last_cloud_sync_at: nowIso,
      pending_sync_count: Math.max(0, Math.round(params.pendingRemaining ?? 0)),
      sync_requested_at: null,
      status: 'online',
    };

    if (admin) {
      await Promise.all([
        admin.from('agent_devices').update(devPatch).eq('id', params.device.id).eq('user_id', params.userId),
        settingsRow && maxWatermarkMs > (settings.last_synced_at ? Date.parse(settings.last_synced_at) : 0)
          ? admin
              .from('activity_tracking_settings')
              .update({ last_synced_at: new Date(maxWatermarkMs).toISOString() })
              .eq('id', settingsRow.id)
              .eq('user_id', params.userId)
          : Promise.resolve(),
      ]);
    } else {
      const repo = getRepository();
      await repo.update('agent_devices', params.userId, params.device.id, devPatch);
      if (settingsRow && maxWatermarkMs > (settings.last_synced_at ? Date.parse(settings.last_synced_at) : 0)) {
        await repo.update('activity_tracking_settings', params.userId, settingsRow.id, {
          last_synced_at: new Date(maxWatermarkMs).toISOString(),
        });
      }
    }

    return { ok: true as const, acceptedCount, dedupedCount, rejectedCount, lastCloudSyncAt: nowIso };
  };

  return isSupabaseBackend() ? exec() : withLocalSyncLock(params.userId, exec);
}
