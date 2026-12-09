import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { executeConfirmedAiAction } from '@/lib/ai/actions';

const actionDecisionSchema = z.object({
  messageId: z.string().min(1),
  decision: z.enum(['confirm', 'reject']),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = actionDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid action decision.' }, { status: 400 });
  }

  const repo = getRepository();
  const msg = await repo.getById('ai_messages', auth.user.id, parsed.data.messageId);
  if (!msg || !msg.pending_action) {
    return NextResponse.json({ error: 'Pending action not found.' }, { status: 404 });
  }
  if (msg.action_status !== 'pending') {
    return NextResponse.json({ error: 'This action has already been processed.' }, { status: 409 });
  }

  if (parsed.data.decision === 'reject') {
    const updated = await repo.update('ai_messages', auth.user.id, msg.id, {
      action_status: 'rejected',
    });
    return NextResponse.json({ message: updated, result: 'Action cancelled.' });
  }

  try {
    const execResult = await executeConfirmedAiAction(repo, auth.user.id, msg.pending_action);
    const updated = await repo.update('ai_messages', auth.user.id, msg.id, {
      action_status: 'confirmed',
    });
    return NextResponse.json({
      message: updated,
      result: execResult.message,
      createdIds: execResult.createdIds,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to execute confirmed action.' },
      { status: 400 }
    );
  }
}
