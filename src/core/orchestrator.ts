import crypto from 'node:crypto';
import { isComputerCommandIntent, isDesktopObservationIntent } from '@/core/command-intent';
import type {
  ArcExecutionResult,
  ArcExecutionState,
  ArcPlanStep,
  ArcTaskStatus,
  SemanticApprovalStatus,
} from '@/core/contracts';
import { arcEventBus } from '@/core/event-bus';
import { assertTaskTransition } from '@/core/task-state-machine';
import {
  ApprovalAlreadyDecidedError,
  decideGuardApproval,
  markApprovalExecuted,
  toSemanticApprovalStatus,
  verifyApprovedAuthorization,
} from '@/guard/approval-manager';
import { authorizeWithGuard, getOrCreateAgentPreferences } from '@/guard/guard-engine';
import { classifyActionRisk } from '@/guard/risk-classifier';
import type { ArcRepository } from '@/lib/db/repository';
import type { AgentTaskRecord, ArcRiskLevel } from '@/lib/types';
import { createMemory, searchMemories } from '@/memory/memory-service';
import { selectModelRoute } from '@/models/router';
import { createBuiltInSkillRegistry } from '@/skills/core-skills';
import { parseMessagingCommand } from '@/skills/communication/command-parser';

function selectSkillForCommand(command: string): {
  skillId: string;
  domain: string;
  steps: ArcPlanStep[];
} {
  const lower = command.toLowerCase();
  const msg = parseMessagingCommand(command);
  if (msg.matched || /\b(?:send\s+(?:this\s+)?email|email\s+to)\b/i.test(lower)) {
    return {
      skillId: 'communication',
      domain: 'Communication',
      steps: [
        { id: 's1', title: 'Resolve recipient & compose exact preview', skillId: 'communication', riskLevel: 'L1', status: 'pending' },
        { id: 's2', title: 'Request explicit L4 human approval', skillId: 'communication', riskLevel: 'L4', status: 'pending' },
      ],
    };
  }

  if (isComputerCommandIntent(command)) {
    if (isDesktopObservationIntent(command)) {
      return {
        skillId: 'computer',
        domain: 'Desktop',
        steps: [
          { id: 's1', title: 'Verify Windows Local Agent & Freefall MCP readiness', skillId: 'computer', riskLevel: 'L0', status: 'pending' },
          { id: 's2', title: 'Observe screen & analyze locally with Ollama vision', skillId: 'computer', riskLevel: 'L0', status: 'pending' },
        ],
      };
    }
    const alsoReport = /\b(?:research|report|prepare)\b/i.test(lower);
    return {
      skillId: 'computer',
      domain: 'Desktop',
      steps: [
        { id: 's1', title: 'Check Windows Local Agent & Freefall MCP readiness', skillId: 'computer', riskLevel: 'L0', status: 'pending' },
        { id: 's2', title: 'Authorize & execute desktop control step', skillId: 'computer', riskLevel: 'L3', status: 'pending' },
        ...(alsoReport
          ? [{ id: 's3', title: 'Synthesize and verify report in ARC Vault', skillId: 'document', riskLevel: 'L2' as ArcRiskLevel, status: 'pending' as const }]
          : []),
      ],
    };
  }

  if (/\b(?:leadsense|prospect|outreach|business)\b/i.test(lower)) {
    return {
      skillId: 'business',
      domain: 'Business',
      steps: [
        { id: 's1', title: 'Retrieve LeadSense & project context', skillId: 'business', riskLevel: 'L1', status: 'pending' },
        { id: 's2', title: 'Verify findings and recommendations', skillId: 'business', riskLevel: 'L0', status: 'pending' },
      ],
    };
  }

  if (/\b(?:research|latest|updates|investigate|compare)\b/i.test(lower)) {
    return {
      skillId: 'research',
      domain: 'Research',
      steps: [
        { id: 's1', title: 'Synthesize structured research brief', skillId: 'research', riskLevel: 'L1', status: 'pending' },
        { id: 's2', title: 'Persist verified summary', skillId: 'document', riskLevel: 'L2', status: 'pending' },
      ],
    };
  }

  if (/\b(?:repo|code|developer|lint|test|architecture)\b/i.test(lower)) {
    return {
      skillId: 'developer',
      domain: 'Developer',
      steps: [
        { id: 's1', title: 'Inspect authorized workspace files', skillId: 'developer', riskLevel: 'L1', status: 'pending' },
      ],
    };
  }

  if (/\b(?:analytics|metrics|progress|finance\s+summary)\b/i.test(lower)) {
    return {
      skillId: 'analytics',
      domain: 'Analytics',
      steps: [
        { id: 's1', title: 'Compute repository-backed analytics', skillId: 'analytics', riskLevel: 'L0', status: 'pending' },
      ],
    };
  }

  return {
    skillId: 'productivity',
    domain: 'Personal',
    steps: [
      { id: 's1', title: 'Interpret request and retrieve ARC records', skillId: 'productivity', riskLevel: 'L1', status: 'pending' },
    ],
  };
}

export class ArcOrchestrator {
  constructor(private readonly repo: ArcRepository) {}

  private async transitionTask(
    task: AgentTaskRecord,
    nextStatus: ArcTaskStatus,
    message: string,
    patch?: Partial<AgentTaskRecord>
  ): Promise<AgentTaskRecord> {
    assertTaskTransition(task.status, nextStatus);
    const updated = await this.repo.update('agent_tasks', task.user_id, task.id, {
      status: nextStatus,
      ...(patch || {}),
    });
    if (!updated) throw new Error(`Failed to persist transition to ${nextStatus}`);

    await arcEventBus.emitAndPersist(this.repo, {
      userId: task.user_id,
      taskId: task.id,
      eventType: `task.${nextStatus}`,
      fromStatus: task.status,
      toStatus: nextStatus,
      message,
    });
    return updated;
  }

  async submitCommand(params: {
    userId: string;
    userEmail: string;
    timeZone?: string;
    command: string;
    sourceChannel?: 'web' | 'voice' | 'orb' | 'cron' | 'api';
    idempotencyKey?: string;
  }): Promise<ArcExecutionResult> {
    const cleanCommand = params.command.trim();
    if (!cleanCommand) {
      throw new Error('Command cannot be empty.');
    }

    // Deduplicate idempotent retries
    if (params.idempotencyKey) {
      const existing = await this.repo.list('agent_tasks', params.userId, {
        eq: { idempotency_key: params.idempotencyKey },
      });
      if (existing[0]) {
        return {
          taskId: existing[0].id,
          status: existing[0].status,
          summary: `Existing task "${existing[0].title}" returned (idempotent replay prevented).`,
          evidence: [],
          verified: existing[0].status === 'completed',
        };
      }
    }

    const prefs = await getOrCreateAgentPreferences(this.repo, params.userId);
    const selection = selectSkillForCommand(cleanCommand);
    const isReadOnlyDesktop = selection.skillId === 'computer' && isDesktopObservationIntent(cleanCommand);
    const actionTypeForRisk = isReadOnlyDesktop
      ? 'freefall.observe'
      : `${selection.skillId}.execute`;
    const risk = classifyActionRisk({
      actionType: actionTypeForRisk,
      commandText: cleanCommand,
    });

    const route = selectModelRoute({
      complexity: selection.skillId === 'research' || selection.skillId === 'developer' ? 'reasoning' : 'balanced',
      privacyMode: prefs.privacy_mode,
      preferredProvider: prefs.default_provider,
    });

    let task = await this.repo.insert('agent_tasks', params.userId, {
      title: cleanCommand.slice(0, 120),
      raw_command: cleanCommand,
      status: 'created',
      risk_level: risk.riskLevel,
      domain: selection.domain,
      skill_id: selection.skillId,
      selected_provider: route[0]?.provider || null,
      selected_model: route[0]?.model || null,
      plan_steps: selection.steps,
      execution_context: {
        sourceChannel: params.sourceChannel || 'web',
        privacyMode: prefs.privacy_mode,
      },
      verification_result: null,
      error_message: null,
      idempotency_key: params.idempotencyKey || crypto.randomUUID(),
      started_at: new Date().toISOString(),
      completed_at: null,
      expires_at: new Date(Date.now() + prefs.task_timeout_seconds * 1000).toISOString(),
    });

    await arcEventBus.emitAndPersist(this.repo, {
      userId: params.userId,
      taskId: task.id,
      eventType: 'task.created',
      fromStatus: null,
      toStatus: 'created',
      message: `Created task using skill "${selection.skillId}" (risk ${risk.riskLevel}).`,
    });

    // Planning
    const memories = await searchMemories(this.repo, params.userId, {
      query: cleanCommand,
      limit: 5,
    });
    task = await this.transitionTask(task, 'planning', `Retrieved ${memories.length} relevant memories and planned ${selection.steps.length} steps.`);

    // Check Guard before execution
    const guard = await authorizeWithGuard(this.repo, {
      userId: params.userId,
      taskId: task.id,
      actionType: actionTypeForRisk,
      commandText: cleanCommand,
      explicitMinRisk: risk.riskLevel,
      title: task.title,
      summary: cleanCommand,
      payload: { skillId: selection.skillId, command: cleanCommand },
      scopeSummary: `${selection.domain}:${selection.skillId}`,
    });

    if (guard.blocked) {
      task = await this.transitionTask(task, 'failed', guard.reason, {
        error_message: guard.reason,
        completed_at: new Date().toISOString(),
      });
      return {
        taskId: task.id,
        status: task.status,
        summary: guard.reason,
        evidence: [{ type: 'guard', label: 'Blocked', detail: guard.reason }],
        verified: false,
        error: guard.reason,
      };
    }

    if (guard.needsApproval && guard.approvalRecord) {
      // If communication skill, prepare exact preview + contact resolution first
      if (selection.skillId === 'communication') {
        const registry = createBuiltInSkillRegistry(this.repo);
        const commRes = await registry.invoke(
          'communication',
          { command: cleanCommand, params: {} },
          {
            taskId: task.id,
            userId: params.userId,
            userEmail: params.userEmail,
            timeZone: params.timeZone || 'Asia/Kolkata',
            sourceChannel: params.sourceChannel || 'web',
            privacyMode: prefs.privacy_mode,
            allowedDirectories: prefs.allowed_directories,
            maxActions: prefs.max_actions_per_task,
            timeoutMs: prefs.task_timeout_seconds * 1000,
          }
        );

        // Cancel generic placeholder approval so only the exact recipient/body preview approval remains
        await decideGuardApproval(this.repo, {
          userId: params.userId,
          approvalId: guard.approvalRecord.id,
          decision: 'reject',
          channel: 'api',
        }).catch(() => null);

        task = await this.transitionTask(task, 'awaiting_approval', commRes.summary);
        return {
          taskId: task.id,
          status: task.status,
          summary: commRes.summary,
          data: commRes.data,
          evidence: commRes.evidence,
          verified: false,
        };
      }

      task = await this.transitionTask(
        task,
        'awaiting_approval',
        `Awaiting explicit ${guard.riskLevel} approval before execution.`
      );
      return {
        taskId: task.id,
        status: task.status,
        summary: `Approval required (${guard.riskLevel}): ${guard.approvalRecord.summary}`,
        evidence: [{ type: 'approval', label: guard.approvalRecord.title, detail: guard.reason }],
        verified: false,
        approvalRequired: {
          id: guard.approvalRecord.id,
          userId: guard.approvalRecord.user_id,
          taskId: guard.approvalRecord.task_id,
          category: guard.approvalRecord.category,
          riskLevel: guard.approvalRecord.risk_level,
          title: guard.approvalRecord.title,
          summary: guard.approvalRecord.summary,
          actionType: guard.approvalRecord.action_type,
          payload: guard.approvalRecord.payload,
          payloadHash: guard.approvalRecord.payload_hash,
          scopeSummary: guard.approvalRecord.scope_summary,
          status: guard.approvalRecord.status,
          expiresAt: guard.approvalRecord.expires_at,
          decidedAt: guard.approvalRecord.decided_at,
          executedAt: guard.approvalRecord.executed_at,
          decisionChannel: guard.approvalRecord.decision_channel,
        },
      };
    }

    return this.executePreparedTask(task, {
      userEmail: params.userEmail,
      timeZone: params.timeZone || 'Asia/Kolkata',
      sourceChannel: params.sourceChannel || 'web',
    });
  }

  async approveAndResumeTask(params: {
    userId: string;
    userEmail: string;
    taskId: string;
    approvalId: string;
    decision: 'approve' | 'reject';
    expectedPayloadHash?: string;
    mode?: 'decide' | 'execute' | 'retry';
    channel?: 'ui' | 'voice' | 'orb' | 'api';
  }): Promise<ArcExecutionResult> {
    const task = await this.repo.getById('agent_tasks', params.userId, params.taskId);
    if (!task) throw new Error('Task not found.');

    let approval = await this.repo.getById('agent_approvals', params.userId, params.approvalId);
    if (!approval) throw new Error('Approval record not found.');
    if (approval.task_id && approval.task_id !== task.id) {
      throw new Error('Approval does not match target task.');
    }

    if (params.decision === 'reject') {
      if (approval.status === 'rejected' || approval.status === 'cancelled') {
        return {
          taskId: task.id,
          status: task.status === 'cancelled' ? 'cancelled' : task.status,
          approvalStatus: 'denied',
          executionState: 'blocked',
          alreadyDispatched: false,
          summary: 'Action was already denied by user.',
          evidence: [],
          verified: false,
        };
      }
      await decideGuardApproval(this.repo, {
        userId: params.userId,
        approvalId: params.approvalId,
        decision: 'reject',
        expectedPayloadHash: params.expectedPayloadHash,
        channel: params.channel || 'ui',
      });
      const cancelled =
        task.status === 'cancelled'
          ? task
          : await this.transitionTask(task, 'cancelled', 'Rejected by user confirmation.', {
              completed_at: new Date().toISOString(),
              execution_context: {
                ...(task.execution_context || {}),
                executionState: 'blocked',
                dispatched: false,
              },
            });
      return {
        taskId: cancelled.id,
        status: cancelled.status,
        approvalStatus: 'denied',
        executionState: 'blocked',
        alreadyDispatched: false,
        summary: 'Task denied by user.',
        evidence: [],
        verified: false,
      };
    }

    // Separate decision step: only transition pending -> approved once.
    // Concurrent clicks or retries on an already-approved record must NOT call decideGuardApproval again.
    if (approval.status === 'pending' && params.mode !== 'execute' && params.mode !== 'retry') {
      try {
        approval = await decideGuardApproval(this.repo, {
          userId: params.userId,
          approvalId: params.approvalId,
          decision: 'approve',
          expectedPayloadHash: params.expectedPayloadHash,
          channel: params.channel || 'ui',
        });
      } catch (err) {
        if (err instanceof ApprovalAlreadyDecidedError) {
          const latest = await this.repo.getById('agent_approvals', params.userId, params.approvalId);
          if (latest && (latest.status === 'approved' || latest.status === 'executed')) {
            approval = latest;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    return this.executeApprovedTask({
      userId: params.userId,
      userEmail: params.userEmail,
      taskId: task.id,
      approvalId: approval.id,
      expectedPayloadHash: params.expectedPayloadHash,
      channel: params.channel || 'ui',
    });
  }

  /**
   * Executes an already-approved task idempotently without re-deciding the approval.
   * Uses atomic conditional updates to guarantee single dispatch across concurrent requests.
   */
  async executeApprovedTask(params: {
    userId: string;
    userEmail: string;
    taskId: string;
    approvalId: string;
    expectedPayloadHash?: string;
    channel?: 'ui' | 'voice' | 'orb' | 'api';
  }): Promise<ArcExecutionResult> {
    const approval = await this.repo.getById('agent_approvals', params.userId, params.approvalId);
    if (!approval) throw new Error('Approval record not found.');
    if (approval.task_id && approval.task_id !== params.taskId) {
      throw new Error('Approval does not belong to this task.');
    }

    const semanticApproval: SemanticApprovalStatus = toSemanticApprovalStatus(approval.status);
    if (approval.status === 'rejected' || approval.status === 'cancelled') {
      throw new Error('Action blocked: approval was denied by user.');
    }
    if (approval.status === 'expired') {
      throw new Error('Approval request has expired. Please re-issue the command.');
    }
    if (approval.status === 'pending') {
      throw new Error('Action cannot execute before approval is granted.');
    }

    const task = await this.repo.getById('agent_tasks', params.userId, params.taskId);
    if (!task) throw new Error('Task not found.');

    const existingCtx = (task.execution_context || {}) as Record<string, unknown>;
    const existingExecId = typeof existingCtx.executionId === 'string' ? existingCtx.executionId : null;
    const prevDispatched = existingCtx.dispatched === true || Boolean(approval.executed_at);

    // 1. Idempotency: task already finished or approval already executed
    if (task.status === 'completed' || approval.status === 'executed') {
      const execState: ArcExecutionState =
        task.status === 'completed'
          ? 'completed'
          : (existingCtx.executionState as ArcExecutionState) || 'failed';
      return {
        taskId: task.id,
        status: task.status,
        approvalStatus: semanticApproval,
        executionState: execState,
        executionId: existingExecId,
        alreadyDispatched: true,
        canRetry: false,
        summary:
          task.status === 'completed'
            ? String(
                (task.verification_result as { summary?: string } | null)?.summary ||
                  'Authorized action was already executed and verified.'
              )
            : task.error_message || 'Authorized action was already dispatched.',
        evidence: [],
        verified: task.status === 'completed',
        ...(task.status === 'failed' ? { error: task.error_message || 'Already dispatched' } : {}),
      };
    }

    // 2. Concurrent / duplicate request while first execution is still active
    if (task.status === 'executing' || task.status === 'verifying') {
      return {
        taskId: task.id,
        status: task.status,
        approvalStatus: semanticApproval,
        executionState: 'running',
        executionId: existingExecId,
        alreadyDispatched: true,
        canRetry: false,
        summary: 'Approval confirmed — execution is already running.',
        evidence: [],
        verified: false,
      };
    }

    if (task.status === 'cancelled') {
      return {
        taskId: task.id,
        status: 'cancelled',
        approvalStatus: semanticApproval,
        executionState: 'blocked',
        alreadyDispatched: false,
        canRetry: false,
        summary: 'Task was cancelled and cannot execute.',
        evidence: [],
        verified: false,
      };
    }

    // 3. Reject retry if a dispatch already occurred (e.g. failure after OS actuation)
    if ((task.status === 'failed' || task.status === 'interrupted') && prevDispatched) {
      return {
        taskId: task.id,
        status: task.status,
        approvalStatus: semanticApproval,
        executionState: (existingCtx.executionState as ArcExecutionState) || 'failed',
        executionId: existingExecId,
        alreadyDispatched: true,
        canRetry: false,
        summary:
          task.error_message ||
          'Action was already dispatched and did not complete cleanly. Issue a new command to try again.',
        evidence: [],
        verified: false,
        error: task.error_message || 'Already dispatched',
      };
    }

    // 4. Verify binding integrity & expiry on the approved authorization before claim
    await verifyApprovedAuthorization(this.repo, {
      userId: params.userId,
      approvalId: approval.id,
      expectedPayloadHash: params.expectedPayloadHash,
      actionType: approval.action_type,
      payload: approval.payload,
    });

    // 5. Atomic CAS claim of task -> executing so concurrent clicks can NEVER both run
    const executionId = `exec_${crypto.randomUUID().slice(0, 12)}`;
    const claimedCtx = {
      ...existingCtx,
      approvalId: approval.id,
      executionId,
      executionState: 'running',
      dispatched: false,
    };

    const claimPatch: Partial<AgentTaskRecord> = {
      status: 'executing',
      error_message: null,
      execution_context: claimedCtx,
    };

    let claimedTask: AgentTaskRecord | null = null;
    if (this.repo.updateWhere) {
      claimedTask = await this.repo.updateWhere(
        'agent_tasks',
        params.userId,
        task.id,
        { status: task.status },
        claimPatch
      );
    } else if (
      task.status === 'awaiting_approval' ||
      task.status === 'approved' ||
      task.status === 'failed' ||
      task.status === 'interrupted'
    ) {
      claimedTask = await this.repo.update('agent_tasks', params.userId, task.id, claimPatch);
    }

    if (!claimedTask) {
      // Another concurrent caller claimed execution first; read latest state and return idempotently
      const latest = await this.repo.getById('agent_tasks', params.userId, task.id);
      const latestCtx = (latest?.execution_context || {}) as Record<string, unknown>;
      return {
        taskId: task.id,
        status: latest?.status || 'executing',
        approvalStatus: semanticApproval,
        executionState: (latestCtx.executionState as ArcExecutionState) || 'running',
        executionId: typeof latestCtx.executionId === 'string' ? latestCtx.executionId : null,
        alreadyDispatched: true,
        canRetry: false,
        summary: 'Approval confirmed — execution already dispatched.',
        evidence: [],
        verified: latest?.status === 'completed',
      };
    }

    await arcEventBus.emitAndPersist(this.repo, {
      userId: params.userId,
      taskId: claimedTask.id,
      eventType: 'task.executing',
      fromStatus: task.status,
      toStatus: 'executing',
      message: `Approved (${approval.id.slice(0, 8)}); dispatched execution ${executionId}.`,
    });

    return this.executePreparedTask(claimedTask, {
      userEmail: params.userEmail,
      timeZone: 'Asia/Kolkata',
      sourceChannel: params.channel === 'orb' ? 'orb' : params.channel === 'voice' ? 'voice' : 'web',
      approvalId: approval.id,
      executionId,
      alreadyExecuting: true,
    });
  }

  async cancelOrInterruptTask(
    userId: string,
    taskId: string,
    mode: 'cancelled' | 'interrupted',
    reason: string
  ): Promise<AgentTaskRecord> {
    const task = await this.repo.getById('agent_tasks', userId, taskId);
    if (!task) throw new Error('Task not found.');
    if (task.status === mode) return task;
    return this.transitionTask(task, mode, reason, {
      error_message: reason,
      execution_context: {
        ...(task.execution_context || {}),
        executionState: mode === 'cancelled' ? 'blocked' : 'interrupted',
      },
      ...(mode === 'cancelled' ? { completed_at: new Date().toISOString() } : {}),
    });
  }

  private async executePreparedTask(
    task: AgentTaskRecord,
    opts: {
      userEmail: string;
      timeZone: string;
      sourceChannel: 'web' | 'voice' | 'orb' | 'cron' | 'api';
      approvalId?: string;
      executionId?: string;
      alreadyExecuting?: boolean;
    }
  ): Promise<ArcExecutionResult> {
    const prefs = await getOrCreateAgentPreferences(this.repo, task.user_id);
    let current = opts.alreadyExecuting
      ? task
      : await this.transitionTask(task, 'executing', `Executing skill "${task.skill_id || 'productivity'}".`);

    const registry = createBuiltInSkillRegistry(this.repo);
    const skillId = task.skill_id || 'productivity';
    const result = await registry.invoke(
      skillId,
      { command: task.raw_command, params: {} },
      {
        taskId: current.id,
        userId: current.user_id,
        userEmail: opts.userEmail,
        timeZone: opts.timeZone,
        sourceChannel: opts.sourceChannel,
        privacyMode: prefs.privacy_mode,
        allowedDirectories: prefs.allowed_directories,
        maxActions: prefs.max_actions_per_task,
        timeoutMs: prefs.task_timeout_seconds * 1000,
        approvalId: opts.approvalId || null,
        executionId: opts.executionId || null,
      }
    );

    const dispatchedFlag = result.data?.dispatched;
    const wasDispatched = dispatchedFlag === true || (dispatchedFlag !== false && result.ok);

    if (opts.approvalId && wasDispatched) {
      await markApprovalExecuted(this.repo, {
        userId: current.user_id,
        approvalId: opts.approvalId,
      }).catch(() => null);
    }

    if (!result.ok) {
      const failState: ArcExecutionState =
        typeof result.data?.executionState === 'string'
          ? (result.data.executionState as ArcExecutionState)
          : 'failed';
      current = await this.transitionTask(current, 'failed', result.summary, {
        error_message: result.error || result.summary,
        completed_at: new Date().toISOString(),
        execution_context: {
          ...(current.execution_context || {}),
          executionState: failState,
          dispatched: wasDispatched,
          lastError: result.error || result.summary,
        },
      });
      return {
        taskId: current.id,
        status: current.status,
        approvalStatus: opts.approvalId ? (wasDispatched ? 'executed' : 'approved') : undefined,
        executionState: failState,
        executionId: opts.executionId || null,
        alreadyDispatched: wasDispatched,
        canRetry: Boolean(opts.approvalId && !wasDispatched),
        summary: result.summary,
        data: result.data,
        evidence: result.evidence,
        verified: false,
        error: result.error || result.summary,
      };
    }

    if (result.pendingApproval) {
      const staged = await authorizeWithGuard(this.repo, {
        userId: current.user_id,
        taskId: current.id,
        actionType: result.pendingApproval.actionType,
        commandText: current.raw_command,
        category: result.pendingApproval.category,
        explicitMinRisk: result.pendingApproval.riskLevel,
        title: result.pendingApproval.title,
        summary: result.pendingApproval.summary,
        payload: result.pendingApproval.payload,
        scopeSummary: result.pendingApproval.scopeSummary,
      });
      current = await this.transitionTask(current, 'awaiting_approval', result.summary);
      return {
        taskId: current.id,
        status: current.status,
        approvalStatus: 'pending',
        executionState: 'queued',
        summary: result.summary,
        data: result.data,
        evidence: result.evidence,
        verified: false,
        approvalRequired: staged.approvalRecord
          ? {
              id: staged.approvalRecord.id,
              userId: staged.approvalRecord.user_id,
              taskId: staged.approvalRecord.task_id,
              category: staged.approvalRecord.category,
              riskLevel: staged.approvalRecord.risk_level,
              title: staged.approvalRecord.title,
              summary: staged.approvalRecord.summary,
              actionType: staged.approvalRecord.action_type,
              payload: staged.approvalRecord.payload,
              payloadHash: staged.approvalRecord.payload_hash,
              scopeSummary: staged.approvalRecord.scope_summary,
              status: staged.approvalRecord.status,
              expiresAt: staged.approvalRecord.expires_at,
              decidedAt: staged.approvalRecord.decided_at,
              executedAt: staged.approvalRecord.executed_at,
              decisionChannel: staged.approvalRecord.decision_channel,
            }
          : null,
      };
    }

    current = await this.transitionTask(current, 'verifying', 'Verifying skill execution outcome.');

    // Multi-step report persistence for "open Chrome and research ... Prepare a report"
    if (skillId === 'research' || (skillId === 'computer' && /\breport\b/i.test(current.raw_command))) {
      await registry.invoke(
        'document',
        {
          command: current.raw_command,
          params: {
            title: current.title,
            content: result.summary,
          },
        },
        {
          taskId: current.id,
          userId: current.user_id,
          userEmail: opts.userEmail,
          timeZone: opts.timeZone,
          sourceChannel: opts.sourceChannel,
          privacyMode: prefs.privacy_mode,
          allowedDirectories: prefs.allowed_directories,
          maxActions: prefs.max_actions_per_task,
          timeoutMs: prefs.task_timeout_seconds * 1000,
        }
      );
    }

    const updatedSteps = (current.plan_steps || []).map((s) => ({
      ...s,
      status: 'completed' as const,
    }));

    current = await this.transitionTask(current, 'completed', 'Task verified and completed.', {
      plan_steps: updatedSteps,
      execution_context: {
        ...(current.execution_context || {}),
        executionState: 'completed',
        dispatched: true,
      },
      verification_result: {
        verified: result.verified,
        summary: result.summary,
        evidenceCount: result.evidence.length,
        completedAt: new Date().toISOString(),
      },
      completed_at: new Date().toISOString(),
    });

    // Save short episodic memory (safe non-sensitive summary)
    await createMemory(this.repo, current.user_id, {
      category: 'episodic',
      title: `Completed: ${current.title.slice(0, 80)}`,
      content: result.summary.slice(0, 800),
      tags: [current.domain.toLowerCase(), skillId],
      provenanceType: 'task',
      provenanceId: current.id,
      confidence: 0.85,
      retentionPolicy: '90d',
      pinned: false,
    }).catch(() => null);

    return {
      taskId: current.id,
      status: current.status,
      approvalStatus: opts.approvalId ? 'executed' : undefined,
      executionState: 'completed',
      executionId: opts.executionId || null,
      alreadyDispatched: true,
      canRetry: false,
      summary: result.summary,
      data: result.data,
      evidence: result.evidence,
      verified: result.verified,
    };
  }
}
