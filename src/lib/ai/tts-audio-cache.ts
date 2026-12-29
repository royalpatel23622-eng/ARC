import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabasePublicConfig,
  isSupabaseConfigured,
  resolveSupabaseServiceRoleKey,
} from '@/lib/config';
import { buildServiceRoleClientOptions } from '@/lib/integrations/token-vault';

if (typeof window !== 'undefined') {
  throw new Error('tts-audio-cache is strictly server-only.');
}

export const BRIEFING_AUDIO_BUCKET = 'arc-briefing-audio';

let bucketEnsured = false;

export interface PersistentAudioCacheOptions {
  localCacheDir?: string;
}

export interface PersistentAudioHit {
  audioBytes: Uint8Array;
  contentType: string;
  source: 'supabase_storage' | 'local_disk';
}

export function buildPersistentAudioKey(params: {
  provider: 'cartesia' | 'google';
  voiceKey: string;
  transcript: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(`v1|${params.provider}|${params.voiceKey}|${params.transcript}`)
    .digest('hex');
}

function safeUserPrefix(userId: string): string {
  return crypto.createHash('sha256').update(userId.trim()).digest('hex').slice(0, 24);
}

function isValidHash(hash: string): boolean {
  return /^[0-9a-f]{64}$/.test(hash);
}

function resolveLocalCacheRoot(opts?: PersistentAudioCacheOptions): string {
  if (opts?.localCacheDir) return opts.localCacheDir;
  const base = process.env.ARC_DATA_DIR || path.join(process.cwd(), '.arc-data');
  return path.join(base, 'briefing-audio');
}

function shouldUseSupabaseStorage(opts?: PersistentAudioCacheOptions): boolean {
  if (opts?.localCacheDir) return false;
  return isSupabaseConfigured() && Boolean(resolveSupabaseServiceRoleKey());
}

export function isPersistentAudioCacheSupabaseReady(): boolean {
  return shouldUseSupabaseStorage();
}

function createStorageClient(): SupabaseClient | null {
  const sb = getSupabasePublicConfig();
  const serviceRoleKey = resolveSupabaseServiceRoleKey();
  if (!sb.configured || !serviceRoleKey) return null;
  return createClient(
    sb.url,
    serviceRoleKey,
    buildServiceRoleClientOptions(serviceRoleKey)
  );
}

async function ensurePrivateBucket(client: SupabaseClient): Promise<boolean> {
  if (bucketEnsured) return true;
  try {
    const { error: createErr } = await client.storage.createBucket(
      BRIEFING_AUDIO_BUCKET,
      {
        public: false,
        fileSizeLimit: 6_000_000,
        allowedMimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
      }
    );
    if (!createErr || /already exists|duplicate/i.test(createErr.message || '')) {
      bucketEnsured = true;
      return true;
    }
    // Confirm bucket exists in case createBucket returned a harmless conflict error
    const { data: existing } = await client.storage.getBucket(BRIEFING_AUDIO_BUCKET);
    if (existing) {
      bucketEnsured = true;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function getPersistentBriefingAudio(
  userId: string,
  cacheKey: string,
  opts?: PersistentAudioCacheOptions & { extension?: 'mp3' | 'wav'; contentType?: string }
): Promise<PersistentAudioHit | null> {
  const uid = (userId || '').trim();
  if (!uid || !isValidHash(cacheKey)) return null;

  const ext = opts?.extension || 'mp3';
  const ct = opts?.contentType || (ext === 'wav' ? 'audio/wav' : 'audio/mpeg');
  const objectPath = `${safeUserPrefix(uid)}/${cacheKey}.${ext}`;

  if (shouldUseSupabaseStorage(opts)) {
    try {
      const client = createStorageClient();
      if (!client) return null;
      const { data, error } = await client.storage
        .from(BRIEFING_AUDIO_BUCKET)
        .download(objectPath);
      if (error || !data) return null;
      const arrayBuf = await data.arrayBuffer();
      const audioBytes = new Uint8Array(arrayBuf);
      if (audioBytes.byteLength === 0) return null;
      return {
        audioBytes,
        contentType: ct,
        source: 'supabase_storage',
      };
    } catch {
      return null;
    }
  }

  try {
    const filePath = path.join(/*turbopackIgnore: true*/ resolveLocalCacheRoot(opts), safeUserPrefix(uid), `${cacheKey}.${ext}`);
    const buf = await fs.readFile(/*turbopackIgnore: true*/ filePath);
    if (buf.byteLength === 0) return null;
    return {
      audioBytes: new Uint8Array(buf),
      contentType: ct,
      source: 'local_disk',
    };
  } catch {
    return null;
  }
}

export async function savePersistentBriefingAudio(
  userId: string,
  cacheKey: string,
  audioBytes: Uint8Array,
  opts?: PersistentAudioCacheOptions & { extension?: 'mp3' | 'wav'; contentType?: string }
): Promise<boolean> {
  const uid = (userId || '').trim();
  if (!uid || !isValidHash(cacheKey) || audioBytes.byteLength === 0) return false;

  const ext = opts?.extension || 'mp3';
  const ct = opts?.contentType || (ext === 'wav' ? 'audio/wav' : 'audio/mpeg');
  const objectPath = `${safeUserPrefix(uid)}/${cacheKey}.${ext}`;

  if (shouldUseSupabaseStorage(opts)) {
    try {
      const client = createStorageClient();
      if (!client) return false;
      const ready = await ensurePrivateBucket(client);
      if (!ready) return false;
      await client.storage.updateBucket(BRIEFING_AUDIO_BUCKET, {
        public: false,
        fileSizeLimit: 6_000_000,
        allowedMimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
      }).catch(() => {});
      const { error } = await client.storage
        .from(BRIEFING_AUDIO_BUCKET)
        .upload(objectPath, Buffer.from(audioBytes), {
          contentType: ct,
          upsert: true,
          cacheControl: '31536000',
        });
      return !error;
    } catch {
      return false;
    }
  }

  try {
    const dir = path.join(resolveLocalCacheRoot(opts), safeUserPrefix(uid));
    await fs.mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
    const filePath = path.join(/*turbopackIgnore: true*/ dir, `${cacheKey}.${ext}`);
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(/*turbopackIgnore: true*/ tmpPath, Buffer.from(audioBytes));
    await fs.rename(/*turbopackIgnore: true*/ tmpPath, /*turbopackIgnore: true*/ filePath);
    return true;
  } catch {
    return false;
  }
}
