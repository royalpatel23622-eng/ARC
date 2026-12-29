import { computeApprovalPayloadHash, createGuardApproval } from '@/guard/approval-manager';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import type { ArcRepository } from '@/lib/db/repository';
import { getTodayDateStr } from '@/lib/domain/calculations';
import { buildFounderIntelligenceReport } from '@/lib/chief-of-staff/planning-and-reports';
import type {
  AutomationRuleRecord,
  CustomRoutineDef,
  Project,
  WorkflowRunRecord,
} from '@/lib/types';

export const WORKFLOW_TRIGGERS = [
  'new_github_issue',
  'failed_deployment',
  'upcoming_interview',
  'idea_validation_deadline',
  'focus_session_complete',
  'milestone_overdue',
  'weekly_schedule',
  'manual',
] as const;

export const WORKFLOW_ACTIONS = [
  'create_insight',
  'suggest_task',
  'prepare_checklist',
  'generate_session_summary',
  'generate_founder_report',
  'suggest_recovery_plan',
  'notify_user',
] as const;

export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

export interface WorkflowScope {
  workflow_trigger?: WorkflowTrigger;
  workflow_action?: WorkflowAction;
  project_id?: string | null;
  cooldown_minutes?: number;
  condition_summary?: string;
}

const SENSITIVE_EXTERNAL_ACTIONS = new Set([
  'send_email',
  'send_message',
  'delete_record',
  'deploy_code',
  'publish_content',
  'financial_transaction',
  'shell_exec',
]);

// Active AbortController registry keyed by workflow runId so cancel / Emergency Stop genuinely interrupt execution
const activeRunControllers = new Map<string, { userId: string; controller: AbortController }>();
// Mutex map keyed by `${userId}:${runId}` preventing concurrent duplicate approval resumes
const activeApprovalResumes = new Map<string, Promise<{ ok: boolean; run: WorkflowRunRecord | null; reason: string }>>();

function buildRuleApprovalFingerprint(rule: AutomationRuleRecord, scope: WorkflowScope): string {
  return computeApprovalPayloadHash('workflow.rule_binding', {
    ruleId: rule.id,
    trigger: scope.workflow_trigger || 'manual',
    action: scope.workflow_action || 'create_insight',
    projectId: scope.project_id || null,
    commandTemplate: rule.command_template || '',
    name: rule.name || '',
  });
}

async function isEmergencyStopPersisted(repo: ArcRepository, userId: string, callerFlag?: boolean): Promise<boolean> {
  if (callerFlag) return true;
  const prefState = await getAgentPreferencesSafe(repo, userId).catch(() => null);
  return Boolean(prefState?.preferences?.emergency_stop);
}

export function cancelActiveWorkflowRun(runId: string, userId: string): boolean {
  const entry = activeRunControllers.get(runId);
  if (!entry || entry.userId !== userId) return false;
  entry.controller.abort(new Error('Workflow run cancelled by user.'));
  activeRunControllers.delete(runId);
  return true;
}

export function haltAllWorkflowRunsForUser(userId: string): number {
  let halted = 0;
  for (const [runId, entry] of activeRunControllers.entries()) {
    if (entry.userId === userId) {
      entry.controller.abort(new Error('Emergency Stop activated.'));
      activeRunControllers.delete(runId);
      halted += 1;
    }
  }
  return halted;
}

async function performWorkflowAction(params: {
  repo: ArcRepository;
  userId: string;
  rule: AutomationRuleRecord;
  trigger: WorkflowTrigger;
  action: WorkflowAction;
  scope: WorkflowScope;
  idempotencyKey: string;
  todayStr: string;
  timeZone: string;
  signal: AbortSignal;
}): Promise<{ summary: string; output: Record<string, unknown>; implemented: boolean }> {
  const { repo, userId, rule, trigger, action, scope, idempotencyKey, todayStr, timeZone, signal } = params;
  signal.throwIfAborted();

  if (action === 'create_insight' || action === 'suggest_recovery_plan' || action === 'prepare_checklist') {
    const insight = await repo.insert('intelligence_insights', userId, {
      fingerprint: `workflow:${rule.id}:${todayStr}:${idempotencyKey.slice(0, 32)}`,
      event_type:
        trigger === 'failed_deployment'
          ? 'failed_deployment'
          : trigger === 'new_github_issue'
            ? 'new_github_issue'
            : trigger === 'idea_validation_deadline'
              ? 'idea_validation_deadline'
              : 'daily_review',
      project_id: scope.project_id || null,
      affected_area: rule.name,
      title: `Workflow: ${rule.name}`,
      what_happened: rule.command_template || `Triggered by ${trigger}.`,
      why_it_matters:
        action === 'suggest_recovery_plan'
          ? 'Automated recovery plan generated for overdue work.'
          : action === 'prepare_checklist'
            ? 'Preparation checklist ready ahead of your commitment.'
            : 'Proactive insight created by your enabled automation rule.',
      evidence: [`automation_rule:${rule.id}`, `trigger:${trigger}`],
      recommended_action: rule.command_template || 'Review and accept in Intelligence Inbox.',
      action_payload: { ruleId: rule.id, action },
      urgency: trigger === 'failed_deployment' ? 'critical' : 'medium',
      confidence: 'high',
      source_freshness: 'live',
      status: 'open',
      snoozed_until: null,
      cooldown_until: null,
      expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      linked_task_id: null,
    });
    return {
      implemented: true,
      summary: `Created intelligence insight "${insight.title}".`,
      output: { action, trigger, insightId: insight.id },
    };
  }

  if (action === 'suggest_task') {
    const task = await repo.insert('tasks', userId, {
      title: rule.command_template || `[Workflow] ${rule.name}`,
      description: `Created by opt-in workflow "${rule.name}" (${trigger}).`,
      status: 'todo',
      priority: 'medium',
      due_date: todayStr,
      start_date: null,
      is_top_three: false,
      project_id: scope.project_id || null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
      recurrence: 'none',
      reminder_at: null,
      estimated_minutes: 45,
      actual_minutes: 0,
      completed_at: null,
    });
    return {
      implemented: true,
      summary: `Created suggested task "${task.title}".`,
      output: { action, trigger, createdTaskId: task.id },
    };
  }

  if (action === 'notify_user') {
    const notif = await repo.insert('notifications', userId, {
      title: rule.name,
      body: rule.command_template || `Workflow trigger: ${trigger}`,
      category: 'reminder',
      link_url: '/chief-of-staff',
      is_read: false,
      due_at: null,
    });
    return {
      implemented: true,
      summary: `Notification queued for "${rule.name}".`,
      output: { action, trigger, notificationId: notif.id },
    };
  }

  if (action === 'generate_founder_report') {
    const [projects, tasks, milestones, goals, studySessions, transactions, contentItems, startupIdeas, activityEvents] =
      await Promise.all([
        repo.list('projects', userId),
        repo.list('tasks', userId),
        repo.list('milestones', userId),
        repo.list('goals', userId),
        repo.list('study_sessions', userId),
        repo.list('transactions', userId),
        repo.list('content_items', userId).catch(() => []),
        repo.list('startup_ideas', userId).catch(() => []),
        repo.list('activity_events', userId).catch(() => []),
      ]);
    signal.throwIfAborted();
    const report = buildFounderIntelligenceReport({
      period: 'weekly',
      todayStr,
      timeZone,
      dailyStudyGoalMinutes: 180,
      projects,
      tasks,
      milestones,
      goals,
      studySessions,
      transactions,
      contentItems,
      startupIdeas,
      activityEvents,
      leadSenseConfigured: Boolean(process.env.LEADSENSE_API_URL?.trim()),
    });
    const savedNote = await repo.insert('notes', userId, {
      title: `Founder Report (${report.from} to ${report.to})`,
      content: report.markdown,
      record_type: 'observation',
      folder: 'Chief of Staff Reports',
      tags: ['founder-report', 'workflow'],
      is_pinned: false,
      url: '',
      project_id: scope.project_id || null,
      contact_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
    });
    return {
      implemented: true,
      summary: `Generated and saved Founder Report note (${report.from} to ${report.to}).`,
      output: { action, trigger, noteId: savedNote.id, reportPeriod: report.period },
    };
  }

  if (action === 'generate_session_summary') {
    const sessions = await repo.list('study_sessions', userId, {
      orderBy: 'started_at',
      ascending: false,
    });
    const latest = sessions.find((s) => s.status === 'completed');
    if (!latest) {
      return {
        implemented: true,
        summary: 'No completed focus session found to summarize.',
        output: { action, trigger, summarizedSessionId: null },
      };
    }
    const note = await repo.insert('notes', userId, {
      title: `Focus Session Summary (${todayStr})`,
      content: `Completed ${latest.actual_minutes}m ${latest.mode} session started at ${latest.started_at}. Notes: ${latest.notes || 'None'}.`,
      record_type: 'observation',
      folder: 'Focus Summaries',
      tags: ['focus-summary', 'workflow'],
      is_pinned: false,
      url: '',
      project_id: scope.project_id || null,
      contact_id: null,
      goal_id: null,
      subject_id: null,
      chapter_id: null,
      topic_id: null,
    });
    return {
      implemented: true,
      summary: `Saved focus session summary note (${latest.actual_minutes}m).`,
      output: { action, trigger, noteId: note.id, summarizedSessionId: latest.id },
    };
  }

  return {
    implemented: false,
    summary: `Workflow action "${action}" is not implemented.`,
    output: { action, trigger, status: 'not_implemented' },
  };
}

/**
 * Executes a guarded workflow automation run with:
 * - Emergency Stop abort & enforcement
 * - Recursive loop prevention (depth <= 1)
 * - Idempotency key deduplication
 * - Active-run overlap rejection
 * - Cooldown enforcement
 * - Real ARC Guard approval creation for approval-required actions
 * - Bounded retry loop with AbortSignal cancellation
 * - Real artifact creation (no fake "Generated summary" stubs)
 */
export async function executeWorkflowRule(
  repo: ArcRepository,
  params: {
    userId: string;
    rule: AutomationRuleRecord;
    idempotencyKey: string;
    timeZone: string;
    dryRun?: boolean;
    recursionDepth?: number;
    emergencyStop?: boolean;
    approvedByUser?: boolean;
    approvalId?: string | null;
  }
): Promise<{
  run: WorkflowRunRecord | null;
  skipped: boolean;
  reason: string;
  preview?: Record<string, unknown>;
  approvalId?: string;
}> {
  if (await isEmergencyStopPersisted(repo, params.userId, params.emergencyStop)) {
    haltAllWorkflowRunsForUser(params.userId);
    return { run: null, skipped: true, reason: 'Emergency Stop is active. Workflows halted.' };
  }

  if ((params.recursionDepth ?? 0) > 1) {
    return { run: null, skipped: true, reason: 'Blocked recursive workflow loop (maxDepth=1).' };
  }

  const scope = (params.rule.execution_scope || {}) as WorkflowScope;
  const trigger = scope.workflow_trigger || 'manual';
  const action = String(scope.workflow_action || 'create_insight') as WorkflowAction;

  if (SENSITIVE_EXTERNAL_ACTIONS.has(action)) {
    return {
      run: null,
      skipped: true,
      reason: `Action "${action}" requires explicit human approval via ARC Guard and cannot auto-execute.`,
    };
  }

  if (params.dryRun) {
    return {
      run: null,
      skipped: false,
      reason: 'Dry-run preview generated (no records mutated).',
      preview: {
        ruleName: params.rule.name,
        trigger,
        action,
        projectId: scope.project_id || null,
        requireApproval: params.rule.require_approval,
        cooldownMinutes: scope.cooldown_minutes ?? 60,
      },
    };
  }

  if (!params.rule.enabled) {
    return { run: null, skipped: true, reason: 'Workflow rule is disabled (opt-in required).' };
  }

  const existingRuns = await repo.list('workflow_runs', params.userId, {
    orderBy: 'created_at',
    ascending: false,
  }).catch(() => []);
  const dup = existingRuns.find((r) => r.idempotency_key === params.idempotencyKey);
  if (dup) {
    return { run: dup, skipped: true, reason: 'Duplicate workflow run prevented by idempotency key.' };
  }
  const overlapping = existingRuns.find((r) => r.rule_id === params.rule.id && r.status === 'running');
  if (overlapping) {
    return { run: overlapping, skipped: true, reason: 'Overlapping workflow execution already running.' };
  }

  const cooldownMs = Math.max(0, (scope.cooldown_minutes ?? 60) * 60_000);
  if (cooldownMs > 0 && params.rule.last_run_at && !params.approvedByUser) {
    const elapsed = Date.now() - Date.parse(params.rule.last_run_at);
    if (elapsed < cooldownMs) {
      return {
        run: null,
        skipped: true,
        reason: `Cooldown active (${Math.ceil((cooldownMs - elapsed) / 60_000)}m remaining).`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const maxRetries = Math.min(3, Math.max(0, params.rule.max_retries ?? 1));
  const createdRun = await repo.insert('workflow_runs', params.userId, {
    rule_id: params.rule.id,
    rule_name: params.rule.name,
    trigger_type: trigger,
    idempotency_key: params.idempotencyKey,
    status: 'running',
    attempts: 1,
    max_retries: maxRetries,
    summary: `Executing ${action}…`,
    error_message: null,
    output: {},
    started_at: nowIso,
    completed_at: null,
  });

  // Real ARC Guard approval creation when approval is required & not yet granted
  if (
    !params.approvedByUser &&
    params.rule.require_approval &&
    action !== 'create_insight' &&
    action !== 'generate_founder_report'
  ) {
    const ruleFingerprint = buildRuleApprovalFingerprint(params.rule, scope);
    const approval = await createGuardApproval(repo, {
      userId: params.userId,
      taskId: null,
      category: 'automation',
      riskLevel: 'L2',
      title: `Workflow approval: ${params.rule.name}`,
      summary: `Approve workflow action "${action}" triggered by "${trigger}".`,
      actionType: `workflow.${action}`,
      payload: {
        workflowRunId: createdRun.id,
        ruleId: params.rule.id,
        action,
        trigger,
        projectId: scope.project_id || null,
        ruleFingerprint,
      },
      scopeSummary: scope.project_id ? `Project ${scope.project_id}` : 'Workspace internal',
      ttlMinutes: 120,
    });
    const updated = await repo.update('workflow_runs', params.userId, createdRun.id, {
      status: 'awaiting_approval',
      summary: `Awaiting ARC Guard approval (${approval.id.slice(0, 8)}) for "${action}".`,
      output: { action, trigger, approvalId: approval.id },
      completed_at: null,
    });
    return {
      run: updated || createdRun,
      skipped: false,
      reason: 'Awaiting ARC Guard approval.',
      approvalId: approval.id,
    };
  }

  const controller = new AbortController();
  activeRunControllers.set(createdRun.id, { userId: params.userId, controller });
  const todayStr = getTodayDateStr(params.timeZone);
  let lastErrorMsg = '';

  try {
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      try {
        if (controller.signal.aborted) {
          throw controller.signal.reason instanceof Error
            ? controller.signal.reason
            : new Error('Workflow run cancelled.');
        }
        const exec = await performWorkflowAction({
          repo,
          userId: params.userId,
          rule: params.rule,
          trigger,
          action,
          scope,
          idempotencyKey: params.idempotencyKey,
          todayStr,
          timeZone: params.timeZone,
          signal: controller.signal,
        });
        const finalStatus = exec.implemented ? 'completed' : 'skipped';
        const doneRun = await repo.update('workflow_runs', params.userId, createdRun.id, {
          status: finalStatus,
          attempts: attempt,
          summary: exec.summary,
          output: { ...exec.output, ...(params.approvalId ? { approvalId: params.approvalId } : {}) },
          completed_at: new Date().toISOString(),
        });
        await repo.update('automation_rules', params.userId, params.rule.id, {
          last_run_at: new Date().toISOString(),
          last_status: finalStatus,
        });
        return { run: doneRun || createdRun, skipped: !exec.implemented, reason: exec.summary };
      } catch (err) {
        lastErrorMsg = err instanceof Error ? err.message : 'Workflow execution failed';
        if (controller.signal.aborted) {
          const cancelledRun = await repo.update('workflow_runs', params.userId, createdRun.id, {
            status: 'cancelled',
            attempts: attempt,
            error_message: lastErrorMsg,
            summary: `Cancelled: ${lastErrorMsg}`,
            completed_at: new Date().toISOString(),
          });
          return { run: cancelledRun || createdRun, skipped: true, reason: lastErrorMsg };
        }
        if (attempt <= maxRetries) {
          await repo.update('workflow_runs', params.userId, createdRun.id, {
            attempts: attempt,
            error_message: lastErrorMsg,
            summary: `Retrying (attempt ${attempt + 1}/${maxRetries + 1})…`,
          });
        }
      }
    }

    const failedRun = await repo.update('workflow_runs', params.userId, createdRun.id, {
      status: 'failed',
      attempts: maxRetries + 1,
      error_message: lastErrorMsg,
      summary: `Failed after ${maxRetries + 1} attempt(s): ${lastErrorMsg}`,
      completed_at: new Date().toISOString(),
    });
    await repo.update('automation_rules', params.userId, params.rule.id, {
      last_run_at: new Date().toISOString(),
      last_status: `failed:${lastErrorMsg.slice(0, 60)}`,
    });
    return { run: failedRun || createdRun, skipped: false, reason: lastErrorMsg };
  } finally {
    activeRunControllers.delete(createdRun.id);
  }
}

/**
 * Resumes an awaiting_approval workflow run strictly after:
 * 1. Checking persisted Emergency Stop preference
 * 2. Acquiring per-run mutex + optimistic awaiting_approval -> running claim
 * 3. Verifying linked ARC Guard approval is approved, unexpired, and payload_hash intact
 * 4. Verifying automation rule still exists, is still enabled, and matches the approved rule fingerprint
 * 5. Atomically transitioning the approval to executed to prevent replay
 */
export async function resumeApprovedWorkflowRun(
  repo: ArcRepository,
  params: { userId: string; runId: string; timeZone: string; emergencyStop?: boolean }
): Promise<{ ok: boolean; run: WorkflowRunRecord | null; reason: string }> {
  const lockKey = `${params.userId}:${params.runId}`;
  const inFlight = activeApprovalResumes.get(lockKey);
  if (inFlight) {
    return { ok: false, run: null, reason: 'This workflow approval resume is already in progress.' };
  }

  const execPromise = (async (): Promise<{ ok: boolean; run: WorkflowRunRecord | null; reason: string }> => {
    if (await isEmergencyStopPersisted(repo, params.userId, params.emergencyStop)) {
      haltAllWorkflowRunsForUser(params.userId);
      return { ok: false, run: null, reason: 'Emergency Stop is active. Cannot resume workflow.' };
    }

    const run = await repo.getById('workflow_runs', params.userId, params.runId);
    if (!run || run.status !== 'awaiting_approval') {
      return { ok: false, run: run || null, reason: 'Workflow run is not awaiting approval.' };
    }
    const approvalId = String((run.output as Record<string, unknown>)?.approvalId || '');
    if (!approvalId) {
      return { ok: false, run, reason: 'Missing linked ARC Guard approvalId.' };
    }
    const approval = await repo.getById('agent_approvals', params.userId, approvalId);
    if (!approval || approval.status !== 'approved') {
      return {
        ok: false,
        run,
        reason: `ARC Guard approval is not approved (status: ${approval?.status || 'missing'}).`,
      };
    }
    if (approval.expires_at && Date.parse(approval.expires_at) <= Date.now()) {
      await repo.update('agent_approvals', params.userId, approval.id, { status: 'expired' }).catch(() => null);
      await repo.update('workflow_runs', params.userId, run.id, {
        status: 'cancelled',
        summary: 'Approval expired before execution.',
        completed_at: new Date().toISOString(),
      }).catch(() => null);
      return { ok: false, run, reason: 'ARC Guard approval has expired.' };
    }

    const expectedPayloadHash = computeApprovalPayloadHash(
      approval.action_type,
      (approval.payload || {}) as Record<string, unknown>
    );
    if (approval.payload_hash && approval.payload_hash !== expectedPayloadHash) {
      return { ok: false, run, reason: 'Approval integrity check failed (payload hash mismatch).' };
    }

    if (!run.rule_id) {
      return { ok: false, run, reason: 'Original automation rule no longer exists.' };
    }
    const rule = await repo.getById('automation_rules', params.userId, run.rule_id);
    if (!rule) {
      return { ok: false, run, reason: 'Original automation rule not found.' };
    }
    if (!rule.enabled) {
      const cancelled = await repo.update('workflow_runs', params.userId, run.id, {
        status: 'cancelled',
        summary: 'Rule was disabled after approval — stale approval refused.',
        completed_at: new Date().toISOString(),
      });
      return {
        ok: false,
        run: cancelled || run,
        reason: 'Automation rule is disabled and cannot execute under a stale approval.',
      };
    }

    const scope = (rule.execution_scope || {}) as WorkflowScope;
    const approvedFingerprint = String((approval.payload as Record<string, unknown>)?.ruleFingerprint || '');
    const currentFingerprint = buildRuleApprovalFingerprint(rule, scope);
    if (!approvedFingerprint || approvedFingerprint !== currentFingerprint) {
      const cancelled = await repo.update('workflow_runs', params.userId, run.id, {
        status: 'cancelled',
        summary: 'Rule was modified after approval — re-approval required.',
        completed_at: new Date().toISOString(),
      });
      return {
        ok: false,
        run: cancelled || run,
        reason: 'Automation rule was modified after approval. Create a fresh run and approve the updated rule.',
      };
    }

    // Atomically claim workflow run (prevents concurrent double-execution)
    const claimedRun = repo.updateWhere
      ? await repo.updateWhere(
          'workflow_runs',
          params.userId,
          run.id,
          { status: 'awaiting_approval' },
          { status: 'running', started_at: new Date().toISOString() }
        )
      : await repo.update('workflow_runs', params.userId, run.id, { status: 'running' });
    if (!claimedRun) {
      return { ok: false, run, reason: 'Workflow run was already claimed or completed concurrently.' };
    }

    // Atomically consume approval (prevents replay)
    const consumedApproval = repo.updateWhere
      ? await repo.updateWhere(
          'agent_approvals',
          params.userId,
          approval.id,
          { status: 'approved' },
          { status: 'executed', executed_at: new Date().toISOString() }
        )
      : await repo.update('agent_approvals', params.userId, approval.id, {
          status: 'executed',
          executed_at: new Date().toISOString(),
        });
    if (!consumedApproval) {
      await repo.update('workflow_runs', params.userId, run.id, {
        status: 'cancelled',
        summary: 'Approval was already consumed concurrently.',
        completed_at: new Date().toISOString(),
      }).catch(() => null);
      return { ok: false, run, reason: 'ARC Guard approval was already consumed.' };
    }

    const action = String(scope.workflow_action || 'create_insight') as WorkflowAction;
    const trigger = (scope.workflow_trigger || 'manual') as WorkflowTrigger;
    const controller = new AbortController();
    activeRunControllers.set(run.id, { userId: params.userId, controller });
    try {
      const exec = await performWorkflowAction({
        repo,
        userId: params.userId,
        rule,
        trigger,
        action,
        scope,
        idempotencyKey: run.idempotency_key,
        todayStr: getTodayDateStr(params.timeZone),
        timeZone: params.timeZone,
        signal: controller.signal,
      });
      const updated = await repo.update('workflow_runs', params.userId, run.id, {
        status: exec.implemented ? 'completed' : 'skipped',
        summary: exec.summary,
        output: { ...exec.output, approvalId },
        completed_at: new Date().toISOString(),
      });
      return { ok: exec.implemented, run: updated || run, reason: exec.summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workflow resume failed.';
      const failed = await repo.update('workflow_runs', params.userId, run.id, {
        status: controller.signal.aborted ? 'cancelled' : 'failed',
        error_message: msg,
        summary: msg,
        completed_at: new Date().toISOString(),
      }).catch(() => null);
      return { ok: false, run: failed || run, reason: msg };
    } finally {
      activeRunControllers.delete(run.id);
    }
  })();

  activeApprovalResumes.set(lockKey, execPromise);
  try {
    return await execPromise;
  } finally {
    activeApprovalResumes.delete(lockKey);
  }
}

/**
 * Automatic trigger dispatcher invoked when persistent proactive events occur.
 * Uses stable event-based idempotency keys to guarantee zero duplicate dispatches.
 */
export async function dispatchWorkflowsForTrigger(
  repo: ArcRepository,
  params: {
    userId: string;
    trigger: WorkflowTrigger;
    eventId: string;
    projectId?: string | null;
    timeZone: string;
    emergencyStop?: boolean;
  }
): Promise<Array<{ ruleId: string; status: string; reason: string }>> {
  if (await isEmergencyStopPersisted(repo, params.userId, params.emergencyStop)) {
    haltAllWorkflowRunsForUser(params.userId);
    return [];
  }
  const rules = await repo.list('automation_rules', params.userId).catch(() => []);
  const matching = rules.filter((r) => {
    if (!r.enabled) return false;
    const scope = (r.execution_scope || {}) as WorkflowScope;
    if (scope.workflow_trigger !== params.trigger) return false;
    if (scope.project_id && params.projectId && scope.project_id !== params.projectId) return false;
    return true;
  });

  const results: Array<{ ruleId: string; status: string; reason: string }> = [];
  for (const rule of matching) {
    const idempotencyKey = `evt:${rule.id}:${params.trigger}:${params.eventId}`;
    const res = await executeWorkflowRule(repo, {
      userId: params.userId,
      rule,
      idempotencyKey,
      timeZone: params.timeZone,
      recursionDepth: 1,
      emergencyStop: params.emergencyStop,
    });
    results.push({
      ruleId: rule.id,
      status: res.run?.status || (res.skipped ? 'skipped' : 'none'),
      reason: res.reason,
    });
  }
  return results;
}

/**
 * Reconciles stale `running` workflow runs left behind after an unexpected restart.
 */
export async function recoverInterruptedWorkflowRuns(
  repo: ArcRepository,
  userId: string,
  staleAfterMinutes = 10
): Promise<number> {
  const runs = await repo.list('workflow_runs', userId).catch(() => []);
  const cutoff = Date.now() - staleAfterMinutes * 60_000;
  let recovered = 0;
  for (const r of runs) {
    if (r.status === 'running' && !activeRunControllers.has(r.id)) {
      const started = r.started_at ? Date.parse(r.started_at) : 0;
      if (started < cutoff) {
        await repo.update('workflow_runs', userId, r.id, {
          status: 'failed',
          error_message: 'Interrupted by server restart before completion.',
          summary: 'Recovered after restart — safe to retry.',
          completed_at: new Date().toISOString(),
        });
        recovered += 1;
      }
    }
  }
  return recovered;
}

/**
 * Dynamic contextual work routines (zero hardcoded project names).
 */
export function buildContextualRoutines(
  projects: Project[],
  customRoutines: CustomRoutineDef[] = []
): CustomRoutineDef[] {
  const projectRoutines: CustomRoutineDef[] = projects
    .filter((p) => p.status === 'active')
    .slice(0, 5)
    .map((p) => ({
      id: `routine-project-${p.id}`,
      name: `Start ${p.name} work`,
      description: `Open ${p.name} workspace, surface blockers, and launch a 45m focus session.`,
      kind: 'project',
      project_id: p.id,
      href: `/projects/${p.id}`,
      focus_minutes: 45,
      steps: [
        `Open /projects/${p.id}`,
        'Surface latest engineering blockers & overdue tasks',
        'Launch 45m project-linked Focus Mode',
      ],
    }));

  const builtins: CustomRoutineDef[] = [
    {
      id: 'routine-study',
      name: 'Start study session',
      description: 'Review due revisions, inspect today’s study plan, and start focus timer.',
      kind: 'study',
      project_id: null,
      href: '/study',
      focus_minutes: 60,
      steps: ['Fetch due revisions', 'Open today’s study plan', 'Start Focus Dock timer'],
    },
    {
      id: 'routine-content',
      name: 'Prepare Startup Diaries',
      description: 'Open Content Studio, review guest notes, interview script, and recording checklist.',
      kind: 'content',
      project_id: null,
      href: '/content',
      focus_minutes: 45,
      steps: ['Open Content Studio', 'Check guest details & script', 'Verify recording checklist'],
    },
  ];

  return [...projectRoutines, ...builtins, ...customRoutines];
}
