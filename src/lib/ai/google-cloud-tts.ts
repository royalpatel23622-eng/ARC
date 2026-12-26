import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';

if (typeof window !== 'undefined') {
  throw new Error('google-cloud-tts is strictly server-only.');
}

const GOOGLE_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const DEFAULT_GOOGLE_VOICE_NAME = 'en-IN-Neural2-B';
const DEFAULT_MAX_CHARS_PER_REQUEST = 1200;

export type GoogleTtsFallbackReason =
  | 'not_configured'
  | 'quota_exhausted'
  | 'auth_failed'
  | 'provider_error'
  | 'empty_text';

export interface GoogleCloudTtsConfig {
  configured: boolean;
  apiKey: string;
  voiceName: string;
  languageCode: string;
  endpoint: string;
}

export type GoogleCloudTtsResult =
  | {
      ok: true;
      audioBytes: Uint8Array;
      contentType: string;
      charsUsed: number;
    }
  | {
      ok: false;
      fallbackReason: GoogleTtsFallbackReason;
      status: number | null;
      message: string;
    };

export function deriveLanguageCodeFromVoiceName(voiceName: string): string {
  const match = (voiceName || '').match(/^([a-z]{2,3}-[A-Z]{2})-/);
  return match ? match[1] : 'en-IN';
}

export function getGoogleCloudTtsConfig(): GoogleCloudTtsConfig {
  const apiKey = (process.env.GOOGLE_CLOUD_TTS_API_KEY || '').trim();
  const voiceName =
    (process.env.GOOGLE_CLOUD_TTS_VOICE_NAME || '').trim() ||
    DEFAULT_GOOGLE_VOICE_NAME;
  const languageCode =
    (process.env.GOOGLE_CLOUD_TTS_LANGUAGE_CODE || '').trim() ||
    deriveLanguageCodeFromVoiceName(voiceName);

  return {
    configured: apiKey.length > 0,
    apiKey,
    voiceName,
    languageCode,
    endpoint: GOOGLE_TTS_ENDPOINT,
  };
}

export async function synthesizeGoogleCloudSpeech(
  rawText: string,
  opts?: {
    voiceName?: string;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<GoogleCloudTtsResult> {
  const cfg = getGoogleCloudTtsConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      fallbackReason: 'not_configured',
      status: null,
      message: 'Google Cloud TTS API key is not configured.',
    };
  }

  const text = cleanTextForSpeech(rawText, {
    maxLength: DEFAULT_MAX_CHARS_PER_REQUEST,
  });
  if (!text) {
    return {
      ok: false,
      fallbackReason: 'empty_text',
      status: null,
      message: 'No speakable text provided.',
    };
  }

  const voiceName = (opts?.voiceName || '').trim() || cfg.voiceName;
  const languageCode = deriveLanguageCodeFromVoiceName(voiceName);
  const fetchImpl = opts?.fetchFn || fetch;

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    Math.max(2000, opts?.timeoutMs ?? 12_000)
  );

  try {
    const url = `${cfg.endpoint}?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        input: { text },
        voice: {
          languageCode,
          name: voiceName,
        },
        audioConfig: {
          audioEncoding: 'MP3',
        },
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!res.ok) {
      if (res.status === 429) {
        return {
          ok: false,
          fallbackReason: 'quota_exhausted',
          status: res.status,
          message: 'Google Cloud TTS quota reached — falling back to free browser voice.',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          fallbackReason: 'auth_failed',
          status: res.status,
          message: 'Google Cloud TTS key rejected — falling back to free browser voice.',
        };
      }
      return {
        ok: false,
        fallbackReason: 'provider_error',
        status: res.status,
        message: `Google Cloud TTS returned HTTP ${res.status}.`,
      };
    }

    const json = (await res.json().catch(() => null)) as {
      audioContent?: string;
    } | null;

    if (!json?.audioContent) {
      return {
        ok: false,
        fallbackReason: 'provider_error',
        status: res.status,
        message: 'Google Cloud TTS returned empty audio.',
      };
    }

    const buf = Buffer.from(json.audioContent, 'base64');
    if (buf.byteLength === 0) {
      return {
        ok: false,
        fallbackReason: 'provider_error',
        status: res.status,
        message: 'Google Cloud TTS audio decode was empty.',
      };
    }

    return {
      ok: true,
      audioBytes: new Uint8Array(buf),
      contentType: 'audio/mpeg',
      charsUsed: text.length,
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
        ? 'Google Cloud TTS timed out.'
        : 'Google Cloud TTS unreachable.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
