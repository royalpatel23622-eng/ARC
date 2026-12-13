import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isSupabaseConfigured } from '@/lib/config';
import { getRepository } from '@/lib/db';
import {
  BriefingExecutionError,
  toSupabaseStageError,
} from '@/lib/briefings/diagnostics';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';
import type {
  NotificationDelivery,
  PushSubscriptionRecord,
} from '@/lib/types';

if (typeof window !== 'undefined') {
  throw new Error('push-vault is strictly server-only.');
}

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 20;

export interface PushVaultOptions {
  localSubscriptionsFile?: string;
}

interface LocalPushSubscriptionsFile {
  version: number;
  subscriptions: PushSubscriptionRecord[];
}

let pushVaultQueue: Promise<void> = Promise.resolve();

function withPushVaultQueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = pushVaultQueue.then(fn, fn);
  pushVaultQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function resolveDefaultPushSubscriptionsFile(): string {
  const dir = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
  return path.join(dir, 'push-subscriptions.json');
}

function shouldUseSupabasePushVault(opts?: PushVaultOptions): boolean {
  if (opts?.localSubscriptionsFile) return false;
  return isSupabaseConfigured();
}

function requireValidUserId(userId: string): string {
  const clean = (userId || '').trim();
  if (!clean) {
    throw new Error('Authenticated userId is required for push vault operations.');
  }
  return clean;
}

/**
 * Isolated service-role client used ONLY inside push-vault.ts to access
 * server-only `push_subscriptions` and server-written `notification_deliveries`.
 * Never exported outside this module.
 */
function createServiceRolePushClient() {
  const sb = getSupabasePublicConfig();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!sb.configured || !serviceRoleKey) {
    throw new BriefingExecutionError({
      stage: 'cron_client_init',
      code: 'MISSING_SERVICE_ROLE_KEY',
      message:
        'SUPABASE_SERVICE_ROLE_KEY is required on the server for Web Push subscription storage in Supabase Mode.',
    });
  }
  return createClient(sb.url, serviceRoleKey, buildServiceRoleClientOptions(serviceRoleKey));
}

async function hardenPushFilePermissions(filePath: string): Promise<void> {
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

async function readLocalPushSubscriptions(
  filePath: string
): Promise<LocalPushSubscriptionsFile> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalPushSubscriptionsFile>;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
    };
  } catch {
    return { version: 1, subscriptions: [] };
  }
}

async function writeLocalPushSubscriptions(
  filePath: string,
  data: LocalPushSubscriptionsFile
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
  await hardenPushFilePermissions(filePath);
}

export async function listUserPushSubscriptions(
  userId: string,
  opts?: PushVaultOptions
): Promise<PushSubscriptionRecord[]> {
  const uid = requireValidUserId(userId);

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', uid)
      .order('updated_at', { ascending: false });
    if (error) {
      throw toSupabaseStageError({
        stage: 'push_subscriptions_read',
        table: 'push_subscriptions',
        operation: 'Push subscriptions select',
        supabaseError: error,
      });
    }
    return (data || []) as PushSubscriptionRecord[];
  }

  const filePath = opts?.localSubscriptionsFile || resolveDefaultPushSubscriptionsFile();
  const store = await readLocalPushSubscriptions(filePath);
  return store.subscriptions
    .filter((s) => s.user_id === uid)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function getUserPushSubscriptionById(
  userId: string,
  subscriptionId: string,
  opts?: PushVaultOptions
): Promise<PushSubscriptionRecord | null> {
  const uid = requireValidUserId(userId);
  const id = (subscriptionId || '').trim();
  if (!id) return null;

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', uid)
      .eq('id', id)
      .maybeSingle();
    if (error) {
      throw toSupabaseStageError({
        stage: 'push_subscriptions_read',
        table: 'push_subscriptions',
        operation: 'Push subscription lookup',
        supabaseError: error,
      });
    }
    return (data as PushSubscriptionRecord | null) || null;
  }

  const filePath = opts?.localSubscriptionsFile || resolveDefaultPushSubscriptionsFile();
  const store = await readLocalPushSubscriptions(filePath);
  return (
    store.subscriptions.find((s) => s.id === id && s.user_id === uid) || null
  );
}

export async function upsertUserPushSubscription(
  userId: string,
  input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    deviceLabel: string;
    userAgent: string;
  },
  opts?: PushVaultOptions
): Promise<PushSubscriptionRecord> {
  const uid = requireValidUserId(userId);

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data: existingList, error: listErr } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', uid);
    if (listErr) {
      throw toSupabaseStageError({
        stage: 'push_subscriptions_read',
        table: 'push_subscriptions',
        operation: 'Push subscriptions inspect',
        supabaseError: listErr,
      });
    }

    const existing = ((existingList || []) as PushSubscriptionRecord[]).find(
      (r) => r.endpoint === input.endpoint
    );

    if (!existing && (existingList || []).length >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw new Error(
        `Maximum of ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} registered devices reached. Remove an old device first.`
      );
    }

    if (existing) {
      const { data: updated, error: updErr } = await admin
        .from('push_subscriptions')
        .update({
          p256dh: input.p256dh,
          auth: input.auth,
          device_label: input.deviceLabel,
          user_agent: input.userAgent || existing.user_agent,
          is_active: true,
          failure_count: 0,
          last_error_code: null,
        })
        .eq('user_id', uid)
        .eq('id', existing.id)
        .select('*')
        .single();
      if (updErr || !updated) {
        throw toSupabaseStageError({
          stage: 'push_subscription_update',
          table: 'push_subscriptions',
          operation: 'Push subscription update',
          supabaseError: updErr || { message: 'Updated row not returned' },
        });
      }
      return updated as PushSubscriptionRecord;
    }

    const { data: inserted, error: insErr } = await admin
      .from('push_subscriptions')
      .insert({
        user_id: uid,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        device_label: input.deviceLabel,
        user_agent: input.userAgent,
        is_active: true,
        failure_count: 0,
        last_error_code: null,
        last_sent_at: null,
      })
      .select('*')
      .single();
    if (insErr || !inserted) {
      throw toSupabaseStageError({
        stage: 'push_subscription_update',
        table: 'push_subscriptions',
        operation: 'Push subscription insert',
        supabaseError: insErr || { message: 'Inserted row not returned' },
      });
    }
    return inserted as PushSubscriptionRecord;
  }

  const filePath = opts?.localSubscriptionsFile || resolveDefaultPushSubscriptionsFile();
  return withPushVaultQueue(async () => {
    const store = await readLocalPushSubscriptions(filePath);
    const userSubs = store.subscriptions.filter((s) => s.user_id === uid);
    const idx = store.subscriptions.findIndex(
      (s) => s.user_id === uid && s.endpoint === input.endpoint
    );

    if (idx === -1 && userSubs.length >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw new Error(
        `Maximum of ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} registered devices reached. Remove an old device first.`
      );
    }

    const now = new Date().toISOString();
    if (idx >= 0) {
      const existing = store.subscriptions[idx];
      const updated: PushSubscriptionRecord = {
        ...existing,
        p256dh: input.p256dh,
        auth: input.auth,
        device_label: input.deviceLabel,
        user_agent: input.userAgent || existing.user_agent,
        is_active: true,
        failure_count: 0,
        last_error_code: null,
        updated_at: now,
      };
      store.subscriptions[idx] = updated;
      await writeLocalPushSubscriptions(filePath, store);
      return updated;
    }

    const created: PushSubscriptionRecord = {
      id: crypto.randomUUID(),
      user_id: uid,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      device_label: input.deviceLabel,
      user_agent: input.userAgent,
      is_active: true,
      failure_count: 0,
      last_error_code: null,
      last_sent_at: null,
      created_at: now,
      updated_at: now,
    };
    store.subscriptions.push(created);
    await writeLocalPushSubscriptions(filePath, store);
    return created;
  });
}

export async function updateUserPushSubscription(
  userId: string,
  subscriptionId: string,
  patch: Partial<
    Pick<
      PushSubscriptionRecord,
      'device_label' | 'is_active' | 'failure_count' | 'last_error_code' | 'last_sent_at'
    >
  >,
  opts?: PushVaultOptions
): Promise<PushSubscriptionRecord | null> {
  const uid = requireValidUserId(userId);
  const id = (subscriptionId || '').trim();
  if (!id) return null;

  const safePatch: Record<string, unknown> = {};
  if (patch.device_label !== undefined) safePatch.device_label = patch.device_label;
  if (patch.is_active !== undefined) safePatch.is_active = patch.is_active;
  if (patch.failure_count !== undefined) safePatch.failure_count = patch.failure_count;
  if (patch.last_error_code !== undefined) safePatch.last_error_code = patch.last_error_code;
  if (patch.last_sent_at !== undefined) safePatch.last_sent_at = patch.last_sent_at;

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data, error } = await admin
      .from('push_subscriptions')
      .update(safePatch)
      .eq('user_id', uid)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) {
      throw toSupabaseStageError({
        stage: 'push_subscription_update',
        table: 'push_subscriptions',
        operation: 'Push subscription patch',
        supabaseError: error,
      });
    }
    return (data as PushSubscriptionRecord | null) || null;
  }

  const filePath = opts?.localSubscriptionsFile || resolveDefaultPushSubscriptionsFile();
  return withPushVaultQueue(async () => {
    const store = await readLocalPushSubscriptions(filePath);
    const idx = store.subscriptions.findIndex((s) => s.id === id && s.user_id === uid);
    if (idx === -1) return null;

    const updated: PushSubscriptionRecord = {
      ...store.subscriptions[idx],
      ...safePatch,
      user_id: uid,
      id,
      updated_at: new Date().toISOString(),
    };
    store.subscriptions[idx] = updated;
    await writeLocalPushSubscriptions(filePath, store);
    return updated;
  });
}

export async function deleteUserPushSubscription(
  userId: string,
  subscriptionId: string,
  opts?: PushVaultOptions
): Promise<boolean> {
  const uid = requireValidUserId(userId);
  const id = (subscriptionId || '').trim();
  if (!id) return false;

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data, error } = await admin
      .from('push_subscriptions')
      .delete()
      .eq('user_id', uid)
      .eq('id', id)
      .select('id');
    if (error) {
      throw toSupabaseStageError({
        stage: 'push_subscription_update',
        table: 'push_subscriptions',
        operation: 'Push subscription delete',
        supabaseError: error,
      });
    }
    return Array.isArray(data) && data.length > 0;
  }

  const filePath = opts?.localSubscriptionsFile || resolveDefaultPushSubscriptionsFile();
  return withPushVaultQueue(async () => {
    const store = await readLocalPushSubscriptions(filePath);
    const before = store.subscriptions.length;
    store.subscriptions = store.subscriptions.filter(
      (s) => !(s.id === id && s.user_id === uid)
    );
    if (store.subscriptions.length === before) return false;
    await writeLocalPushSubscriptions(filePath, store);
    return true;
  });
}

export async function recordServerNotificationDelivery(
  userId: string,
  record: Omit<NotificationDelivery, 'id' | 'user_id' | 'created_at' | 'updated_at'>,
  opts?: PushVaultOptions
): Promise<NotificationDelivery> {
  const uid = requireValidUserId(userId);

  if (shouldUseSupabasePushVault(opts)) {
    const admin = createServiceRolePushClient();
    const { data, error } = await admin
      .from('notification_deliveries')
      .insert({
        ...record,
        user_id: uid,
      })
      .select('*')
      .single();
    if (error || !data) {
      throw toSupabaseStageError({
        stage: 'delivery_upsert',
        table: 'notification_deliveries',
        operation: 'Notification delivery insert',
        supabaseError: error || { message: 'Inserted delivery row not returned' },
      });
    }
    return data as NotificationDelivery;
  }

  const repo = getRepository();
  return repo.insert('notification_deliveries', uid, record);
}
