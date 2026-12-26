import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';

if (typeof window !== 'undefined') {
  throw new Error('google-cloud-tts is strictly server-only.');
}

const GOOGLE_CLOUD_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const DEFAULT_CLOUD_VOICE_NAME = 'en-IN-Neural2-B';
const DEFAULT_GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const DEFAULT_GEMINI_VOICE_NAME = 'Charon';
const DEFAULT_MAX_CHARS_PER_REQUEST = 1200;

export type GoogleTtsFallbackReason =
  | 'not_configured'
  | 'quota_exhausted'
  | 'auth_failed'
  | 'provider_error'
  | 'empty_text';

export interface GoogleCloudTtsConfig {
  configured: boolean;
  mode: 'gemini' | 'cloud_tts' | 'none';
  apiKey: string;
  voiceName: string;
  languageCode: string;
  modelId: string;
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

export function wrapPcm16AsWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1
): Uint8Array {
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBytes.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Audio format: PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBytes.byteLength, 40);

  const out = new Uint8Array(44 + pcmBytes.byteLength);
  out.set(header, 0);
  out.set(pcmBytes, 44);
  return out;
}

function parseSampleRateFromMime(mimeType: string | undefined): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d{4,6})/i);
  const parsed = match ? Number.parseInt(match[1], 10) : 24000;
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 48000
    ? parsed
    : 24000;
}

export function getGoogleCloudTtsConfig(): GoogleCloudTtsConfig {
  const geminiKey =
    (process.env.GOOGLE_GEMINI_TTS_API_KEY || '').trim() ||
    ((process.env.GOOGLE_CLOUD_TTS_API_KEY || '').trim().startsWith('AQ.')
      ? (process.env.GOOGLE_CLOUD_TTS_API_KEY || '').trim()
      : '');

  if (geminiKey) {
    const voiceName =
      (process.env.GOOGLE_GEMINI_TTS_VOICE_NAME || '').trim() ||
      DEFAULT_GEMINI_VOICE_NAME;
    const modelId =
      (process.env.GOOGLE_GEMINI_TTS_MODEL || '').trim() ||
      DEFAULT_GEMINI_TTS_MODEL;
    return {
      configured: true,
      mode: 'gemini',
      apiKey: geminiKey,
      voiceName,
      languageCode: 'en',
      modelId,
    };
  }

  const cloudKey = (process.env.GOOGLE_CLOUD_TTS_API_KEY || '').trim();
  if (cloudKey) {
    const voiceName =
      (process.env.GOOGLE_CLOUD_TTS_VOICE_NAME || '').trim() ||
      DEFAULT_CLOUD_VOICE_NAME;
    const languageCode =
      (process.env.GOOGLE_CLOUD_TTS_LANGUAGE_CODE || '').trim() ||
      deriveLanguageCodeFromVoiceName(voiceName);
    return {
      configured: true,
      mode: 'cloud_tts',
      apiKey: cloudKey,
      voiceName,
      languageCode,
      modelId: 'cloud-tts-v1',
    };
  }

  return {
    configured: false,
    mode: 'none',
    apiKey: '',
    voiceName: DEFAULT_GEMINI_VOICE_NAME,
    languageCode: 'en',
    modelId: DEFAULT_GEMINI_TTS_MODEL,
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
      message: 'Google TTS API key is not configured.',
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
  const fetchImpl = opts?.fetchFn || fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    Math.max(2000, opts?.timeoutMs ?? 15_000)
  );

  try {
    if (cfg.mode === 'gemini') {
      const url =
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.modelId)}:generateContent` +
        `?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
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
            message: 'Google Gemini TTS quota reached — falling back to free browser voice.',
          };
        }
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            fallbackReason: 'auth_failed',
            status: res.status,
            message: 'Google Gemini TTS key rejected — falling back to free browser voice.',
          };
        }
        return {
          ok: false,
          fallbackReason: 'provider_error',
          status: res.status,
          message: `Google Gemini TTS returned HTTP ${res.status}.`,
        };
      }

      const json = (await res.json().catch(() => null)) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      } | null;

      const inline = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) {
        return {
          ok: false,
          fallbackReason: 'provider_error',
          status: res.status,
          message: 'Google Gemini TTS returned empty audio.',
        };
      }

      const rawBytes = new Uint8Array(Buffer.from(inline.data, 'base64'));
      if (rawBytes.byteLength === 0) {
        return {
          ok: false,
          fallbackReason: 'provider_error',
          status: res.status,
          message: 'Google Gemini TTS audio decode was empty.',
        };
      }

      const mime = (inline.mimeType || '').toLowerCase();
      if (mime.includes('wav')) {
        return {
          ok: true,
          audioBytes: rawBytes,
          contentType: 'audio/wav',
          charsUsed: text.length,
        };
      }
      if (mime.includes('mpeg') || mime.includes('mp3')) {
        return {
          ok: true,
          audioBytes: rawBytes,
          contentType: 'audio/mpeg',
          charsUsed: text.length,
        };
      }

      const sampleRate = parseSampleRateFromMime(inline.mimeType);
      return {
        ok: true,
        audioBytes: wrapPcm16AsWav(rawBytes, sampleRate, 1),
        contentType: 'audio/wav',
        charsUsed: text.length,
      };
    }

    // Classic Google Cloud TTS mode
    const languageCode = deriveLanguageCodeFromVoiceName(voiceName);
    const url = `${GOOGLE_CLOUD_TTS_ENDPOINT}?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode, name: voiceName },
        audioConfig: { audioEncoding: 'MP3' },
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
        ? 'Google TTS timed out.'
        : 'Google TTS unreachable.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
