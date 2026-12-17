import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArcOrchestrator } from '@/core/orchestrator';
import {
  ApprovalAlreadyDecidedError,
  decideGuardApproval,
  verifyApprovedAuthorization,
} from '@/guard/approval-manager';
import { LocalRepository } from '@/lib/db/local-repository';

async function makeTempRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-handoff-test-'));
  return new LocalRepository(path.join(dir, 'arc-store.json'));
}

describe('ARC Critical Bug Regression: Approval-to-Execution Handoff & Idempotency', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1-3: approves pending once, rejects re-deciding approved, and executes already-approved without re-deciding', async () => {
    const token = 'test-handoff-token-123';
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    process.env.ARC_LOCAL_AGENT_TOKEN = token;
    const fp = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);

    try {
      const repo = await makeTempRepo();
      const orchestrator = new ArcOrchestrator(repo);
      const user = await repo.getOrCreateProfile('u-handoff-1', 'u1@arc.local');

      let execCount = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              freefallInstalled: true,
              freefallConnected: true,
              pairingConfigured: true,
              pairingFingerprint: fp,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/execute/freefall')) {
          execCount += 1;
          return new Response(
            JSON.stringify({
              ok: true,
              output: {
                ok: true,
                verified: true,
                actionsDispatched: true,
                state: 'Completed',
                mode: 'background',
                observed: 'Windows Calculator is open.',
                summary: 'Verified via screen observation: Windows Calculator is open.',
              },
            }),
            { status: 200 }
          );
        }
        return new Response('unexpected', { status: 500 });
      });

      const staged = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'ARC, open Windows Calculator.',
      });
      expect(staged.status).toBe('awaiting_approval');
      const approvalId = staged.approvalRequired!.id;

      // 1. Pending approval can be approved once via decideGuardApproval
      const approvedRecord = await decideGuardApproval(repo, {
        userId: user.id,
        approvalId,
        decision: 'approve',
      });
      expect(approvedRecord.status).toBe('approved');
      expect(execCount).toBe(0);

      // 2. Approved approval cannot be decided again via decideGuardApproval
      await expect(
        decideGuardApproval(repo, {
          userId: user.id,
          approvalId,
          decision: 'approve',
        })
      ).rejects.toBeInstanceOf(ApprovalAlreadyDecidedError);

      // 3. An already-approved action proceeds cleanly via executeApprovedTask without another decision
      const executed = await orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
      });
      expect(executed.status).toBe('completed');
      expect(executed.verified).toBe(true);
      expect(executed.approvalStatus).toBe('executed');
      expect(executed.executionState).toBe('completed');
      expect(execCount).toBe(1);
    } finally {
      if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
      else delete process.env.ARC_LOCAL_AGENT_TOKEN;
    }
  });

  it('4-5: blocks duplicate clicks and simultaneous concurrent approval calls from double-executing', async () => {
    const token = 'test-handoff-token-race';
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    process.env.ARC_LOCAL_AGENT_TOKEN = token;
    const fp = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);

    try {
      const repo = await makeTempRepo();
      const orchestrator = new ArcOrchestrator(repo);
      const user = await repo.getOrCreateProfile('u-handoff-2', 'u2@arc.local');

      let execCount = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              freefallInstalled: true,
              freefallConnected: true,
              pairingConfigured: true,
              pairingFingerprint: fp,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/execute/freefall')) {
          execCount += 1;
          await new Promise((r) => setTimeout(r, 80));
          return new Response(
            JSON.stringify({
              ok: true,
              output: {
                ok: true,
                verified: true,
                actionsDispatched: true,
                observed: 'Windows Calculator is open.',
                summary: 'Verified Calculator opened.',
              },
            }),
            { status: 200 }
          );
        }
        return new Response('unexpected', { status: 500 });
      });

      const staged = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'ARC, open Windows Calculator.',
      });
      const approvalId = staged.approvalRequired!.id;

      // 5. Two concurrent approval requests execute only ONCE
      const [r1, r2] = await Promise.all([
        orchestrator.approveAndResumeTask({
          userId: user.id,
          userEmail: user.email,
          taskId: staged.taskId,
          approvalId,
          decision: 'approve',
        }),
        orchestrator.approveAndResumeTask({
          userId: user.id,
          userEmail: user.email,
          taskId: staged.taskId,
          approvalId,
          decision: 'approve',
        }),
      ]);
      expect(execCount).toBe(1);
      expect([r1.executionState, r2.executionState]).toContain('completed');

      // 4. Subsequent duplicate click does not error with "current status is approved" and does not re-execute
      const duplicate = await orchestrator.approveAndResumeTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
        decision: 'approve',
      });
      expect(duplicate.status).toBe('completed');
      expect(duplicate.alreadyDispatched).toBe(true);
      expect(execCount).toBe(1);
    } finally {
      if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
      else delete process.env.ARC_LOCAL_AGENT_TOKEN;
    }
  });

  it('6-7: denied actions never execute and approval hash prevents authorizing a different action', async () => {
    const repo = await makeTempRepo();
    const orchestrator = new ArcOrchestrator(repo);
    const user = await repo.getOrCreateProfile('u-handoff-3', 'u3@arc.local');

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const staged = await orchestrator.submitCommand({
      userId: user.id,
      userEmail: user.email,
      command: 'ARC, open Windows Calculator.',
    });
    const approvalId = staged.approvalRequired!.id;

    // 6. Denied action cancels task and blocks execution forever
    const denied = await orchestrator.approveAndResumeTask({
      userId: user.id,
      userEmail: user.email,
      taskId: staged.taskId,
      approvalId,
      decision: 'reject',
    });
    expect(denied.status).toBe('cancelled');
    expect(denied.approvalStatus).toBe('denied');
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(
      orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
      })
    ).rejects.toThrow(/denied/i);

    // 7. Approval for one action cannot authorize a different action/payload
    const staged2 = await orchestrator.submitCommand({
      userId: user.id,
      userEmail: user.email,
      command: 'ARC, open Notepad.',
    });
    const ap2 = staged2.approvalRequired!.id;
    await decideGuardApproval(repo, { userId: user.id, approvalId: ap2, decision: 'approve' });

    await expect(
      verifyApprovedAuthorization(repo, {
        userId: user.id,
        approvalId: ap2,
        actionType: 'freefall.run_task',
        payload: { command: 'Delete all files' },
      })
    ).rejects.toThrow(/differs from approved preview/i);
  });

  it('8-10: execution failure preserves non-denied approval, requires post-action verification, and retry never duplicates dispatched action', async () => {
    const token = 'test-handoff-token-retry';
    const oldToken = process.env.ARC_LOCAL_AGENT_TOKEN;
    const oldPort = process.env.ARC_LOCAL_AGENT_PORT;
    process.env.ARC_LOCAL_AGENT_TOKEN = token;
    process.env.ARC_LOCAL_AGENT_PORT = '59998'; // offline first (pre-dispatch failure)
    const fp = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);

    try {
      const repo = await makeTempRepo();
      const orchestrator = new ArcOrchestrator(repo);
      const user = await repo.getOrCreateProfile('u-handoff-4', 'u4@arc.local');

      const staged = await orchestrator.submitCommand({
        userId: user.id,
        userEmail: user.email,
        command: 'ARC, open Windows Calculator.',
      });
      const approvalId = staged.approvalRequired!.id;

      // 8a. Pre-dispatch failure (Local Agent offline): approval stays 'approved' (NOT denied), canRetry = true
      const preDispatchFail = await orchestrator.approveAndResumeTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
        decision: 'approve',
      });
      expect(preDispatchFail.status).toBe('failed');
      expect(preDispatchFail.approvalStatus).toBe('approved');
      expect(preDispatchFail.canRetry).toBe(true);
      const afterPreFail = await repo.getById('agent_approvals', user.id, approvalId);
      expect(afterPreFail?.status).toBe('approved');

      // 9 & 10. Bring Local Agent online, fail post-action verification -> dispatched=true, canRetry=false!
      let dispatchCount = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              freefallInstalled: true,
              freefallConnected: true,
              pairingConfigured: true,
              pairingFingerprint: fp,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/execute/freefall')) {
          dispatchCount += 1;
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'Calculator did not visibly appear on screen.',
              output: { ok: false, verified: false, actionsDispatched: true, state: 'Failed' },
            }),
            { status: 422 }
          );
        }
        return new Response('unexpected', { status: 500 });
      });

      // Retry pre-dispatch failure using existing approved authorization
      const postDispatchFail = await orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
      });
      expect(postDispatchFail.status).toBe('failed');
      expect(postDispatchFail.verified).toBe(false);
      expect(postDispatchFail.executionState).toBe('verification_failed');
      expect(postDispatchFail.approvalStatus).toBe('executed');
      expect(postDispatchFail.canRetry).toBe(false);
      expect(dispatchCount).toBe(1);

      const afterPostFail = await repo.getById('agent_approvals', user.id, approvalId);
      expect(afterPostFail?.status).toBe('executed'); // NOT rejected/denied!

      // Retry after dispatch MUST NOT duplicate Freefall execution
      const secondRetry = await orchestrator.executeApprovedTask({
        userId: user.id,
        userEmail: user.email,
        taskId: staged.taskId,
        approvalId,
      });
      expect(secondRetry.alreadyDispatched).toBe(true);
      expect(dispatchCount).toBe(1);
    } finally {
      if (oldToken !== undefined) process.env.ARC_LOCAL_AGENT_TOKEN = oldToken;
      else delete process.env.ARC_LOCAL_AGENT_TOKEN;
      if (oldPort !== undefined) process.env.ARC_LOCAL_AGENT_PORT = oldPort;
      else delete process.env.ARC_LOCAL_AGENT_PORT;
    }
  });
});
