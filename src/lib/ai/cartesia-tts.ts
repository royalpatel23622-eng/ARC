import crypto from 'node:crypto';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';

if (typeof window !== 'undefined') {
  throw new Error('cartesia-tts is strictly server-only.');
}

const DEFAULT_CARTESIA_ENDPOINT = 'https://api.cartesia.ai/tts/bytes';
const DEFAULT_CARTESIA_API_VERSION = '2026-08-14';
const DEFAULT_CARTESIA_MODEL_ID = 'sonic-3.6';
const DEFAULT_CARTESIA_VOICE_ID = '2a12b36c-7f9b-4c3a-9f7a-72731b15323a';
const DEFAULT_MAX_CHARS_PER_REQUEST = 1200;
const MAX_CACHE_ENTRIES = 24;

export type CartesiaFallbackReason =
  | 'not_configured'
  | 'quota_exhausted'
  | 'auth_failed'
  | 'provider_error'
  | 'empty_text';

export interface CartesiaConfig {
  configured: boolean;
  apiKey: string;
  voiceId: string;
  modelId: string;
  apiVersion: string;
  endpoint: string;
}

export type CartesiaSynthResult =
  | {
      ok: true;
      audioBytes: Uint8Array;
      contentType: string;
      cached: boolean;
      charsUsed: number;
    }
  | {
      ok: false;
      fallbackReason: CartesiaFallbackReason;
      status: number | null;
      message: string;
    };

const memoryAudioCache = new Map<string, { audioBytes: Uint8Array; contentType: string }>();

export function clearCartesiaAudioCache(): void {
  memoryAudioCache.clear();
}

export function getCartesiaConfig(): CartesiaConfig {
  const apiKey = (process.env.CARTESIA_API_KEY || '').trim();
  const voiceId = (process.env.CARTESIA_VOICE_ID || '').trim() || DEFAULT_CARTESIA_VOICE_ID;
  const modelId = (process.env.CARTESIA_MODEL_ID || '').trim() || DEFAULT_CARTESIA_MODEL_ID;
  const apiVersion =
    (process.env.CARTESIA_API_VERSION || '').trim() || DEFAULT_CARTESIA_API_VERSION;

  return {
    configured: apiKey.length > 0,
    apiKey,
    voiceId,
    modelId,
    apiVersion,
    endpoint: DEFAULT_CARTESIA_ENDPOINT,
  };
}

export function isCartesiaConfigured(): boolean {
  return getCartesiaConfig().configured;
}

function buildCacheKey(modelId: string, voiceId: string, text: string): string {
  return crypto
    .createHash('sha256')
    .update(`${modelId}|${voiceId}|${text}`)
    .digest('hex');
}

function rememberAudio(
  key: string,
  entry: { audioBytes: Uint8Array; contentType: string }
): void {
  if (memoryAudioCache.has(key)) {
    memoryAudioCache.delete(key);
  }
  memoryAudioCache.set(key, entry);
  while (memoryAudioCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = memoryAudioCache.keys().next().value;
    if (!oldestKey) break;
    memoryAudioCache.delete(oldestKey);
  }
}

export async function synthesizeCartesiaSpeech(
  rawText: string,
  opts?: {
    voiceId?: string;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<CartesiaSynthResult> {
  const cfg = getCartesiaConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      fallbackReason: 'not_configured',
      status: null,
      message: 'Cartesia API key is not configured.',
    };
  }

  const transcript = cleanTextForSpeech(rawText, {
    maxLength: DEFAULT_MAX_CHARS_PER_REQUEST,
  });
  if (!transcript) {
    return {
      ok: false,
      fallbackReason: 'empty_text',
      status: null,
      message: 'No speakable text provided.',
    };
  }

  const voiceId = (opts?.voiceId || '').trim() || cfg.voiceId;
  const cacheKey = buildCacheKey(cfg.modelId, voiceId, transcript);
  const cached = memoryAudioCache.get(cacheKey);
  if (cached) {
    rememberAudio(cacheKey, cached);
    return {
      ok: true,
      audioBytes: cached.audioBytes,
      contentType: cached.contentType,
      cached: true,
      charsUsed: 0,
    };
  }

  const fetchImpl = opts?.fetchFn || fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    Math.max(2000, opts?.timeoutMs ?? 12_000)
  );

  try {
    const res = await fetchImpl(cfg.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Cartesia-Version': cfg.apiVersion,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model_id: cfg.modelId,
        transcript,
        language: 'en',
        voice: {
          mode: 'id',
          id: voiceId,
        },
        output_format: {
          container: 'mp3',
          sample_rate: 44100,
          bit_rate: 128000,
        },
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!res.ok) {
      if (res.status === 402 || res.status === 429) {
        return {
          ok: false,
          fallbackReason: 'quota_exhausted',
          status: res.status,
          message: 'Cartesia free quota or rate limit reached — switching to free browser voice.',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          fallbackReason: 'auth_failed',
          status: res.status,
          message: 'Cartesia API key rejected — switching to free browser voice.',
        };
      }
      return {
        ok: false,
        fallbackReason: 'provider_error',
        status: res.status,
        message: `Cartesia returned HTTP ${res.status} — switching to free browser voice.`,
      };
    }

    const arrayBuf = await res.arrayBuffer();
    const audioBytes = new Uint8Array(arrayBuf);
    if (audioBytes.byteLength === 0) {
      return {
        ok: false,
        fallbackReason: 'provider_error',
        status: res.status,
        message: 'Cartesia returned empty audio — switching to free browser voice.',
      };
    }

    const contentType = res.headers.get('content-type') || 'audio/mpeg';
    rememberAudio(cacheKey, { audioBytes, contentType });

    return {
      ok: true,
      audioBytes,
      contentType,
      cached: false,
      charsUsed: transcript.length,
    };
  } catch (err) {
    const aborted =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    return {
      ok: false,
      fallbackReason: 'provider_error',
      status: null,
      message: aborted
        ? 'Cartesia request timed out — switching to free browser voice.'
        : 'Cartesia unreachable — switching to free browser voice.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
