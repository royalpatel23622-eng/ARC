import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LocalActivityAggregate, LocalActivityStats } from './activity-tracker.js';

export interface CloudSyncAggregatePayload {
  appName: string;
  totalSeconds: number;
  isIdle: boolean;
  startedAt: string;
  endedAt: string;
  entryCount: number;
  projectId: string | null;
  category: string;
  confidence: 'high' | 'medium' | 'none';
}

export interface CloudSyncWorkerConfig {
  cloudApiUrl: string;
  deviceToken: string;
  heartbeatConsent: boolean;
  cloudSyncEnabled: boolean;
  heartbeatIntervalSeconds: number;
  syncIntervalSeconds: number;
  agentVersion: string;
}

export interface CloudSyncStatus {
  configured: boolean;
  cloudApiUrl: string | null;
  heartbeatConsent: boolean;
  cloudSyncEnabled: boolean;
  lastHeartbeatAt: string | null;
  lastCloudSyncAt: string | null;
  lastSyncAcceptedCount: number;
  lastSyncDedupedCount: number;
  pendingQueueCount: number;
  coalescedQueueCount: number;
  overflowArchivedCount: number;
  overflowWarning: string | null;
  consecutiveFailures: number;
  backoffSeconds: number;
  nextRetryAt: string | null;
  revoked: boolean;
  lastError: string | null;
}

export interface CloudSyncWorkerDeps {
  queueFilePath: string | null;
  getActivityStats: () => LocalActivityStats;
  getAggregatesForSync: (sinceIso?: string) => { aggregates: LocalActivityAggregate[]; localOnly: boolean };
  isEmergencyStopped: () => boolean;
  getWakeEngine: () => 'openwakeword' | 'porcupine' | 'hotkey' | 'disabled';
  getFreefallAvailable: () => boolean;
  fetchFn?: typeof fetch;
  initialConfig?: Partial<CloudSyncWorkerConfig>;
}

const MAX_QUEUE_ITEMS = 500;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 300_000;
const ALLOWED_CATEGORIES = new Set([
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

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

/**
 * Validates the outbound cloud API URL. Non-loopback endpoints MUST use HTTPS.
 */
export function validateCloudApiUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: false, error: 'Empty cloud API URL.' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return { ok: true, url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
    }
    if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      return { ok: true, url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
    }
    return {
      ok: false,
      error: 'Cloud API URL must use HTTPS for non-loopback hosts (security policy).',
    };
  } catch {
    return { ok: false, error: 'Invalid Cloud API URL.' };
  }
}

function buildQueueItemKey(item: CloudSyncAggregatePayload): string {
  const norm = item.appName.trim().toLowerCase().replace(/\.exe$/i, '');
  const raw = `${norm}|${item.isIdle ? '1' : '0'}|${item.projectId || ''}|${item.startedAt}|${item.endedAt}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

/**
 * Outbound-only HTTPS sync worker for ARC's Windows Local Agent.
 *
 * SECURITY GUARANTEES:
 * - Never embeds or requests the Supabase service-role key.
 * - Uses only a revocable, device-scoped Bearer token (`arcdev_...`).
 * - Requires HTTPS for remote hosts (loopback HTTP allowed strictly for local testing).
 * - Never uploads raw window titles, file paths, screenshots, or keystrokes.
 * - Strictly separates heartbeat consent from activity-upload consent.
 * - Honors `localOnly` and `emergencyStop` at enqueue AND upload boundaries.
 */
export class CloudSyncWorker {
  private readonly deps: CloudSyncWorkerDeps;
  private readonly fetchFn: typeof fetch;
  private config: CloudSyncWorkerConfig;
  private queue: Array<{ key: string; payload: CloudSyncAggregatePayload }> = [];
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightHeartbeat = false;
  private inFlightSync = false;
  private lastHeartbeatAt: string | null = null;
  private lastCloudSyncAt: string | null = null;
  private lastSyncAcceptedCount = 0;
  private lastSyncDedupedCount = 0;
  private consecutiveFailures = 0;
  private coalescedQueueCount = 0;
  private overflowArchivedCount = 0;
  private overflowWarning: string | null = null;
  private nextRetryAtMs = 0;
  private revoked = false;
  private lastError: string | null = null;
  private lastWatermarkIso: string | null = null;

  constructor(deps: CloudSyncWorkerDeps) {
    this.deps = deps;
    this.fetchFn = deps.fetchFn || globalThis.fetch;
    this.config = {
      cloudApiUrl: (deps.initialConfig?.cloudApiUrl ?? process.env.ARC_CLOUD_API_URL ?? '').trim(),
      deviceToken: (deps.initialConfig?.deviceToken ?? process.env.ARC_CLOUD_DEVICE_TOKEN ?? '').trim(),
      heartbeatConsent:
        deps.initialConfig?.heartbeatConsent ??
        process.env.ARC_CLOUD_HEARTBEAT_CONSENT === 'true',
      cloudSyncEnabled:
        deps.initialConfig?.cloudSyncEnabled ??
        process.env.ARC_CLOUD_SYNC_ENABLED === 'true',
      heartbeatIntervalSeconds: Math.max(
        15,
        Math.min(300, deps.initialConfig?.heartbeatIntervalSeconds ?? 45)
      ),
      syncIntervalSeconds: Math.max(
        20,
        Math.min(600, deps.initialConfig?.syncIntervalSeconds ?? 60)
      ),
      agentVersion: deps.initialConfig?.agentVersion || '1.0.0',
    };
    this.loadQueue();
  }

  private loadQueue(): void {
    if (!this.deps.queueFilePath) return;
    const candidates = [this.deps.queueFilePath, `${this.deps.queueFilePath}.bak`];
    for (const file of candidates) {
      try {
        if (!fs.existsSync(file)) continue;
        const raw = fs.readFileSync(file, 'utf8');
        const parsed = JSON.parse(raw) as {
          queue?: Array<{ key: string; payload: CloudSyncAggregatePayload }>;
          lastCloudSyncAt?: string | null;
          lastWatermarkIso?: string | null;
        };
        if (Array.isArray(parsed.queue)) {
          this.queue = parsed.queue.slice(-MAX_QUEUE_ITEMS);
        }
        if (typeof parsed.lastCloudSyncAt === 'string') {
          this.lastCloudSyncAt = parsed.lastCloudSyncAt;
        }
        if (typeof parsed.lastWatermarkIso === 'string') {
          this.lastWatermarkIso = parsed.lastWatermarkIso;
        }
        return;
      } catch {
        // try .bak fallback
      }
    }
  }

  private persistQueue(): void {
    if (!this.deps.queueFilePath) return;
    try {
      const dir = path.dirname(this.deps.queueFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const data = JSON.stringify(
        {
          queue: this.queue.slice(-MAX_QUEUE_ITEMS),
          lastCloudSyncAt: this.lastCloudSyncAt,
          lastWatermarkIso: this.lastWatermarkIso,
        },
        null,
        2
      );
      const tmp = `${this.deps.queueFilePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, data, 'utf8');
      if (fs.existsSync(this.deps.queueFilePath)) {
        fs.copyFileSync(this.deps.queueFilePath, `${this.deps.queueFilePath}.bak`);
      }
      fs.renameSync(tmp, this.deps.queueFilePath);
    } catch {
      // ignore non-fatal queue write errors
    }
  }

  public isConfigured(): boolean {
    if (!this.config.cloudApiUrl || !this.config.deviceToken) return false;
    return validateCloudApiUrl(this.config.cloudApiUrl).ok;
  }

  private getOverflowPath(): string | null {
    return this.deps.queueFilePath
      ? path.join(path.dirname(this.deps.queueFilePath), 'cloud-sync-overflow.json')
      : null;
  }

  private readOverflowItems(): Array<{ key: string; payload: CloudSyncAggregatePayload }> {
    const overflowPath = this.getOverflowPath();
    if (!overflowPath || !fs.existsSync(overflowPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(overflowPath, 'utf8')) as {
        archived?: Array<{ key: string; payload: CloudSyncAggregatePayload }>;
      };
      return Array.isArray(parsed.archived) ? parsed.archived : [];
    } catch {
      return [];
    }
  }

  private writeOverflowItems(items: Array<{ key: string; payload: CloudSyncAggregatePayload }>): void {
    const overflowPath = this.getOverflowPath();
    if (!overflowPath) return;
    if (items.length === 0) {
      try {
        if (fs.existsSync(overflowPath)) fs.unlinkSync(overflowPath);
      } catch {
        // ignore non-fatal unlink error
      }
      return;
    }
    const dir = path.dirname(overflowPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${overflowPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ archived: items }, null, 2), 'utf8');
    fs.renameSync(tmp, overflowPath);
  }

  private archiveOverflowItems(items: Array<{ key: string; payload: CloudSyncAggregatePayload }>): void {
    if (items.length === 0) return;
    try {
      const existing = this.readOverflowItems();
      const seen = new Set(existing.map((e) => e.key));
      const merged = [...existing];
      for (const item of items) {
        if (!seen.has(item.key)) {
          merged.push(item);
          seen.add(item.key);
        }
      }
      this.writeOverflowItems(merged);
      this.overflowArchivedCount = merged.length;
      this.overflowWarning = `Offline queue reached ${MAX_QUEUE_ITEMS} items; ${merged.length} older aggregate(s) archived locally without silent data loss.`;
    } catch {
      this.overflowArchivedCount += items.length;
      this.lastError = `Offline queue reached ${MAX_QUEUE_ITEMS} items; failed to persist overflow archive.`;
    }
  }

  /**
   * Moves archived overflow records back into the active outbound queue (deduped by key)
   * when consent is active and queue capacity is available.
   */
  public recoverArchivedOverflow(): number {
    if (!this.config.cloudSyncEnabled || this.deps.isEmergencyStopped()) return 0;
    if (this.deps.getActivityStats().localOnly) return 0;
    const room = MAX_QUEUE_ITEMS - this.queue.length;
    if (room <= 0) return 0;
    const archived = this.readOverflowItems();
    if (archived.length === 0) {
      this.overflowWarning = null;
      return 0;
    }
    const existingKeys = new Set(this.queue.map((q) => q.key));
    const toRestore = archived.slice(0, room);
    const remaining = archived.slice(room);
    let restored = 0;
    for (const item of toRestore) {
      if (existingKeys.has(item.key)) continue;
      this.queue.push(item);
      existingKeys.add(item.key);
      restored += 1;
    }
    this.writeOverflowItems(remaining);
    if (remaining.length === 0) {
      this.overflowWarning = null;
      this.overflowArchivedCount = 0;
    } else {
      this.overflowArchivedCount = remaining.length;
    }
    if (restored > 0) this.persistQueue();
    return restored;
  }

  private enforceQueueCap(): void {
    if (this.queue.length <= MAX_QUEUE_ITEMS) return;
    // Step 1: Coalesce oldest entries sharing (appName, projectId, category, isIdle, UTC date) — zero duration lost
    const buckets = new Map<string, { key: string; payload: CloudSyncAggregatePayload }>();
    for (const item of this.queue) {
      const p = item.payload;
      const dayKey = p.startedAt.slice(0, 10);
      const norm = p.appName.trim().toLowerCase().replace(/\.exe$/i, '');
      const bKey = `${dayKey}|${norm}|${p.projectId || ''}|${p.category}|${p.isIdle ? '1' : '0'}`;
      const existing = buckets.get(bKey);
      if (!existing) {
        buckets.set(bKey, { key: item.key, payload: { ...p } });
      } else {
        existing.payload.totalSeconds = Math.min(86_400, existing.payload.totalSeconds + p.totalSeconds);
        existing.payload.entryCount += p.entryCount;
        if (Date.parse(p.startedAt) < Date.parse(existing.payload.startedAt)) {
          existing.payload.startedAt = p.startedAt;
        }
        if (Date.parse(p.endedAt) > Date.parse(existing.payload.endedAt)) {
          existing.payload.endedAt = p.endedAt;
        }
        existing.key = buildQueueItemKey(existing.payload);
        this.coalescedQueueCount += 1;
      }
    }
    this.queue = Array.from(buckets.values());

    // Step 2: If still above cap, archive oldest overflow entries instead of silently dropping
    if (this.queue.length > MAX_QUEUE_ITEMS) {
      const excess = this.queue.length - MAX_QUEUE_ITEMS;
      const evicted = this.queue.slice(0, excess);
      this.queue = this.queue.slice(excess);
      this.archiveOverflowItems(evicted);
    }
  }

  public clearOutboundQueue(reason = 'Outbound upload queue cleared (on-device history preserved).'): number {
    const archivedCount = this.readOverflowItems().length;
    const cleared = this.queue.length + archivedCount;
    this.queue = [];
    this.overflowArchivedCount = 0;
    this.overflowWarning = null;
    this.writeOverflowItems([]);
    this.lastError = cleared > 0 ? reason : null;
    this.persistQueue();
    return cleared;
  }

  public configure(patch: Partial<CloudSyncWorkerConfig>): CloudSyncStatus {
    const wasSyncEnabled = this.config.cloudSyncEnabled;
    const tokenChanged =
      typeof patch.deviceToken === 'string' && patch.deviceToken.trim() !== this.config.deviceToken;
    if (typeof patch.cloudApiUrl === 'string') {
      this.config.cloudApiUrl = patch.cloudApiUrl.trim();
    }
    if (typeof patch.deviceToken === 'string') {
      this.config.deviceToken = patch.deviceToken.trim();
    }
    if (typeof patch.heartbeatConsent === 'boolean') {
      this.config.heartbeatConsent = patch.heartbeatConsent;
    }
    if (typeof patch.cloudSyncEnabled === 'boolean') {
      this.config.cloudSyncEnabled = patch.cloudSyncEnabled;
      // Withdrawing cloud upload consent clears BOTH active AND archived outbound queues without touching local history
      if (wasSyncEnabled && !patch.cloudSyncEnabled && (this.queue.length > 0 || this.readOverflowItems().length > 0)) {
        this.clearOutboundQueue(
          'Cloud upload consent withdrawn — active and archived outbound queues cleared (local activity history preserved).'
        );
      }
    }
    if (typeof patch.heartbeatIntervalSeconds === 'number') {
      this.config.heartbeatIntervalSeconds = Math.max(15, Math.min(300, Math.round(patch.heartbeatIntervalSeconds)));
    }
    if (typeof patch.syncIntervalSeconds === 'number') {
      this.config.syncIntervalSeconds = Math.max(20, Math.min(600, Math.round(patch.syncIntervalSeconds)));
    }
    if (tokenChanged) {
      this.revoked = false;
      this.consecutiveFailures = 0;
      this.nextRetryAtMs = 0;
      this.lastError = null;
    }
    return this.getStatus();
  }

  public getStatus(): CloudSyncStatus {
    const remainingBackoffMs = Math.max(0, this.nextRetryAtMs - Date.now());
    const urlCheck = this.config.cloudApiUrl ? validateCloudApiUrl(this.config.cloudApiUrl) : null;
    return {
      configured: this.isConfigured(),
      cloudApiUrl: urlCheck && urlCheck.ok ? urlCheck.url : null,
      heartbeatConsent: this.config.heartbeatConsent,
      cloudSyncEnabled: this.config.cloudSyncEnabled,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastCloudSyncAt: this.lastCloudSyncAt,
      lastSyncAcceptedCount: this.lastSyncAcceptedCount,
      lastSyncDedupedCount: this.lastSyncDedupedCount,
      pendingQueueCount: this.queue.length,
      coalescedQueueCount: this.coalescedQueueCount,
      overflowArchivedCount: this.overflowArchivedCount,
      overflowWarning: this.overflowWarning,
      consecutiveFailures: this.consecutiveFailures,
      backoffSeconds: Math.ceil(remainingBackoffMs / 1000),
      nextRetryAt: remainingBackoffMs > 0 ? new Date(this.nextRetryAtMs).toISOString() : null,
      revoked: this.revoked,
      lastError: this.lastError || (urlCheck && !urlCheck.ok ? urlCheck.error : null),
    };
  }

  private recordFailure(err: string, revoked = false): void {
    if (revoked) {
      this.revoked = true;
      this.lastError = err;
      this.nextRetryAtMs = 0;
      return;
    }
    this.consecutiveFailures += 1;
    const delayMs = Math.min(
      MAX_BACKOFF_MS,
      BASE_BACKOFF_MS * Math.pow(2, Math.max(0, this.consecutiveFailures - 1))
    );
    this.nextRetryAtMs = Date.now() + delayMs;
    this.lastError = err;
  }

  private recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.nextRetryAtMs = 0;
    this.lastError = null;
  }

  /**
   * Collects strictly sanitized aggregate-only records into the persistent offline queue.
   * Never enqueues anything when localOnly or cloudSyncEnabled=false or emergencyStop is active.
   */
  public enqueueFreshAggregates(): number {
    if (!this.config.cloudSyncEnabled || this.deps.isEmergencyStopped()) return 0;
    const { aggregates, localOnly } = this.deps.getAggregatesForSync(this.lastWatermarkIso || undefined);
    if (localOnly) return 0;

    const existingKeys = new Set(this.queue.map((q) => q.key));
    let added = 0;
    for (const agg of aggregates) {
      const totalSeconds = Math.max(0, Math.round(agg.totalSeconds));
      if (totalSeconds <= 0 || !agg.startedAt || !agg.endedAt) continue;
      const category = agg.isIdle
        ? 'idle'
        : agg.category && ALLOWED_CATEGORIES.has(agg.category)
          ? agg.category
          : 'other';
      const payload: CloudSyncAggregatePayload = {
        appName: agg.appName.trim().slice(0, 60),
        totalSeconds: Math.min(86_400, totalSeconds),
        isIdle: Boolean(agg.isIdle),
        startedAt: agg.startedAt,
        endedAt: agg.endedAt,
        entryCount: Math.max(1, Math.round(agg.entryCount || 1)),
        projectId: agg.isIdle ? null : agg.projectId || null,
        category,
        confidence:
          !agg.isIdle && agg.projectId && (agg.confidence === 'high' || agg.confidence === 'medium')
            ? agg.confidence
            : 'none',
      };
      const key = buildQueueItemKey(payload);
      if (existingKeys.has(key)) continue;
      this.queue.push({ key, payload });
      existingKeys.add(key);
      added += 1;
    }
    if (this.queue.length > MAX_QUEUE_ITEMS) {
      this.enforceQueueCap();
    }
    if (added > 0) this.persistQueue();
    return added;
  }

  public async sendHeartbeatNow(): Promise<{ ok: boolean; syncRequested?: boolean; error?: string }> {
    if (!this.isConfigured()) return { ok: false, error: 'Cloud sync not configured.' };
    if (!this.config.heartbeatConsent) return { ok: false, error: 'Heartbeat consent is disabled.' };
    if (this.revoked) return { ok: false, error: this.lastError || 'Device credential has been revoked.' };
    if (this.inFlightHeartbeat) return { ok: false, error: 'Heartbeat already in flight.' };
    if (this.nextRetryAtMs > Date.now()) return { ok: false, error: 'Waiting for retry backoff.' };

    const urlCheck = validateCloudApiUrl(this.config.cloudApiUrl);
    if (!urlCheck.ok) {
      this.lastError = urlCheck.error;
      return { ok: false, error: urlCheck.error };
    }

    this.inFlightHeartbeat = true;
    try {
      const stats = this.deps.getActivityStats();
      const res = await this.fetchFn(`${urlCheck.url}/api/agent/cloud/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.deviceToken}`,
        },
        body: JSON.stringify({
          capture_state: stats.captureState,
          agent_version: this.config.agentVersion,
          pending_sync_count: this.queue.length,
          emergency_stop_active: this.deps.isEmergencyStopped(),
          freefall_available: this.deps.getFreefallAvailable(),
          wake_engine: this.deps.getWakeEngine(),
          local_only: stats.localOnly,
        }),
        signal: AbortSignal.timeout(8_000),
      });

      if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        const msg = body.error || `Device authorization rejected (HTTP ${res.status}).`;
        this.recordFailure(msg, res.status === 403 || /revoked/i.test(msg));
        return { ok: false, error: msg };
      }
      if (!res.ok) {
        this.recordFailure(`Heartbeat failed (HTTP ${res.status}).`);
        return { ok: false, error: this.lastError || 'Heartbeat failed.' };
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        syncRequested?: boolean;
        cloudSyncAllowed?: boolean;
      };
      this.lastHeartbeatAt = new Date().toISOString();
      this.recordSuccess();

      if (data.cloudSyncAllowed === false) {
        this.lastError =
          this.queue.length > 0
            ? 'Cloud upload disabled or Local-Only active — pending outbound items held locally until consent is restored.'
            : null;
      } else if (data.syncRequested && data.cloudSyncAllowed && this.config.cloudSyncEnabled) {
        void this.syncNow();
      }
      return { ok: true, syncRequested: Boolean(data.syncRequested) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud heartbeat network failure.';
      this.recordFailure(`Heartbeat unreachable: ${msg}`);
      return { ok: false, error: this.lastError || msg };
    } finally {
      this.inFlightHeartbeat = false;
    }
  }

  public async syncNow(): Promise<{
    ok: boolean;
    acceptedCount?: number;
    dedupedCount?: number;
    error?: string;
  }> {
    if (!this.isConfigured()) return { ok: false, error: 'Cloud sync not configured.' };
    if (this.revoked) return { ok: false, error: this.lastError || 'Device credential has been revoked.' };
    if (this.deps.isEmergencyStopped()) return { ok: false, error: 'Emergency Stop is active.' };
    if (!this.config.cloudSyncEnabled) return { ok: false, error: 'Cloud activity upload is disabled.' };
    const stats = this.deps.getActivityStats();
    if (stats.localOnly) {
      return { ok: false, error: 'Local-only mode is active; activity upload is blocked.' };
    }
    if (this.inFlightSync) return { ok: false, error: 'Cloud sync already in flight.' };
    if (this.nextRetryAtMs > Date.now()) return { ok: false, error: 'Waiting for retry backoff.' };

    const urlCheck = validateCloudApiUrl(this.config.cloudApiUrl);
    if (!urlCheck.ok) {
      this.lastError = urlCheck.error;
      return { ok: false, error: urlCheck.error };
    }

    this.recoverArchivedOverflow();
    this.enqueueFreshAggregates();
    if (this.queue.length === 0) {
      return { ok: true, acceptedCount: 0, dedupedCount: 0 };
    }

    this.inFlightSync = true;
    const batch = this.queue.slice(0, 100);
    const remainingAfterBatch = Math.max(0, this.queue.length - batch.length);

    try {
      const res = await this.fetchFn(`${urlCheck.url}/api/agent/cloud/activity-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.deviceToken}`,
        },
        body: JSON.stringify({
          aggregates: batch.map((b) => b.payload),
          pending_remaining: remainingAfterBatch,
        }),
        signal: AbortSignal.timeout(12_000),
      });

      if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        const msg = body.error || `Cloud sync rejected (HTTP ${res.status}).`;
        const isRevoked = /revoked/i.test(msg);
        this.recordFailure(msg, isRevoked);
        return { ok: false, error: msg };
      }
      if (!res.ok) {
        this.recordFailure(`Cloud sync failed (HTTP ${res.status}).`);
        return { ok: false, error: this.lastError || 'Cloud sync failed.' };
      }

      const data = (await res.json().catch(() => ({}))) as {
        acceptedCount?: number;
        dedupedCount?: number;
        lastCloudSyncAt?: string;
      };
      const sentKeys = new Set(batch.map((b) => b.key));
      this.queue = this.queue.filter((item) => !sentKeys.has(item.key));

      let maxEndMs = this.lastWatermarkIso ? Date.parse(this.lastWatermarkIso) : 0;
      for (const b of batch) {
        const ms = Date.parse(b.payload.endedAt);
        if (Number.isFinite(ms) && ms > maxEndMs) maxEndMs = ms;
      }
      if (maxEndMs > 0) this.lastWatermarkIso = new Date(maxEndMs).toISOString();
      this.lastCloudSyncAt = data.lastCloudSyncAt || new Date().toISOString();
      this.lastSyncAcceptedCount = data.acceptedCount ?? 0;
      this.lastSyncDedupedCount = data.dedupedCount ?? 0;
      this.persistQueue();
      this.recordSuccess();
      return {
        ok: true,
        acceptedCount: this.lastSyncAcceptedCount,
        dedupedCount: this.lastSyncDedupedCount,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud sync network failure.';
      this.recordFailure(`Cloud sync unreachable (queued offline): ${msg}`);
      return { ok: false, error: this.lastError || msg };
    } finally {
      this.inFlightSync = false;
    }
  }

  public start(): void {
    this.stop();
    if (!this.isConfigured()) return;
    if (this.config.heartbeatConsent) {
      void this.sendHeartbeatNow();
      this.heartbeatTimer = setInterval(() => {
        void this.sendHeartbeatNow();
      }, this.config.heartbeatIntervalSeconds * 1000);
      this.heartbeatTimer.unref?.();
    }
    this.syncTimer = setInterval(() => {
      if (this.config.cloudSyncEnabled) {
        void this.syncNow();
      }
    }, this.config.syncIntervalSeconds * 1000);
    this.syncTimer.unref?.();
  }

  public stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.persistQueue();
  }
}
