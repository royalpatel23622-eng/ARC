import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ArcOrchestrator } from '@/core/orchestrator';
import {
  decideGuardApproval,
  toSemanticApprovalStatus,
} from '@/guard/approval-manager';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import { MessagingOrchestrator } from '@/skills/communication/messaging-orchestrator';

const approvalDecisionSchema = z.object({
  approvalId: z.string().min(1),
  decision: z.enum(['approve', 'reject']).optional().default('approve'),
  mode: z.enum(['decide', 'execute', 'retry']).optional().default('decide'),
  expectedPayloadHash: z.string().optional(),
  channel: z.enum(['ui', 'voice', 'orb', 'api']).optional().default('ui'),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  try {
    const approvals = await repo.list('agent_approvals', auth.user.id, {
      orderBy: 'created_at',
      ascending: false,
    });
    return NextResponse.json({ approvals: approvals.slice(0, 60), migrationRequired: false });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json({
        approvals: [],
        migrationRequired: true,
        migrationError: MIGRATION_0008_MESSAGE,
      });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to fetch approvals.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = approvalDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid approval decision.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const approval = await repo.getById('agent_approvals', auth.user.id, parsed.data.approvalId);
  if (!approval) {
    return NextResponse.json({ error: 'Approval record not found.' }, { status: 404 });
  }

  try {
    if (approval.category === 'messaging_send') {
      const msgOrch = new MessagingOrchestrator(repo);
      if (parsed.data.decision === 'reject') {
        await msgOrch.cancelPendingMessage(auth.user.id, approval.id);
        return NextResponse.json({
          ok: true,
          status: 'cancelled',
          approvalStatus: 'denied',
          executionState: 'blocked',
          summary: 'Outgoing message cancelled.',
        });
      }
      const res = await msgOrch.confirmAndSend({
        userId: auth.user.id,
        approvalId: approval.id,
        channel: parsed.data.channel,
      });
      return NextResponse.json({
        ok: res.ok,
        approvalStatus: res.ok ? 'executed' : toSemanticApprovalStatus(approval.status),
        executionState: res.ok ? 'completed' : 'failed',
        result: res,
      });
    }

    if (approval.task_id) {
      const orchestrator = new ArcOrchestrator(repo);
      const outcome =
        parsed.data.mode === 'execute' || parsed.data.mode === 'retry'
          ? await orchestrator.executeApprovedTask({
              userId: auth.user.id,
              userEmail: auth.user.email,
              taskId: approval.task_id,
              approvalId: approval.id,
              expectedPayloadHash: parsed.data.expectedPayloadHash,
              channel: parsed.data.channel,
            })
          : await orchestrator.approveAndResumeTask({
              userId: auth.user.id,
              userEmail: auth.user.email,
              taskId: approval.task_id,
              approvalId: approval.id,
              decision: parsed.data.decision,
              expectedPayloadHash: parsed.data.expectedPayloadHash,
              mode: parsed.data.mode,
              channel: parsed.data.channel,
            });
      return NextResponse.json({
        ok: outcome.status !== 'failed' && outcome.status !== 'cancelled',
        approvalStatus: outcome.approvalStatus,
        executionState: outcome.executionState,
        alreadyDispatched: outcome.alreadyDispatched ?? false,
        canRetry: outcome.canRetry ?? false,
        outcome,
      });
    }

    const updated = await decideGuardApproval(repo, {
      userId: auth.user.id,
      approvalId: approval.id,
      decision: parsed.data.decision,
      expectedPayloadHash: parsed.data.expectedPayloadHash,
      channel: parsed.data.channel,
    });
    return NextResponse.json({
      ok: true,
      approval: updated,
      approvalStatus: toSemanticApprovalStatus(updated.status),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Approval processing failed.' },
      { status: 409 }
    );
  }
}
