import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authenticateCloudDeviceToken,
  ingestCloudActivityAggregates,
} from '@/lib/integrations/cloud-agent-store';

const aggregateItemSchema = z
  .object({
    appName: z.string().trim().min(1).max(60),
    totalSeconds: z.number().finite().positive().max(86_400),
    isIdle: z.boolean().default(false),
    startedAt: z.string().min(1).max(64),
    endedAt: z.string().min(1).max(64),
    entryCount: z.number().int().min(1).max(10_000).optional(),
    projectId: z.string().trim().max(100).nullable().optional(),
    category: z
      .enum([
        'coding',
        'study',
        'meeting',
        'content',
        'focus',
        'browsing',
        'communication',
        'break',
        'idle',
        'other',
      ])
      .optional(),
    confidence: z.enum(['high', 'medium', 'none']).optional(),
  })
  // Strictly strip/reject unexpected raw window titles, file paths, screenshots, or keystrokes
  .strict();

const cloudSyncSchema = z.object({
  aggregates: z.array(aggregateItemSchema).max(200),
  pending_remaining: z.number().int().min(0).max(10_000).optional().default(0),
});

/**
 * Outbound HTTPS aggregate-only activity sync authenticated by revocable device token.
 * Enforces strict Zod .strict() schema (blocks raw titles, paths, screenshots, keystrokes),
 * local_only privacy mode, device revocation, owner isolation, and DB-level idempotency.
 */
export async function POST(request: Request) {
  const auth = await authenticateCloudDeviceToken(request.headers.get('authorization'));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = cloudSyncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Invalid cloud activity sync payload.' },
      { status: 400 }
    );
  }

  try {
    const result = await ingestCloudActivityAggregates({
      device: auth.device,
      userId: auth.userId,
      aggregates: parsed.data.aggregates,
      pendingRemaining: parsed.data.pending_remaining,
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Cloud activity sync failed.';
    const status = (err as { status?: number })?.status || 500;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
