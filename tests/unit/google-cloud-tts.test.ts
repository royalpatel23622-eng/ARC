import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveLanguageCodeFromVoiceName,
  getGoogleCloudTtsConfig,
  synthesizeGoogleCloudSpeech,
} from '@/lib/ai/google-cloud-tts';

const ORIGINAL_ENV = { ...process.env };

describe('google-cloud-tts', () => {
  beforeEach(() => {
    process.env.GOOGLE_CLOUD_TTS_API_KEY = '';
    process.env.GOOGLE_CLOUD_TTS_VOICE_NAME = '';
    process.env.GOOGLE_CLOUD_TTS_LANGUAGE_CODE = '';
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

  it('signals not_configured when GOOGLE_CLOUD_TTS_API_KEY is missing', async () => {
    expect(getGoogleCloudTtsConfig().configured).toBe(false);
    const res = await synthesizeGoogleCloudSpeech('Hello Boss.');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fallbackReason).toBe('not_configured');
  });

  it('decodes base64 MP3 audio and maps 429/403/500 cleanly', async () => {
    process.env.GOOGLE_CLOUD_TTS_API_KEY = 'AIzaTestKey123';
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
