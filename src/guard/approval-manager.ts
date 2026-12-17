import crypto from 'node:crypto';
import type { SemanticApprovalStatus } from '@/core/contracts';
import type { ArcRepository } from '@/lib/db/repository';
import type {
  AgentApprovalCategory,
  AgentApprovalRecord,
  AgentApprovalStatus,
  ArcRiskLevel,
} from '@/lib/types';

export class ApprovalAlreadyDecidedError extends Error {
  readonly currentStatus: AgentApprovalStatus;
  readonly record: AgentApprovalRecord;

  constructor(record: AgentApprovalRecord) {
    super(`Approval has already been decided (current status: "${record.status}").`);
    this.name = 'ApprovalAlreadyDecidedError';
    this.currentStatus = record.status;
    this.record = record;
  }
}

export class ApprovalAlreadyExecutedError extends Error {
  readonly record: AgentApprovalRecord;

  constructor(record: AgentApprovalRecord) {
    super('Approval has already been executed (duplicate send/execution prevented).');
    this.name = 'ApprovalAlreadyExecutedError';
    this.record = record;
  }
}

export function toSemanticApprovalStatus(status: AgentApprovalStatus): SemanticApprovalStatus {
  if (status === 'rejected' || status === 'cancelled') return 'denied';
  return status;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalize(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function computeApprovalPayloadHash(
  actionType: string,
  payload: Record<string, unknown>
): string {
  const canonical = JSON.stringify(canonicalize({ actionType, payload }));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export async function createGuardApproval(
  repo: ArcRepository,
  params: {
    userId: string;
    taskId: string | null;
    category: AgentApprovalCategory;
    riskLevel: ArcRiskLevel;
    title: string;
    summary: string;
    actionType: string;
    payload: Record<string, unknown>;
    scopeSummary: string;
    ttlMinutes?: number;
  }
): Promise<AgentApprovalRecord> {
  const payloadHash = computeApprovalPayloadHash(params.actionType, params.payload);
  const ttlMs = (params.ttlMinutes ?? 15) * 60_000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  return repo.insert('agent_approvals', params.userId, {
    task_id: params.taskId,
    category: params.category,
    risk_level: params.riskLevel,
    title: params.title,
    summary: params.summary,
    action_type: params.actionType,
    payload: params.payload,
    payload_hash: payloadHash,
    scope_summary: params.scopeSummary,
    status: 'pending',
    expires_at: expiresAt,
    decided_at: null,
    executed_at: null,
    decision_channel: 'ui',
  });
}

export async function decideGuardApproval(
  repo: ArcRepository,
  params: {
    userId: string;
    approvalId: string;
    decision: 'approve' | 'reject';
    expectedPayloadHash?: string;
    channel?: 'ui' | 'voice' | 'orb' | 'api';
  }
): Promise<AgentApprovalRecord> {
  const record = await repo.getById('agent_approvals', params.userId, params.approvalId);
  if (!record) {
    throw new Error('Approval record not found.');
  }
  if (record.status !== 'pending') {
    throw new ApprovalAlreadyDecidedError(record);
  }
  if (Date.parse(record.expires_at) <= Date.now()) {
    if (repo.updateWhere) {
      await repo.updateWhere('agent_approvals', params.userId, record.id, { status: 'pending' }, { status: 'expired' });
    } else {
      await repo.update('agent_approvals', params.userId, record.id, { status: 'expired' });
    }
    throw new Error('Approval request has expired. Please re-issue the command.');
  }

  const currentHash = computeApprovalPayloadHash(record.action_type, record.payload || {});
  if (currentHash !== record.payload_hash) {
    throw new Error('Approval payload integrity mismatch.');
  }
  if (params.expectedPayloadHash && params.expectedPayloadHash !== record.payload_hash) {
    throw new Error('Approval binding mismatch: payload changed since preview.');
  }

  const nextStatus: AgentApprovalStatus = params.decision === 'approve' ? 'approved' : 'rejected';
  const patch: Partial<AgentApprovalRecord> = {
    status: nextStatus,
    decided_at: new Date().toISOString(),
    decision_channel: params.channel || 'ui',
  };

  const updated = repo.updateWhere
    ? await repo.updateWhere('agent_approvals', params.userId, record.id, { status: 'pending' }, patch)
    : await repo.update('agent_approvals', params.userId, record.id, patch);

  if (!updated) {
    const latest = await repo.getById('agent_approvals', params.userId, params.approvalId);
    if (latest && latest.status !== 'pending') {
      throw new ApprovalAlreadyDecidedError(latest);
    }
    throw new Error('Failed to persist approval decision.');
  }
  return updated;
}

export async function verifyApprovedAuthorization(
  repo: ArcRepository,
  params: {
    userId: string;
    approvalId: string;
    actionType?: string;
    payload?: Record<string, unknown>;
    expectedPayloadHash?: string;
  }
): Promise<AgentApprovalRecord> {
  const record = await repo.getById('agent_approvals', params.userId, params.approvalId);
  if (!record) {
    throw new Error('Approval record not found.');
  }
  if (record.status === 'executed') {
    throw new ApprovalAlreadyExecutedError(record);
  }
  if (record.status === 'rejected' || record.status === 'cancelled') {
    throw new Error(`Action blocked by ARC Guard: approval is denied (${record.status}).`);
  }
  if (record.status !== 'approved') {
    throw new Error(`Action blocked by ARC Guard: approval status is "${record.status}".`);
  }
  if (Date.parse(record.expires_at) <= Date.now()) {
    if (repo.updateWhere) {
      await repo.updateWhere('agent_approvals', params.userId, record.id, { status: 'approved' }, { status: 'expired' });
    } else {
      await repo.update('agent_approvals', params.userId, record.id, { status: 'expired' });
    }
    throw new Error('Approved action expired before execution.');
  }

  const storedHash = computeApprovalPayloadHash(record.action_type, record.payload || {});
  if (storedHash !== record.payload_hash) {
    throw new Error('ARC Guard blocked execution: stored approval payload hash failed integrity check.');
  }
  if (params.expectedPayloadHash && params.expectedPayloadHash !== record.payload_hash) {
    throw new Error('ARC Guard blocked execution: approval binding hash mismatch.');
  }
  if (params.actionType !== undefined && params.payload !== undefined) {
    const candidateHash = computeApprovalPayloadHash(params.actionType, params.payload);
    if (candidateHash !== record.payload_hash) {
      throw new Error('ARC Guard blocked execution: payload differs from approved preview.');
    }
  }
  return record;
}

export async function markApprovalExecuted(
  repo: ArcRepository,
  params: { userId: string; approvalId: string }
): Promise<AgentApprovalRecord | null> {
  const patch: Partial<AgentApprovalRecord> = {
    status: 'executed',
    executed_at: new Date().toISOString(),
  };
  return repo.updateWhere
    ? repo.updateWhere('agent_approvals', params.userId, params.approvalId, { status: 'approved' }, patch)
    : repo.update('agent_approvals', params.userId, params.approvalId, patch);
}

export async function verifyAndConsumeApprovedAction(
  repo: ArcRepository,
  params: {
    userId: string;
    approvalId: string;
    actionType: string;
    payload: Record<string, unknown>;
  }
): Promise<AgentApprovalRecord> {
  const record = await verifyApprovedAuthorization(repo, params);

  const patch: Partial<AgentApprovalRecord> = {
    status: 'executed',
    executed_at: new Date().toISOString(),
  };
  const updated = repo.updateWhere
    ? await repo.updateWhere('agent_approvals', params.userId, record.id, { status: 'approved' }, patch)
    : await repo.update('agent_approvals', params.userId, record.id, patch);
  if (!updated) {
    const latest = await repo.getById('agent_approvals', params.userId, record.id);
    if (latest?.status === 'executed') {
      throw new ApprovalAlreadyExecutedError(latest);
    }
    throw new Error('Failed to mark approval as executed.');
  }
  return updated;
}
