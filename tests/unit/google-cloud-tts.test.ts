import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveLanguageCodeFromVoiceName,
  getGoogleCloudTtsConfig,
  synthesizeGoogleCloudSpeech,
  wrapPcm16AsWav,
} from '@/lib/ai/google-cloud-tts';

const ORIGINAL_ENV = { ...process.env };

describe('google-cloud-tts (Gemini TTS + Cloud TTS)', () => {
  beforeEach(() => {
    process.env.GOOGLE_CLOUD_TTS_API_KEY = '';
    process.env.GOOGLE_CLOUD_TTS_VOICE_NAME = '';
    process.env.GOOGLE_CLOUD_TTS_LANGUAGE_CODE = '';
    process.env.GOOGLE_GEMINI_TTS_API_KEY = '';
    process.env.GOOGLE_GEMINI_TTS_VOICE_NAME = '';
    process.env.GOOGLE_GEMINI_TTS_MODEL = '';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  it('derives language code cleanly from Google voice names', () => {
    expect(deriveLanguageCodeFromVoiceName('en-IN-Neural2-B')).toBe('en-IN');
    expect(deriveLanguageCodeFromVoiceName('en-US-Chirp3-HD-Charon')).toBe('en-US');
    expect(deriveLanguageCodeFromVoiceName('unknown')).toBe('en-IN');
  });

  it('wraps raw PCM16 mono bytes in a valid RIFF/WAVE header', () => {
    const pcm = new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0]);
    const wav = wrapPcm16AsWav(pcm, 24000, 1);
    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(Buffer.from(wav.slice(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(wav.slice(8, 12)).toString('ascii')).toBe('WAVE');
    expect(Buffer.from(wav.slice(36, 40)).toString('ascii')).toBe('data');
    expect(Buffer.from(wav).readUInt32LE(24)).toBe(24000);
  });

  it('uses Gemini 2.5 Flash TTS when GOOGLE_GEMINI_TTS_API_KEY is set and wraps PCM as WAV', async () => {
    process.env.GOOGLE_GEMINI_TTS_API_KEY = 'AQ.TestGeminiKey';
    const cfg = getGoogleCloudTtsConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.mode).toBe('gemini');
    expect(cfg.voiceName).toBe('Charon');

    const pcm = Buffer.from([10, 0, 20, 0, 30, 0]);
    const res = await synthesizeGoogleCloudSpeech('Good morning Boss.', {
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/L16;codec=pcm;rate=24000',
                        data: pcm.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.contentType).toBe('audio/wav');
      expect(res.audioBytes.byteLength).toBe(44 + pcm.byteLength);
    }
  });

  it('supports classic Google Cloud TTS MP3 keys and maps 429/403/500 cleanly', async () => {
    process.env.GOOGLE_CLOUD_TTS_API_KEY = 'AIzaTestKey123';
    expect(getGoogleCloudTtsConfig().mode).toBe('cloud_tts');

    const rawMp3 = Buffer.from([73, 68, 51, 3, 0, 0, 1]);
    const okRes = await synthesizeGoogleCloudSpeech('Morning launch ready.', {
      fetchFn: (async () =>
        new Response(JSON.stringify({ audioContent: rawMp3.toString('base64') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(Array.from(okRes.audioBytes)).toEqual([73, 68, 51, 3, 0, 0, 1]);
      expect(okRes.contentType).toBe('audio/mpeg');
    }

    const qRes = await synthesizeGoogleCloudSpeech('Quota hit.', {
      fetchFn: (async () => new Response('Quota', { status: 429 })) as typeof fetch,
    });
    expect(qRes.ok).toBe(false);
    if (!qRes.ok) expect(qRes.fallbackReason).toBe('quota_exhausted');

    const aRes = await synthesizeGoogleCloudSpeech('Auth hit.', {
      fetchFn: (async () => new Response('Forbidden', { status: 403 })) as typeof fetch,
    });
    expect(aRes.ok).toBe(false);
    if (!aRes.ok) expect(aRes.fallbackReason).toBe('auth_failed');

    const eRes = await synthesizeGoogleCloudSpeech('Server err.', {
      fetchFn: (async () => new Response('Boom', { status: 500 })) as typeof fetch,
    });
    expect(eRes.ok).toBe(false);
    if (!eRes.ok) expect(eRes.fallbackReason).toBe('provider_error');
  });
});
