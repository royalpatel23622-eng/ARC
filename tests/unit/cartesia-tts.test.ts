import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCartesiaAudioCache,
  getCartesiaConfig,
  synthesizeCartesiaSpeech,
} from '@/lib/ai/cartesia-tts';

const ORIGINAL_ENV = { ...process.env };

describe('cartesia-tts', () => {
  beforeEach(() => {
    clearCartesiaAudioCache();
    process.env.CARTESIA_API_KEY = '';
    process.env.CARTESIA_VOICE_ID = '';
    process.env.CARTESIA_MODEL_ID = '';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    clearCartesiaAudioCache();
    vi.restoreAllMocks();
  });

  it('signals not_configured fallback when CARTESIA_API_KEY is missing', async () => {
    expect(getCartesiaConfig().configured).toBe(false);
    const res = await synthesizeCartesiaSpeech('Good morning Boss.');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fallbackReason).toBe('not_configured');
    }
  });

  it('synthesizes MP3 bytes and caches identical phrases to save free credits', async () => {
    process.env.CARTESIA_API_KEY = 'sk_car_test_key';
    const fakeMp3 = new Uint8Array([73, 68, 51, 3, 0, 0]);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(fakeMp3, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      })
    );

    const first = await synthesizeCartesiaSpeech('Good morning, Boss!', {
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.cached).toBe(false);
      expect(first.contentType).toBe('audio/mpeg');
      expect(first.audioBytes.byteLength).toBe(6);
      expect(first.charsUsed).toBeGreaterThan(0);
    }

    const second = await synthesizeCartesiaSpeech('Good morning, Boss!', {
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.cached).toBe(true);
      expect(second.charsUsed).toBe(0);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps 402/429 to quota_exhausted and 401/403 to auth_failed for clean browser fallback', async () => {
    process.env.CARTESIA_API_KEY = 'sk_car_test_key';

    const quotaRes = await synthesizeCartesiaSpeech('Out of credits test one.', {
      fetchFn: (async () =>
        new Response('Payment Required', { status: 402 })) as typeof fetch,
    });
    expect(quotaRes.ok).toBe(false);
    if (!quotaRes.ok) {
      expect(quotaRes.fallbackReason).toBe('quota_exhausted');
      expect(quotaRes.status).toBe(402);
    }

    const rateRes = await synthesizeCartesiaSpeech('Rate limit test two.', {
      fetchFn: (async () =>
        new Response('Too Many Requests', { status: 429 })) as typeof fetch,
    });
    expect(rateRes.ok).toBe(false);
    if (!rateRes.ok) {
      expect(rateRes.fallbackReason).toBe('quota_exhausted');
    }

    const authRes = await synthesizeCartesiaSpeech('Bad key test three.', {
      fetchFn: (async () =>
        new Response('Unauthorized', { status: 401 })) as typeof fetch,
    });
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.fallbackReason).toBe('auth_failed');
    }

    const errRes = await synthesizeCartesiaSpeech('Server error test four.', {
      fetchFn: (async () =>
        new Response('Internal Error', { status: 500 })) as typeof fetch,
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.fallbackReason).toBe('provider_error');
    }
  });
});
