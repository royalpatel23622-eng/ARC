import { extractDesktopOpenTarget, isDesktopObservationIntent } from '@/core/command-intent';
import type { AgentApprovalCategory, ArcRiskLevel } from '@/lib/types';

export interface RiskClassificationResult {
  riskLevel: ArcRiskLevel;
  category: AgentApprovalCategory;
  requiresApproval: boolean;
  autonomousAllowed: boolean;
  reason: string;
}

const RISK_ORDER: Record<ArcRiskLevel, number> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
};

export function compareRiskLevels(a: ArcRiskLevel, b: ArcRiskLevel): number {
  return RISK_ORDER[a] - RISK_ORDER[b];
}

export function maxRiskLevel(a: ArcRiskLevel, b: ArcRiskLevel): ArcRiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

const L5_PATTERNS =
  /\b(pay|payment|purchase|checkout|buy\s+now|transfer\s+money|wire\s+transfer|bank\s+account|credit\s+card|debit\s+card|cvv|otp|password|passphrase|secret\s+key|api\s+key|token|credential|upi|paypal|stripe)\b/i;

const L4_PATTERNS =
  /\b(send\s+(?:[\w@.-]+\s+){0,2}(?:email|mail|whatsapp|instagram|dm|message|reply|outreach)|publish\s+(?:post|video|article)|post\s+(?:on|to)|delete\s+(?:all|account|project|database|messages?)|remove\s+(?:all|account|database)|drop\s+table)\b/i;

const L3_PATTERNS =
  /\b(edit\s+file|write\s+file|save\s+file|modify\s+file|fill\s+form|submit\s+form|create\s+event|update\s+event|delete\s+event|delete\s+task|outreach\s+send|type\s+into)\b/i;

const L2_PATTERNS =
  /\b(open\s+(?:windows\s+)?(?:chrome|browser|app|application|vscode|terminal|notepad|calculator|calc|explorer|edge|paint|powershell|cmd|settings|leadsense|whatsapp|instagram)|navigate\s+to|launch\s+|focus\s+window|click\s+|type\s+)\b/i;

const L1_PATTERNS =
  /\b(scroll|switch\s+tab|list\s+tasks|search\s+web|research|analyze|inspect|summarize|draft|prepare\s+reply|check\s+calendar|free\s+slots)\b/i;

export function classifyActionRisk(params: {
  actionType: string;
  commandText?: string;
  category?: AgentApprovalCategory;
  explicitMinRisk?: ArcRiskLevel;
}): RiskClassificationResult {
  const combined = `${params.actionType} ${params.commandText || ''}`.trim();

  let level: ArcRiskLevel = 'L1';
  let category: AgentApprovalCategory = params.category || 'tool_execution';
  let reason = 'Read/research or low-risk navigation operation.';

  if (L5_PATTERNS.test(combined)) {
    level = 'L5';
    reason =
      'Financial transactions, purchases, passwords, or secret credentials require strict manual user control and cannot be autonomously executed.';
  } else if (
    params.category === 'messaging_send' ||
    params.category === 'email_send' ||
    params.category === 'deletion' ||
    params.actionType.startsWith('messaging.send') ||
    params.actionType.startsWith('communication.') ||
    params.actionType.startsWith('email.send') ||
    params.actionType === 'delete_tasks' ||
    params.actionType === 'delete_google_calendar_event' ||
    L4_PATTERNS.test(combined)
  ) {
    level = 'L4';
    category = params.category || (combined.toLowerCase().includes('delete') ? 'deletion' : 'messaging_send');
    reason = 'External communication or significant data deletion requires explicit user confirmation.';
  } else if (
    params.category === 'file_write' ||
    params.actionType.startsWith('file.write') ||
    params.actionType.startsWith('freefall.act') ||
    params.actionType.startsWith('freefall.run_task') ||
    params.actionType.includes('calendar_event') ||
    L3_PATTERNS.test(combined)
  ) {
    level = 'L3';
    category = params.category || 'desktop_action';
    reason = 'File modification, desktop actuation, or state mutation requires user approval and scoped checks.';
  } else if (
    params.actionType === 'freefall.observe' ||
    params.actionType === 'freefall.describe' ||
    params.actionType === 'observe_screen' ||
    (params.commandText && isDesktopObservationIntent(params.commandText))
  ) {
    level = 'L0';
    category = 'desktop_action';
    reason = 'Read-only screen observation via local Ollama vision.';
  } else if (
    params.actionType.startsWith('freefall.open') ||
    (params.commandText && extractDesktopOpenTarget(params.commandText) !== null) ||
    L2_PATTERNS.test(combined)
  ) {
    level = 'L2';
    category = params.category || 'desktop_action';
    reason = 'Opening applications or navigating external destinations requires explicit session scope.';
  } else if (L1_PATTERNS.test(combined)) {
    level = 'L1';
    reason = 'Read-only analysis, draft preparation, or tab navigation within task scope.';
  }

  if (params.explicitMinRisk) {
    level = maxRiskLevel(level, params.explicitMinRisk);
  }

  // L0/L1 are allowed automatically inside an authorized session; L2+ require explicit approval or session scope;
  // L5 is NEVER autonomously authorized.
  const requiresApproval = RISK_ORDER[level] >= RISK_ORDER.L2;
  const autonomousAllowed = level === 'L0' || level === 'L1';

  return {
    riskLevel: level,
    category,
    requiresApproval,
    autonomousAllowed,
    reason,
  };
}
