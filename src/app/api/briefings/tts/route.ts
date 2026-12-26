import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import {
  getCartesiaConfig,
  synthesizeCartesiaSpeech,
} from '@/lib/ai/cartesia-tts';

const ttsRequestSchema = z.object({
  text: z.string().trim().min(1).max(2400),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const cfg = getCartesiaConfig();
  return NextResponse.json({
    configured: cfg.configured,
    provider: cfg.configured ? 'cartesia' : 'browser',
    modelId: cfg.configured ? cfg.modelId : null,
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

  const result = await synthesizeCartesiaSpeech(parsed.data.text);
  if (!result.ok) {
    // Return 200 with structured fallback signal so the client switches seamlessly
    // to the free natural browser voice without noisy console/network errors.
    return NextResponse.json({
      fallback: true,
      reason: result.fallbackReason,
      message: result.message,
      status: result.status,
    });
  }

  return new NextResponse(Buffer.from(result.audioBytes), {
    status: 200,
    headers: {
      'Content-Type': result.contentType,
      'Cache-Control': 'private, max-age=86400',
      'X-ARC-TTS-Provider': 'cartesia',
      'X-ARC-TTS-Cached': result.cached ? '1' : '0',
      'X-ARC-TTS-Chars': String(result.charsUsed),
    },
  });
}
