import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import {
  getCartesiaConfig,
  synthesizeCartesiaSpeech,
} from '@/lib/ai/cartesia-tts';
import {
  getGoogleCloudTtsConfig,
  synthesizeGoogleCloudSpeech,
} from '@/lib/ai/google-cloud-tts';
import { cleanTextForSpeech } from '@/lib/ai/speech-cleaner';
import {
  buildPersistentAudioKey,
  getPersistentBriefingAudio,
  isPersistentAudioCacheSupabaseReady,
  savePersistentBriefingAudio,
} from '@/lib/ai/tts-audio-cache';

const ttsRequestSchema = z.object({
  text: z.string().trim().min(1).max(2400),
  preferredProvider: z.enum(['auto', 'cartesia', 'google']).optional(),
});

function audioResponse(
  bytes: Uint8Array,
  provider: 'cartesia' | 'google',
  cacheStatus: 'persistent' | 'memory' | 'miss',
  charsUsed: number,
  contentType = 'audio/mpeg'
) {
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=86400',
      'X-ARC-TTS-Provider': provider,
      'X-ARC-TTS-Cache': cacheStatus,
      'X-ARC-TTS-Chars': String(charsUsed),
    },
  });
}

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const cartesia = getCartesiaConfig();
  const google = getGoogleCloudTtsConfig();

  return NextResponse.json({
    configured: cartesia.configured || google.configured,
    cartesiaConfigured: cartesia.configured,
    googleCloudConfigured: google.configured,
    provider: cartesia.configured
      ? 'cartesia'
      : google.configured
        ? 'google'
        : 'browser',
    modelId: cartesia.configured ? cartesia.modelId : null,
    googleVoiceName: google.configured ? google.voiceName : null,
    persistentCache: isPersistentAudioCacheSupabaseReady()
      ? 'supabase_storage'
      : 'local_disk',
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = ttsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Valid text (1–2400 characters) is required.' },
      { status: 400 }
    );
  }

  const cleaned = cleanTextForSpeech(parsed.data.text, { maxLength: 1200 });
  if (!cleaned) {
    return NextResponse.json({
      fallback: true,
      reason: 'empty_text',
      message: 'No speakable text provided.',
    });
  }

  const preferred = parsed.data.preferredProvider || 'auto';
  const cartesia = getCartesiaConfig();
  const google = getGoogleCloudTtsConfig();

  const tryCartesia = async () => {
    if (!cartesia.configured) return null;
    const key = buildPersistentAudioKey({
      provider: 'cartesia',
      voiceKey: `${cartesia.modelId}:${cartesia.voiceId}`,
      transcript: cleaned,
    });
    const persisted = await getPersistentBriefingAudio(auth.user.id, key);
    if (persisted) {
      return audioResponse(persisted.audioBytes, 'cartesia', 'persistent', 0);
    }
    const result = await synthesizeCartesiaSpeech(cleaned);
    if (result.ok) {
      void savePersistentBriefingAudio(auth.user.id, key, result.audioBytes);
      return audioResponse(
        result.audioBytes,
        'cartesia',
        result.cached ? 'memory' : 'miss',
        result.charsUsed
      );
    }
    return { fallbackResult: result };
  };

  const tryGoogle = async () => {
    if (!google.configured) return null;
    const isGemini = google.mode === 'gemini';
    const ext = isGemini ? 'wav' : 'mp3';
    const ct = isGemini ? 'audio/wav' : 'audio/mpeg';
    const key = buildPersistentAudioKey({
      provider: 'google',
      voiceKey: `${google.mode}:${google.modelId}:${google.voiceName}`,
      transcript: cleaned,
    });
    const persisted = await getPersistentBriefingAudio(auth.user.id, key, {
      extension: ext,
      contentType: ct,
    });
    if (persisted) {
      return audioResponse(
        persisted.audioBytes,
        'google',
        'persistent',
        0,
        persisted.contentType
      );
    }
    const result = await synthesizeGoogleCloudSpeech(cleaned);
    if (result.ok) {
      const saveExt = result.contentType.includes('wav') ? 'wav' : 'mp3';
      void savePersistentBriefingAudio(auth.user.id, key, result.audioBytes, {
        extension: saveExt,
        contentType: result.contentType,
      });
      return audioResponse(
        result.audioBytes,
        'google',
        'miss',
        result.charsUsed,
        result.contentType
      );
    }
    return { fallbackResult: result };
  };

  const sequence =
    preferred === 'google'
      ? [tryGoogle, tryCartesia]
      : preferred === 'cartesia'
        ? [tryCartesia]
        : [tryCartesia, tryGoogle];

  let lastReason = 'not_configured';
  let lastMessage = 'No cloud TTS provider configured — using free browser voice.';
  let lastStatus: number | null = null;

  for (const runner of sequence) {
    const attempt = await runner();
    if (!attempt) continue;
    if (attempt instanceof NextResponse) {
      return attempt;
    }
    lastReason = attempt.fallbackResult.fallbackReason;
    lastMessage = attempt.fallbackResult.message;
    lastStatus = attempt.fallbackResult.status;
  }

  return NextResponse.json({
    fallback: true,
    reason: lastReason,
    message: lastMessage,
    status: lastStatus,
  });
}
