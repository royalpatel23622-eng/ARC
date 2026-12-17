import {
  buildDefaultAgentPreferences,
  isMissingMigrationTableError,
  MIGRATION_0008_MESSAGE,
} from '@/lib/db/migration-status';
import type { ArcRepository } from '@/lib/db/repository';
import type {
  AgentApprovalCategory,
  AgentApprovalRecord,
  AgentPreferenceRecord,
  ArcRiskLevel,
} from '@/lib/types';
import {
  createGuardApproval,
  verifyAndConsumeApprovedAction,
} from '@/guard/approval-manager';
import { evaluatePolicyLimits, type GuardPolicyContext } from '@/guard/policy-engine';
import { classifyActionRisk } from '@/guard/risk-classifier';

export interface GuardAuthorizationInput {
  userId: string;
  taskId: string | null;
  actionType: string;
  commandText?: string;
  category?: AgentApprovalCategory;
  explicitMinRisk?: ArcRiskLevel;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  scopeSummary: string;
  targetPath?: string;
  touchesExternalPrompt?: boolean;
  approvalId?: string | null;
  currentActionCount?: number;
  startedAtMs?: number;
}

export interface GuardDecision {
  permitted: boolean;
  needsApproval: boolean;
  blocked: boolean;
  riskLevel: ArcRiskLevel;
  category: AgentApprovalCategory;
  reason: string;
  approvalRecord: AgentApprovalRecord | null;
}

export async function getOrCreateAgentPreferences(
  repo: ArcRepository,
  userId: string
): Promise<AgentPreferenceRecord> {
  const existing = await repo.list('agent_preferences', userId);
  if (existing[0]) return existing[0];

  return repo.insert('agent_preferences', userId, {
    default_provider: 'groq',
    model_routing: {},
    privacy_mode: 'hybrid',
    emergency_stop: false,
    allowed_directories: [process.cwd()],
    max_actions_per_task: 20,
    task_timeout_seconds: 120,
    wake_enabled: false,
    wake_phrases: ['ARC arise', 'Wake up ARC', 'ARC wake up'],
    wake_engine: 'hotkey',
    wake_sensitivity: 0.6,
    wake_hotkey: 'CommandOrControl+Shift+A',
    microphone_device_id: 'default',
    voice_language: 'en-IN',
    standby_timeout_seconds: 30,
    launch_on_startup: false,
    orb_preferences: {
      position: 'bottom-right',
      monitorIndex: 0,
      alwaysOnTop: true,
      scale: 1,
    },
    leadsense_base_url: '',
  });
}

export async function getAgentPreferencesSafe(
  repo: ArcRepository,
  userId: string
): Promise<{
  preferences: AgentPreferenceRecord;
  migrationRequired: boolean;
  migrationError: string | null;
}> {
  try {
    const preferences = await getOrCreateAgentPreferences(repo, userId);
    return { preferences, migrationRequired: false, migrationError: null };
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return {
        preferences: buildDefaultAgentPreferences(userId),
        migrationRequired: true,
        migrationError: MIGRATION_0008_MESSAGE,
      };
    }
    throw err;
  }
}

export async function setEmergencyStop(
  repo: ArcRepository,
  userId: string,
  active: boolean
): Promise<AgentPreferenceRecord> {
  const prefs = await getOrCreateAgentPreferences(repo, userId);
  const updated = await repo.update('agent_preferences', userId, prefs.id, {
    emergency_stop: active,
  });
  return updated || { ...prefs, emergency_stop: active };
}

export async function authorizeWithGuard(
  repo: ArcRepository,
  input: GuardAuthorizationInput
): Promise<GuardDecision> {
  const prefs = await getOrCreateAgentPreferences(repo, input.userId);
  const risk = classifyActionRisk({
    actionType: input.actionType,
    commandText: input.commandText,
    category: input.category,
    explicitMinRisk: input.explicitMinRisk,
  });

  const policyCtx: GuardPolicyContext = {
    allowedDirectories: prefs.allowed_directories || [],
    emergencyStop: prefs.emergency_stop,
    maxActionsPerTask: prefs.max_actions_per_task || 20,
    currentActionCount: input.currentActionCount ?? 0,
    taskTimeoutSeconds: prefs.task_timeout_seconds || 120,
    startedAtMs: input.startedAtMs,
  };

  const payloadText = `${input.commandText || ''} ${JSON.stringify(input.payload)}`;
  const policyRes = evaluatePolicyLimits({
    policy: policyCtx,
    riskLevel: risk.riskLevel,
    targetPath: input.targetPath,
    payloadText,
    touchesExternalPrompt: input.touchesExternalPrompt,
    isAutonomous: !input.approvalId,
  });

  if (!policyRes.allowed) {
    return {
      permitted: false,
      needsApproval: false,
      blocked: true,
      riskLevel: risk.riskLevel,
      category: risk.category,
      reason: policyRes.blockedReason || 'Blocked by ARC Guard policy.',
      approvalRecord: null,
    };
  }

  // L5 is NEVER automatically authorized even after generic session approval; must have explicit bound approval
  // and even then, automated payment execution is blocked unless strictly verified as user-triggered UI confirm.
  if (risk.requiresApproval) {
    if (input.approvalId) {
      const consumed = await verifyAndConsumeApprovedAction(repo, {
        userId: input.userId,
        approvalId: input.approvalId,
        actionType: input.actionType,
        payload: input.payload,
      });
      return {
        permitted: true,
        needsApproval: false,
        blocked: false,
        riskLevel: risk.riskLevel,
        category: risk.category,
        reason: 'Approved and verified by ARC Guard.',
        approvalRecord: consumed,
      };
    }

    const approval = await createGuardApproval(repo, {
      userId: input.userId,
      taskId: input.taskId,
      category: risk.category,
      riskLevel: risk.riskLevel,
      title: input.title,
      summary: input.summary,
      actionType: input.actionType,
      payload: input.payload,
      scopeSummary: input.scopeSummary,
    });

    return {
      permitted: false,
      needsApproval: true,
      blocked: false,
      riskLevel: risk.riskLevel,
      category: risk.category,
      reason: risk.reason,
      approvalRecord: approval,
    };
  }

  return {
    permitted: true,
    needsApproval: false,
    blocked: false,
    riskLevel: risk.riskLevel,
    category: risk.category,
    reason: risk.reason,
    approvalRecord: null,
  };
}
