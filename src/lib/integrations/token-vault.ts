import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  getSupabasePublicConfig,
  isSupabaseConfigured,
  resolveSupabaseServiceRoleKey,
} from '@/lib/config';
import {
  decryptRefreshToken,
  encryptRefreshToken,
  loadIntegrationKeyringFromEnv,
  type EncryptedTokenEnvelope,
} from '@/lib/integrations/token-crypto';

if (typeof window !== 'undefined') {
  throw new Error('token-vault is strictly server-only.');
}

const DEFAULT_DATA_DIR = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
const DEFAULT_SECRETS_FILE = path.join(DEFAULT_DATA_DIR, 'integration-secrets.json');
const DEFAULT_NONCES_FILE = path.join(DEFAULT_DATA_DIR, 'integration-oauth-nonces.json');

interface ConsumedNonceRecord {
  nonce: string;
  user_id: string;
  expires_at: string;
  consumed_at: string | null;
}

interface LocalNonceFile {
  version: number;
  nonces: ConsumedNonceRecord[];
}

interface LocalSecretRecord extends EncryptedTokenEnvelope {
  user_id: string;
  connection_id: string;
  token_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LocalSecretFile {
  version: number;
  secrets: LocalSecretRecord[];
}

export interface TokenVaultOptions {
  localSecretsFile?: string;
  localNoncesFile?: string;
}

let localVaultLock: Promise<void> = Promise.resolve();

function withLocalVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = localVaultLock.then(fn, fn);
  localVaultLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Builds isolated Supabase client options for `token-vault.ts`.
 * Explicitly sets `Authorization` and `apikey` to `serviceRoleKey` and disables
 * cookie/session persistence so a user's `Authorization` header can never bleed in.
 */
export function buildServiceRoleClientOptions(serviceRoleKey: string) {
  return {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    },
  };
}

/**
 * Isolated service-role client used ONLY inside token-vault.ts to access
 * server-only tables (`integration_secrets`, `integration_oauth_nonces`).
 * Never exported outside this module.
 */
function createServiceRoleVaultClient() {
  const sb = getSupabasePublicConfig();
  const serviceRoleKey = resolveSupabaseServiceRoleKey();
  if (!sb.configured || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is required on the server to access the encrypted integration token vault (must be a secret/service_role key, not sb_publishable_).'
    );
  }
  return createClient(sb.url, serviceRoleKey, buildServiceRoleClientOptions(serviceRoleKey));
}

async function hardenSecretFilePermissions(filePath: string): Promise<void> {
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

async function readLocalSecretsFile(filePath: string): Promise<LocalSecretFile> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalSecretFile>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      secrets: Array.isArray(parsed.secrets) ? parsed.secrets : [],
    };
  } catch {
    return { version: 1, secrets: [] };
  }
}

async function writeLocalSecretsFile(filePath: string, data: LocalSecretFile): Promise<void> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmpFile = `${filePath}.tmp`;
  try {
    await fs.writeFile(/*turbopackIgnore: true*/ tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(/*turbopackIgnore: true*/ tmpFile, /*turbopackIgnore: true*/ filePath);
  } catch {
    await fs.writeFile(/*turbopackIgnore: true*/ filePath, payload, { encoding: 'utf8', mode: 0o600 });
    await fs.unlink(/*turbopackIgnore: true*/ tmpFile).catch(() => {});
  }
  await hardenSecretFilePermissions(filePath);
}

function shouldUseSupabaseVault(opts?: TokenVaultOptions): boolean {
  if (opts?.localSecretsFile || opts?.localNoncesFile) return false;
  return isSupabaseConfigured();
}

export async function saveRefreshTokenSecret(
  params: {
    userId: string;
    connectionId: string;
    refreshToken: string;
    tokenExpiresAt?: string | null;
  },
  opts?: TokenVaultOptions
): Promise<{ keyVersion: number }> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  if (!params.userId.trim() || !params.connectionId.trim()) {
    throw new Error('Explicit userId and connectionId are required.');
  }

  // Fails closed if ARC_INTEGRATION_ENCRYPTION_KEY is missing or malformed
  const keyring = loadIntegrationKeyringFromEnv();
  const envelope = encryptRefreshToken(
    params.refreshToken,
    { userId: params.userId, connectionId: params.connectionId },
    keyring
  );

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    const { error } = await admin.from('integration_secrets').upsert(
      {
        connection_id: params.connectionId,
        user_id: params.userId,
        refresh_token_ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        auth_tag: envelope.authTag,
        key_version: envelope.keyVersion,
        token_expires_at: params.tokenExpiresAt ?? null,
      },
      { onConflict: 'connection_id' }
    );
    if (error) {
      throw new Error(`Token vault save failed: ${error.message}`);
    }
    return { keyVersion: envelope.keyVersion };
  }

  const filePath = opts?.localSecretsFile || DEFAULT_SECRETS_FILE;
  await withLocalVaultLock(async () => {
    const store = await readLocalSecretsFile(filePath);
    const conflict = store.secrets.find(
      (s) => s.connection_id === params.connectionId && s.user_id !== params.userId
    );
    if (conflict) {
      throw new Error('Connection ownership mismatch: secret belongs to a different user.');
    }
    const now = new Date().toISOString();
    const idx = store.secrets.findIndex(
      (s) => s.user_id === params.userId && s.connection_id === params.connectionId
    );
    const nextRow: LocalSecretRecord = {
      user_id: params.userId,
      connection_id: params.connectionId,
      ...envelope,
      token_expires_at: params.tokenExpiresAt ?? null,
      created_at: idx >= 0 ? store.secrets[idx].created_at : now,
      updated_at: now,
    };
    if (idx >= 0) {
      store.secrets[idx] = nextRow;
    } else {
      store.secrets.push(nextRow);
    }
    await writeLocalSecretsFile(filePath, store);
  });

  return { keyVersion: envelope.keyVersion };
}

export async function getRefreshTokenSecret(
  params: { userId: string; connectionId: string },
  opts?: TokenVaultOptions
): Promise<{ refreshToken: string; tokenExpiresAt: string | null; keyVersion: number } | null> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  if (!params.userId.trim() || !params.connectionId.trim()) {
    throw new Error('Explicit userId and connectionId are required.');
  }

  const keyring = loadIntegrationKeyringFromEnv();

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    const { data, error } = await admin
      .from('integration_secrets')
      .select(
        'user_id, connection_id, refresh_token_ciphertext, iv, auth_tag, key_version, token_expires_at'
      )
      .eq('user_id', params.userId)
      .eq('connection_id', params.connectionId)
      .maybeSingle();

    if (error) {
      throw new Error(`Token vault read failed: ${error.message}`);
    }
    if (!data || data.user_id !== params.userId) return null;

    const refreshToken = decryptRefreshToken(
      {
        ciphertext: data.refresh_token_ciphertext,
        iv: data.iv,
        authTag: data.auth_tag,
        keyVersion: data.key_version,
      },
      { userId: params.userId, connectionId: params.connectionId },
      keyring
    );

    if (data.key_version !== keyring.currentVersion) {
      await saveRefreshTokenSecret(
        {
          userId: params.userId,
          connectionId: params.connectionId,
          refreshToken,
          tokenExpiresAt: data.token_expires_at,
        },
        opts
      );
    }

    return {
      refreshToken,
      tokenExpiresAt: data.token_expires_at ?? null,
      keyVersion: keyring.currentVersion,
    };
  }

  const filePath = opts?.localSecretsFile || DEFAULT_SECRETS_FILE;
  const store = await readLocalSecretsFile(filePath);
  const record = store.secrets.find(
    (s) => s.user_id === params.userId && s.connection_id === params.connectionId
  );
  if (!record) return null;

  const refreshToken = decryptRefreshToken(
    {
      ciphertext: record.ciphertext,
      iv: record.iv,
      authTag: record.authTag,
      keyVersion: record.keyVersion,
    },
    { userId: params.userId, connectionId: params.connectionId },
    keyring
  );

  if (record.keyVersion !== keyring.currentVersion) {
    await saveRefreshTokenSecret(
      {
        userId: params.userId,
        connectionId: params.connectionId,
        refreshToken,
        tokenExpiresAt: record.token_expires_at,
      },
      opts
    );
  }

  return {
    refreshToken,
    tokenExpiresAt: record.token_expires_at,
    keyVersion: keyring.currentVersion,
  };
}

export async function hasRefreshTokenSecret(
  params: { userId: string; connectionId: string },
  opts?: TokenVaultOptions
): Promise<boolean> {
  const res = await getRefreshTokenSecret(params, opts);
  return Boolean(res?.refreshToken);
}

export async function deleteRefreshTokenSecret(
  params: { userId: string; connectionId: string },
  opts?: TokenVaultOptions
): Promise<boolean> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  if (!params.userId.trim() || !params.connectionId.trim()) {
    throw new Error('Explicit userId and connectionId are required.');
  }

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    const { error, count } = await admin
      .from('integration_secrets')
      .delete({ count: 'exact' })
      .eq('user_id', params.userId)
      .eq('connection_id', params.connectionId);
    if (error) {
      throw new Error(`Token vault delete failed: ${error.message}`);
    }
    return (count ?? 0) > 0;
  }

  const filePath = opts?.localSecretsFile || DEFAULT_SECRETS_FILE;
  return withLocalVaultLock(async () => {
    const store = await readLocalSecretsFile(filePath);
    const before = store.secrets.length;
    store.secrets = store.secrets.filter(
      (s) => !(s.user_id === params.userId && s.connection_id === params.connectionId)
    );
    if (store.secrets.length === before) return false;
    await writeLocalSecretsFile(filePath, store);
    return true;
  });
}

async function readLocalNoncesFile(filePath: string): Promise<LocalNonceFile> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalNonceFile>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      nonces: Array.isArray(parsed.nonces) ? parsed.nonces : [],
    };
  } catch {
    return { version: 1, nonces: [] };
  }
}

export interface ExclusiveLockOptions {
  leaseMs?: number;
  heartbeatIntervalMs?: number;
  acquireTimeoutMs?: number;
}

interface ExclusiveLockMetadata {
  ownerId: string;
  pid: number;
  acquiredAtMs: number;
  heartbeatAtMs: number;
  leaseMs: number;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string }).code;
    // EPERM means process exists but belongs to another OS user; ESRCH means no such PID
    return code === 'EPERM';
  }
}

async function readLockMetadata(
  lockPath: string
): Promise<{ meta: ExclusiveLockMetadata | null; mtimeMs: number } | null> {
  try {
    const [st, raw] = await Promise.all([
      fs.stat(/*turbopackIgnore: true*/ lockPath),
      fs.readFile(/*turbopackIgnore: true*/ lockPath, 'utf8'),
    ]);
    let meta: ExclusiveLockMetadata | null = null;
    if (raw.trim().startsWith('{')) {
      const parsed = JSON.parse(raw) as Partial<ExclusiveLockMetadata>;
      if (
        typeof parsed.ownerId === 'string' &&
        typeof parsed.pid === 'number' &&
        typeof parsed.heartbeatAtMs === 'number' &&
        typeof parsed.leaseMs === 'number'
      ) {
        meta = parsed as ExclusiveLockMetadata;
      }
    }
    return { meta, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

async function safeReclaimStaleLock(lockPath: string, expectedOwnerId?: string): Promise<boolean> {
  const reclaimPath = `${lockPath}.reclaiming.${process.pid}.${crypto.randomUUID()}`;
  try {
    // Atomic directory rename ensures at most one competing waiter wins the reclaim race
    await fs.rename(/*turbopackIgnore: true*/ lockPath, /*turbopackIgnore: true*/ reclaimPath);
  } catch {
    return false;
  }

  try {
    if (expectedOwnerId) {
      const raw = await fs.readFile(/*turbopackIgnore: true*/ reclaimPath, 'utf8').catch(() => '');
      const parsed = raw.trim().startsWith('{')
        ? (JSON.parse(raw) as Partial<ExclusiveLockMetadata>)
        : null;
      // Defensive check: if a live brand-new lock was somehow racing, restore it untouched
      if (parsed?.ownerId && parsed.ownerId !== expectedOwnerId) {
        await fs.rename(/*turbopackIgnore: true*/ reclaimPath, /*turbopackIgnore: true*/ lockPath).catch(
          () => {}
        );
        return false;
      }
    }
    await fs.unlink(/*turbopackIgnore: true*/ reclaimPath).catch(() => {});
    return true;
  } catch {
    await fs.unlink(/*turbopackIgnore: true*/ reclaimPath).catch(() => {});
    return false;
  }
}

/**
 * OS-atomic exclusive file lock with active lease heartbeat & dead-owner detection:
 * - Active slow holders renew `mtimeMs` via heartbeat and are NEVER reclaimed while alive.
 * - Dead PIDs (`ESRCH`) or expired abandoned leases reclaim safely via atomic rename.
 * - Releases lock on completion or exception ONLY if still owned by `ownerId`.
 */
export async function withExclusiveFileLock<T>(
  targetFilePath: string,
  fn: () => Promise<T>,
  options: ExclusiveLockOptions = {}
): Promise<T> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(targetFilePath), { recursive: true });
  const lockPath = `${targetFilePath}.lock`;
  const leaseMs = Math.max(300, options.leaseMs ?? 5000);
  const heartbeatIntervalMs = Math.max(
    100,
    options.heartbeatIntervalMs ?? Math.floor(leaseMs / 3)
  );
  const acquireTimeoutMs = Math.max(leaseMs, options.acquireTimeoutMs ?? 20_000);
  const deadline = Date.now() + acquireTimeoutMs;
  const ownerId = `${process.pid}:${crypto.randomUUID()}`;

  while (Date.now() <= deadline) {
    try {
      const handle = await fs.open(/*turbopackIgnore: true*/ lockPath, 'wx');
      const now = Date.now();
      const metadata: ExclusiveLockMetadata = {
        ownerId,
        pid: process.pid,
        acquiredAtMs: now,
        heartbeatAtMs: now,
        leaseMs,
      };
      try {
        await handle.writeFile(JSON.stringify(metadata), 'utf8');
      } finally {
        await handle.close().catch(() => {});
      }

      const heartbeatTimer = setInterval(() => {
        void (async () => {
          const current = await readLockMetadata(lockPath);
          if (current?.meta?.ownerId === ownerId) {
            const stamp = new Date();
            await fs.utimes(/*turbopackIgnore: true*/ lockPath, stamp, stamp).catch(() => {});
          }
        })();
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();

      try {
        return await fn();
      } finally {
        clearInterval(heartbeatTimer);
        const current = await readLockMetadata(lockPath);
        if (!current?.meta || current.meta.ownerId === ownerId) {
          await fs.unlink(/*turbopackIgnore: true*/ lockPath).catch(() => {});
        }
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== 'EEXIST') throw err;

      const snapshot = await readLockMetadata(lockPath);
      if (snapshot) {
        const { meta, mtimeMs } = snapshot;
        const now = Date.now();

        if (!meta) {
          // Brand-new empty/initializing lockfile: wait unless older than leaseMs
          if (now - mtimeMs > leaseMs) {
            await safeReclaimStaleLock(lockPath);
            continue;
          }
        } else {
          const effectiveLease = Math.max(300, meta.leaseMs || leaseMs);
          const lastActivityMs = Math.max(mtimeMs, meta.heartbeatAtMs || 0);
          const ownerAlive = isProcessAlive(meta.pid);

          // Dead process owner -> safe immediate stale reclaim
          if (!ownerAlive) {
            await safeReclaimStaleLock(lockPath, meta.ownerId);
            continue;
          }

          // Live owner ONLY reclaimed if heartbeat itself stalled past 2x lease (hung deadlock)
          if (now - lastActivityMs > effectiveLease * 2) {
            await safeReclaimStaleLock(lockPath, meta.ownerId);
            continue;
          }
        }
      }

      await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 15)));
    }
  }

  throw new Error('Timed out waiting for exclusive OAuth nonce lock.');
}

async function writeLocalNoncesAtomic(filePath: string, data: LocalNonceFile): Promise<void> {
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(/*turbopackIgnore: true*/ tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(/*turbopackIgnore: true*/ tmpFile, /*turbopackIgnore: true*/ filePath);
  } catch {
    await fs.writeFile(/*turbopackIgnore: true*/ filePath, payload, { encoding: 'utf8', mode: 0o600 });
    await fs.unlink(/*turbopackIgnore: true*/ tmpFile).catch(() => {});
  }
  await hardenSecretFilePermissions(filePath);
}

function parseNonceExpiryMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isNonceExpired(value: unknown, nowMs: number): boolean {
  const parsed = parseNonceExpiryMs(value);
  return parsed === null || parsed <= nowMs;
}

function sortByExpiryAsc(a: ConsumedNonceRecord, b: ConsumedNonceRecord): number {
  return (parseNonceExpiryMs(a.expires_at) ?? 0) - (parseNonceExpiryMs(b.expires_at) ?? 0);
}

/**
 * Bounded opportunistic cleanup of expired OAuth nonce records.
 * - Never deletes unexpired nonces.
 * - Deletes at most `limit` oldest expired records per pass to bound DB/IO load.
 */
export async function cleanupExpiredOAuthNonces(
  params: { nowMs?: number; limit?: number } = {},
  opts?: TokenVaultOptions
): Promise<number> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  const nowMs = params.nowMs ?? Date.now();
  const safeLimit = Math.max(1, Math.min(500, Math.floor(params.limit ?? 100)));
  const nowIso = new Date(nowMs).toISOString();

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    const { data, error } = await admin
      .from('integration_oauth_nonces')
      .select('nonce')
      .lt('expires_at', nowIso)
      .order('expires_at', { ascending: true })
      .limit(safeLimit);

    if (error || !data || data.length === 0) return 0;
    const expiredBatch = data.map((r) => String(r.nonce));
    const { count, error: delErr } = await admin
      .from('integration_oauth_nonces')
      .delete({ count: 'exact' })
      .in('nonce', expiredBatch)
      .lt('expires_at', nowIso);

    if (delErr) return 0;
    return count ?? expiredBatch.length;
  }

  const filePath = opts?.localNoncesFile || DEFAULT_NONCES_FILE;
  return withLocalVaultLock(() =>
    withExclusiveFileLock(filePath, async () => {
      const store = await readLocalNoncesFile(filePath);
      const active: ConsumedNonceRecord[] = [];
      const expired: ConsumedNonceRecord[] = [];
      for (const rec of store.nonces) {
        if (isNonceExpired(rec.expires_at, nowMs)) {
          expired.push(rec);
        } else {
          active.push(rec);
        }
      }
      if (expired.length === 0) return 0;

      expired.sort(sortByExpiryAsc);
      const toDrop = Math.min(safeLimit, expired.length);
      const retainedExpired = expired.slice(toDrop);
      await writeLocalNoncesAtomic(filePath, {
        version: 1,
        nonces: [...active, ...retainedExpired],
      });
      return toDrop;
    })
  );
}

/**
 * Issues a new OAuth nonce in an UNCONSUMED state (`consumed_at = null`).
 * Must succeed before redirecting the user to Google OAuth consent.
 */
export async function issueOAuthNonce(
  params: {
    nonce: string;
    userId: string;
    expiresAtMs: number;
    nowMs?: number;
    cleanupLimit?: number;
  },
  opts?: TokenVaultOptions
): Promise<{ ok: true }> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  const nowMs = params.nowMs ?? Date.now();
  if (!params.nonce.trim() || !params.userId.trim()) {
    throw new Error('Non-empty nonce and userId are required to issue OAuth nonce.');
  }
  if (params.expiresAtMs <= nowMs) {
    throw new Error('Cannot issue an already-expired OAuth nonce.');
  }

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    await cleanupExpiredOAuthNonces({ nowMs, limit: params.cleanupLimit ?? 100 }, opts).catch(
      () => {}
    );

    const { error } = await admin.from('integration_oauth_nonces').insert({
      nonce: params.nonce,
      user_id: params.userId,
      expires_at: new Date(params.expiresAtMs).toISOString(),
      consumed_at: null,
    });
    if (error) {
      throw new Error(`OAuth nonce issuance failed: ${error.message}`);
    }
    return { ok: true };
  }

  const filePath = opts?.localNoncesFile || DEFAULT_NONCES_FILE;
  const safeLimit = Math.max(1, Math.min(500, Math.floor(params.cleanupLimit ?? 100)));

  return withLocalVaultLock(() =>
    withExclusiveFileLock(filePath, async () => {
      const store = await readLocalNoncesFile(filePath);
      const activeNonces: ConsumedNonceRecord[] = [];
      const expiredNonces: ConsumedNonceRecord[] = [];
      for (const n of store.nonces) {
        if (isNonceExpired(n.expires_at, nowMs)) {
          expiredNonces.push(n);
        } else {
          activeNonces.push(n);
        }
      }

      expiredNonces.sort(sortByExpiryAsc);
      const keptExpired = expiredNonces.slice(Math.min(safeLimit, expiredNonces.length));

      const retainedNonces = [...activeNonces, ...keptExpired];
      if (retainedNonces.some((n) => n.nonce === params.nonce)) {
        throw new Error('Duplicate OAuth nonce issued.');
      }

      activeNonces.push({
        nonce: params.nonce,
        user_id: params.userId,
        expires_at: new Date(params.expiresAtMs).toISOString(),
        consumed_at: null,
      });

      await writeLocalNoncesAtomic(filePath, {
        version: 1,
        nonces: [...activeNonces, ...keptExpired],
      });
      return { ok: true } as const;
    })
  );
}

/**
 * Atomic cross-instance & cross-process single-use OAuth nonce consumption.
 * - Supabase Mode: `UPDATE ... SET consumed_at = now WHERE nonce = $1 AND user_id = $2
 *   AND consumed_at IS NULL AND expires_at > now RETURNING nonce`.
 * - Local Private Mode: OS-atomic lockfile (`wx`) verifying unconsumed (`consumed_at === null`),
 *   matching `user_id`, and unexpired (`expires_at > now`), setting `consumed_at` once.
 */
export async function consumeOAuthNonceOnce(
  params: {
    nonce: string;
    userId: string;
    nowMs?: number;
    cleanupLimit?: number;
  },
  opts?: TokenVaultOptions
): Promise<
  | { ok: true; consumedAt: string }
  | { ok: false; errorCode: 'nonce_replayed' | 'expired_state' | 'user_mismatch' | 'nonce_missing' }
> {
  if (typeof window !== 'undefined') {
    throw new Error('token-vault is strictly server-only.');
  }
  const nowMs = params.nowMs ?? Date.now();
  if (!params.nonce.trim() || !params.userId.trim()) {
    return { ok: false, errorCode: 'nonce_missing' };
  }

  if (shouldUseSupabaseVault(opts)) {
    const admin = createServiceRoleVaultClient();
    const nowIso = new Date(nowMs).toISOString();

    const { data, error } = await admin
      .from('integration_oauth_nonces')
      .update({ consumed_at: nowIso })
      .eq('nonce', params.nonce)
      .eq('user_id', params.userId)
      .is('consumed_at', null)
      .gt('expires_at', nowIso)
      .select('nonce, consumed_at')
      .maybeSingle();

    if (error) {
      throw new Error(`OAuth nonce consumption failed: ${error.message}`);
    }

    if (data?.consumed_at) {
      await cleanupExpiredOAuthNonces({ nowMs, limit: params.cleanupLimit ?? 100 }, opts).catch(
        () => {}
      );
      return { ok: true, consumedAt: String(data.consumed_at) };
    }

    // Atomic conditional UPDATE matched zero rows: inspect reason read-only without mutating
    const { data: existing, error: lookupError } = await admin
      .from('integration_oauth_nonces')
      .select('user_id, expires_at, consumed_at')
      .eq('nonce', params.nonce)
      .maybeSingle();

    if (lookupError) {
      throw new Error(`OAuth nonce classification failed: ${lookupError.message}`);
    }

    if (!existing) return { ok: false, errorCode: 'nonce_missing' };
    if (existing.user_id !== params.userId) return { ok: false, errorCode: 'user_mismatch' };
    if (existing.consumed_at !== null && existing.consumed_at !== undefined) {
      return { ok: false, errorCode: 'nonce_replayed' };
    }
    if (isNonceExpired(existing.expires_at, nowMs)) {
      return { ok: false, errorCode: 'expired_state' };
    }

    throw new Error(
      'OAuth nonce verification failed: conditional update matched no rows while nonce remained unconsumed.'
    );
  }

  const filePath = opts?.localNoncesFile || DEFAULT_NONCES_FILE;
  const safeLimit = Math.max(1, Math.min(500, Math.floor(params.cleanupLimit ?? 100)));

  return withLocalVaultLock(() =>
    withExclusiveFileLock(filePath, async () => {
      const store = await readLocalNoncesFile(filePath);
      const idx = store.nonces.findIndex((n) => n.nonce === params.nonce);
      if (idx === -1) {
        return { ok: false, errorCode: 'nonce_missing' } as const;
      }

      const target = store.nonces[idx];
      if (target.user_id !== params.userId) {
        // Cross-user attempt must reject without consuming victim user's nonce
        return { ok: false, errorCode: 'user_mismatch' } as const;
      }
      if (target.consumed_at !== null && target.consumed_at !== undefined) {
        return { ok: false, errorCode: 'nonce_replayed' } as const;
      }
      const expiresAtMs = Date.parse(String(target.expires_at));
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
        return { ok: false, errorCode: 'expired_state' } as const;
      }

      const consumedAt = new Date(nowMs).toISOString();
      store.nonces[idx] = { ...target, consumed_at: consumedAt };

      // Bounded cleanup of up to `safeLimit` oldest expired records (never touches unexpired)
      const activeNonces: ConsumedNonceRecord[] = [];
      const expiredNonces: ConsumedNonceRecord[] = [];
      for (const n of store.nonces) {
        if (isNonceExpired(n.expires_at, nowMs)) {
          expiredNonces.push(n);
        } else {
          activeNonces.push(n);
        }
      }
      expiredNonces.sort(sortByExpiryAsc);
      const keptExpired = expiredNonces.slice(Math.min(safeLimit, expiredNonces.length));

      await writeLocalNoncesAtomic(filePath, {
        version: 1,
        nonces: [...activeNonces, ...keptExpired],
      });
      return { ok: true, consumedAt } as const;
    })
  );
}
