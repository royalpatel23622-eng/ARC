import { stageTimer } from '@/lib/ai/stage-timer';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { executeConfirmedAiAction, undoExecutedAction } from '@/lib/ai/actions';

const actionDecisionSchema = z.discriminatedUnion('decision', [
  z.object({
    messageId: z.string().min(1),
    decision: z.enum(['confirm', 'reject']),
    expectedTaskIds: z.array(z.string()).optional(),
    expiresAtMs: z.number().int().positive().optional(),
  }),
  z.object({
    decision: z.literal('undo'),
    undoId: z.string().min(1),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = actionDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid action decision.' }, { status: 400 });
  }

  const repo = getRepository();
  const data = parsed.data;

  if (data.decision === 'undo') {
    try {
      const undoRes = await undoExecutedAction(repo, auth.user.id, data.undoId);
      return NextResponse.json({ result: undoRes.message, undoneCount: undoRes.undoneCount });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Unable to undo action.' },
        { status: 404 }
      );
    }
  }

  const msg = await repo.getById('ai_messages', auth.user.id, data.messageId);
  if (!msg || !msg.pending_action) {
    return NextResponse.json({ error: 'Pending action not found.' }, { status: 404 });
  }
  if (msg.action_status !== 'pending') {
    return NextResponse.json({ error: 'This action has already been processed.' }, { status: 409 });
  }

  if (data.expiresAtMs && Date.now() > data.expiresAtMs) {
    return NextResponse.json(
      { error: 'Approval session has expired. Please review and confirm manually.' },
      { status: 409 }
    );
  }

  if (data.expectedTaskIds && Array.isArray(msg.pending_action.payload?.task_ids)) {
    const actualIds = (msg.pending_action.payload.task_ids as unknown[]).map(String);
    const sameBinding =
      actualIds.length === data.expectedTaskIds.length &&
      actualIds.every((id, idx) => id === data.expectedTaskIds![idx]);
    if (!sameBinding) {
      return NextResponse.json(
        { error: 'Approval binding mismatch against target tasks.' },
        { status: 409 }
      );
    }
  }

  const desktop = msg.pending_action.type === 'execute_computer_command';
  const age = Date.now() - Date.parse(msg.created_at);
  const ttl = desktop ? 5 * 60_000 : 24 * 60 * 60_000;
  if (data.decision === 'confirm' && !(age >= 0 && age < ttl)) {
    return NextResponse.json({ error: 'Approval expired. Request the action again.' }, {status: 409});
  }
  const decided = stageTimer('approval');
  const claimed = await repo.updateWhere?.('ai_messages', auth.user.id, msg.id,
    { action_status: 'pending' }, { action_status: data.decision === 'confirm' ? 'confirming' : 'rejected' });
  decided();
  if (!claimed) return NextResponse.json({ error: 'Approval is no longer pending.' }, {status: 409});
  if (data.decision === 'reject') return NextResponse.json({ message: claimed, result: 'Action cancelled.' });

  let executed = false;
  try {
    const profile = await repo.getOrCreateProfile(auth.user.id, auth.user.email);
    const execResult = await executeConfirmedAiAction(repo, auth.user.id, msg.pending_action, {
      approvalMessageId: msg.id,
      sourceKind: 'ai_chat',
      sourceExcerpt: msg.pending_action.summary,
      timeZone: profile.timezone,
    });
    executed = true;
    const updated = await repo.update('ai_messages', auth.user.id, msg.id, {
      action_status: 'confirmed',
      ...(desktop ? { content: execResult.message } : {}),
    });
    return NextResponse.json({
      message: updated,
      result: execResult.message,
      createdIds: execResult.createdIds,
      undoId: execResult.undoId,
      attribution: execResult.attribution,
    });
  } catch (error) {
    if (desktop) {
      await repo.update('ai_messages', auth.user.id, msg.id, {
        action_status: 'confirmed',
        content: 'Approved. Execution could not be verified. Check the desktop and task history before requesting another attempt.',
      }).catch(() => null);
    } else if (!executed) {
      await repo.updateWhere?.('ai_messages', auth.user.id, msg.id, { action_status: 'confirming' }, { action_status: 'pending' });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to execute confirmed action.' },
      { status: 400 }
    );
  }
}
