import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isSupabaseConfigured } from '@/lib/config';
import {
  buildServiceRoleClientOptions,
  withExclusiveFileLock,
} from '@/lib/integrations/token-vault';

if (typeof window !== 'undefined') {
  throw new Error('push-rate-limit is strictly server-only.');
}

export type PushRateLimitAction = 'push_test' | 'push_subscribe';

export interface PushRateLimitPolicy {
  shortWindowSeconds: number;
  shortLimit: number;
  longWindowSeconds: number | null;
  longLimit: number | null;
}

export const PUSH_RATE_LIMIT_POLICIES: Record<PushRateLimitAction, PushRateLimitPolicy> = {
  push_test: {
    shortWindowSeconds: 600, // 10 minutes
    shortLimit: 3,
    longWindowSeconds: 86_400, // 24 hours / 1 day
    longLimit: 10,
  },
  push_subscribe: {
    shortWindowSeconds: 600, // 10 minutes
    shortLimit: 5,
    longWindowSeconds: null,
    longLimit: null,
  },
};

export interface PushRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  limitScope: 'short_window' | 'daily_window' | null;
  shortRemaining: number;
  longRemaining: number | null;
}

export interface PushRateLimitOptions {
  localRateLimitsFile?: string;
}

interface LocalRateLimitEntry {
  user_id: string;
  action: PushRateLimitAction;
  recent_timestamps: string[];
  updated_at: string;
}

interface LocalRateLimitFile {
  version: number;
  entries: LocalRateLimitEntry[];
}

// Serializes async operations inside the current Node isolate so local
// Windows lockfile polling never collides across Promise.all() calls;
// cross-process mutual exclusion is enforced on disk via withExclusiveFileLock.
let localRateLimitQueue: Promise<void> = Promise.resolve();

function withLocalRateLimitQueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = localRateLimitQueue.then(fn, fn);
  localRateLimitQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function resolveDefaultRateLimitsFile(): string {
  const dir = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
  return path.join(dir, 'push-rate-limits.json');
}

function shouldUseSupabaseRateLimit(opts?: PushRateLimitOptions): boolean {
  if (opts?.localRateLimitsFile) return false;
  return isSupabaseConfigured();
}

function createServiceRoleRateLimitClient() {
  const sb = getSupabasePublicConfig();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!sb.configured || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is required on the server for push rate limiting.'
    );
  }
  return createClient(sb.url, serviceRoleKey, buildServiceRoleClientOptions(serviceRoleKey));
}

async function hardenRateLimitFilePermissions(filePath: string): Promise<void> {
  const dir = path.dirname(filePath);
  if (process.platform === 'win32') {
    const username = process.env.USERNAME || process.env.USER;
    if (username) {
      await new Promise<void>((resolve) => {
        execFile(
          'icacls',
          [filePath, '/inheritance:r', '/grant:r', `${username}:(R,W)`],
          { timeout: 1500 },
          () => resolve()
        );
      });
    }
    return;
  }

  await fs.chmod(dir, 0o700).catch(() => {});
  await fs.chmod(filePath, 0o600).catch(() => {});
}

async function readLocalRateLimitFile(filePath: string): Promise<LocalRateLimitFile> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalRateLimitFile>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { version: 1, entries: [] };
  }
}

async function writeLocalRateLimitFile(
  filePath: string,
  data: LocalRateLimitFile
): Promise<void> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmpFile = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(/*turbopackIgnore: true*/ tmpFile, payload, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(/*turbopackIgnore: true*/ tmpFile, /*turbopackIgnore: true*/ filePath);
  } catch {
    await fs.writeFile(/*turbopackIgnore: true*/ filePath, payload, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.unlink(/*turbopackIgnore: true*/ tmpFile).catch(() => {});
  }
  await hardenRateLimitFilePermissions(filePath);
}

/**
 * Atomically checks and records a rate-limited push API request for `userId`.
 * Rejected attempts do NOT append timestamps or extend reset windows.
 */
export async function consumePushRateLimit(
  params: {
    userId: string;
    action: PushRateLimitAction;
    nowMs?: number;
  },
  opts?: PushRateLimitOptions
): Promise<PushRateLimitResult> {
  const uid = (params.userId || '').trim();
  if (!uid) {
    throw new Error('Authenticated userId is required for push rate limiting.');
  }

  const policy = PUSH_RATE_LIMIT_POLICIES[params.action];
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (shouldUseSupabaseRateLimit(opts)) {
    const admin = createServiceRoleRateLimitClient();
    const { data, error } = await admin.rpc('consume_push_rate_limit', {
      p_user_id: uid,
      p_action: params.action,
      p_short_window_seconds: policy.shortWindowSeconds,
      p_short_limit: policy.shortLimit,
      p_long_window_seconds: policy.longWindowSeconds,
      p_long_limit: policy.longLimit,
      p_now: nowIso,
    });

    if (error || !data || typeof data !== 'object') {
      throw new Error('Push rate limiter unavailable.');
    }

    const row = data as {
      allowed?: unknown;
      retry_after_seconds?: unknown;
      limit_scope?: unknown;
      short_remaining?: unknown;
      long_remaining?: unknown;
    };

    if (typeof row.allowed !== 'boolean') {
      throw new Error('Invalid push rate limiter response.');
    }

    return {
      allowed: row.allowed,
      retryAfterSeconds:
        typeof row.retry_after_seconds === 'number' && Number.isFinite(row.retry_after_seconds)
          ? Math.max(0, Math.ceil(row.retry_after_seconds))
          : row.allowed
            ? 0
            : policy.shortWindowSeconds,
      limitScope:
        row.limit_scope === 'short_window' || row.limit_scope === 'daily_window'
          ? row.limit_scope
          : null,
      shortRemaining:
        typeof row.short_remaining === 'number' && Number.isFinite(row.short_remaining)
          ? Math.max(0, Math.floor(row.short_remaining))
          : 0,
      longRemaining:
        typeof row.long_remaining === 'number' && Number.isFinite(row.long_remaining)
          ? Math.max(0, Math.floor(row.long_remaining))
          : null,
    };
  }

  const filePath = opts?.localRateLimitsFile || resolveDefaultRateLimitsFile();

  return withLocalRateLimitQueue(() =>
    withExclusiveFileLock(filePath, async () => {
      const store = await readLocalRateLimitFile(filePath);
      const retentionSeconds = Math.max(
        policy.shortWindowSeconds,
        policy.longWindowSeconds ?? 0
      );
      const retentionCutoffMs = nowMs - retentionSeconds * 1000;
      const shortCutoffMs = nowMs - policy.shortWindowSeconds * 1000;

      const idx = store.entries.findIndex(
        (e) => e.user_id === uid && e.action === params.action
      );
      const existingTimestamps =
        idx >= 0 && Array.isArray(store.entries[idx].recent_timestamps)
          ? store.entries[idx].recent_timestamps
          : [];

      const prunedMs = existingTimestamps
        .map((ts) => Date.parse(ts))
        .filter((ms) => Number.isFinite(ms) && ms > retentionCutoffMs)
        .sort((a, b) => a - b);

      const shortEventsMs = prunedMs.filter((ms) => ms > shortCutoffMs);
      if (shortEventsMs.length >= policy.shortLimit) {
        const blockingIdx = shortEventsMs.length - policy.shortLimit;
        const blockingMs = shortEventsMs[blockingIdx];
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((blockingMs + policy.shortWindowSeconds * 1000 - nowMs) / 1000)
        );

        if (idx >= 0 && prunedMs.length !== existingTimestamps.length) {
          store.entries[idx] = {
            user_id: uid,
            action: params.action,
            recent_timestamps: prunedMs.map((ms) => new Date(ms).toISOString()),
            updated_at: nowIso,
          };
          await writeLocalRateLimitFile(filePath, store);
        }

        return {
          allowed: false,
          retryAfterSeconds,
          limitScope: 'short_window',
          shortRemaining: 0,
          longRemaining:
            policy.longLimit === null
              ? null
              : Math.max(0, policy.longLimit - prunedMs.length),
        };
      }

      let longEventsMs: number[] = [];
      if (policy.longWindowSeconds !== null && policy.longLimit !== null) {
        const longCutoffMs = nowMs - policy.longWindowSeconds * 1000;
        longEventsMs = prunedMs.filter((ms) => ms > longCutoffMs);

        if (longEventsMs.length >= policy.longLimit) {
          const blockingIdx = longEventsMs.length - policy.longLimit;
          const blockingMs = longEventsMs[blockingIdx];
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((blockingMs + policy.longWindowSeconds * 1000 - nowMs) / 1000)
          );

          if (idx >= 0 && prunedMs.length !== existingTimestamps.length) {
            store.entries[idx] = {
              user_id: uid,
              action: params.action,
              recent_timestamps: prunedMs.map((ms) => new Date(ms).toISOString()),
              updated_at: nowIso,
            };
            await writeLocalRateLimitFile(filePath, store);
          }

          return {
            allowed: false,
            retryAfterSeconds,
            limitScope: 'daily_window',
            shortRemaining: Math.max(0, policy.shortLimit - shortEventsMs.length),
            longRemaining: 0,
          };
        }
      }

      const nextTimestamps = [
        ...prunedMs.map((ms) => new Date(ms).toISOString()),
        nowIso,
      ];

      const nextEntry: LocalRateLimitEntry = {
        user_id: uid,
        action: params.action,
        recent_timestamps: nextTimestamps,
        updated_at: nowIso,
      };

      if (idx >= 0) {
        store.entries[idx] = nextEntry;
      } else {
        store.entries.push(nextEntry);
      }

      await writeLocalRateLimitFile(filePath, store);

      return {
        allowed: true,
        retryAfterSeconds: 0,
        limitScope: null,
        shortRemaining: Math.max(0, policy.shortLimit - shortEventsMs.length - 1),
        longRemaining:
          policy.longLimit === null
            ? null
            : Math.max(0, policy.longLimit - longEventsMs.length - 1),
      };
    })
  );
}
