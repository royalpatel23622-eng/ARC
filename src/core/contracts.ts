import { z } from 'zod';
import type {
  AgentApprovalCategory,
  AgentApprovalStatus,
  ArcOsTaskStatus,
  ArcRiskLevel,
} from '@/lib/types';

export const ARC_TASK_STATUSES = [
  'created',
  'planning',
  'awaiting_approval',
  'approved',
  'executing',
  'verifying',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
] as const;

export type ArcTaskStatus = ArcOsTaskStatus;

export const arcTaskStatusSchema = z.enum(ARC_TASK_STATUSES);

export const ARC_RISK_LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4', 'L5'] as const;
export const arcRiskLevelSchema = z.enum(ARC_RISK_LEVELS);

export const arcPlanStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(240),
  toolName: z.string().max(120).optional(),
  skillId: z.string().max(80).optional(),
  riskLevel: arcRiskLevelSchema.default('L1'),
  status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped']).default('pending'),
  note: z.string().max(500).optional(),
});

export type ArcPlanStep = z.infer<typeof arcPlanStepSchema>;

export const arcTaskSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  title: z.string().trim().min(1).max(240),
  rawCommand: z.string().trim().min(1).max(4000),
  status: arcTaskStatusSchema,
  riskLevel: arcRiskLevelSchema,
  domain: z.string().min(1).max(60).default('Personal'),
  skillId: z.string().nullable().default(null),
  selectedProvider: z.string().nullable().default(null),
  selectedModel: z.string().nullable().default(null),
  planSteps: z.array(arcPlanStepSchema).default([]),
  executionContext: z.record(z.string(), z.unknown()).default({}),
  verificationResult: z.record(z.string(), z.unknown()).nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  idempotencyKey: z.string().nullable().default(null),
  startedAt: z.string().nullable().default(null),
  completedAt: z.string().nullable().default(null),
  expiresAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ArcTask = z.infer<typeof arcTaskSchema>;

export const arcPermissionSchema = z.object({
  actionType: z.string().min(1).max(120),
  category: z.enum([
    'tool_execution',
    'desktop_action',
    'messaging_send',
    'email_send',
    'file_write',
    'deletion',
    'automation',
  ]),
  riskLevel: arcRiskLevelSchema,
  requiresApproval: z.boolean(),
  allowedDirectories: z.array(z.string()).default([]),
  scopeSummary: z.string().max(400).default(''),
});

export type ArcPermission = z.infer<typeof arcPermissionSchema>;

export const arcApprovalSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  taskId: z.string().nullable(),
  category: z.enum([
    'tool_execution',
    'desktop_action',
    'messaging_send',
    'email_send',
    'file_write',
    'deletion',
    'automation',
  ]) as z.ZodType<AgentApprovalCategory>,
  riskLevel: arcRiskLevelSchema,
  title: z.string().min(1).max(240),
  summary: z.string().min(1).max(1000),
  actionType: z.string().min(1).max(120),
  payload: z.record(z.string(), z.unknown()),
  payloadHash: z.string().min(16),
  scopeSummary: z.string().max(400),
  status: z.enum([
    'pending',
    'approved',
    'rejected',
    'expired',
    'executed',
    'cancelled',
  ]) as z.ZodType<AgentApprovalStatus>,
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  executedAt: z.string().nullable(),
  decisionChannel: z.enum(['ui', 'voice', 'orb', 'api']),
});

export type ArcApproval = z.infer<typeof arcApprovalSchema>;

export type SemanticApprovalStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'executed';

export type ArcExecutionState =
  | 'blocked'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'verification_failed';

export interface ArcExecutionContext {
  taskId: string;
  userId: string;
  userEmail: string;
  timeZone: string;
  sourceChannel: 'web' | 'voice' | 'orb' | 'cron' | 'api';
  privacyMode: 'hybrid' | 'local_only' | 'cloud_preferred';
  allowedDirectories: string[];
  maxActions: number;
  timeoutMs: number;
  approvalId?: string | null;
  executionId?: string | null;
  signal?: AbortSignal;
}

export interface ArcExecutionResult {
  taskId: string;
  status: ArcTaskStatus;
  approvalStatus?: SemanticApprovalStatus;
  executionState?: ArcExecutionState;
  executionId?: string | null;
  alreadyDispatched?: boolean;
  canRetry?: boolean;
  summary: string;
  data?: Record<string, unknown>;
  evidence: Array<{
    type: string;
    label: string;
    detail?: string;
    source?: string;
  }>;
  verified: boolean;
  approvalRequired?: ArcApproval | null;
  error?: string | null;
}

export interface ArcTool<TInput = Record<string, unknown>, TOutput = unknown> {
  name: string;
  description: string;
  riskLevel: ArcRiskLevel;
  requiresApproval: boolean;
  inputSchema: z.ZodType<TInput>;
  execute(input: TInput, ctx: ArcExecutionContext): Promise<TOutput>;
}

export interface ArcSkillResult {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  evidence: Array<{
    type: string;
    label: string;
    detail?: string;
    source?: string;
  }>;
  pendingApproval?: {
    category: AgentApprovalCategory;
    riskLevel: ArcRiskLevel;
    title: string;
    summary: string;
    actionType: string;
    payload: Record<string, unknown>;
    scopeSummary: string;
  } | null;
  verified: boolean;
  error?: string;
}

export interface ArcSkill<TInput = Record<string, unknown>> {
  id: string;
  name: string;
  description: string;
  version: string;
  defaultRiskLevel: ArcRiskLevel;
  requiredPermissions: ArcPermission[];
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<ArcSkillResult>;
  tools: ArcTool[];
  execute(input: TInput, ctx: ArcExecutionContext): Promise<ArcSkillResult>;
}

export const arcAgentEventSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  taskId: z.string().min(1),
  eventType: z.string().min(1),
  fromStatus: arcTaskStatusSchema.nullable(),
  toStatus: arcTaskStatusSchema.nullable(),
  message: z.string(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string(),
});

export type ArcAgentEvent = z.infer<typeof arcAgentEventSchema>;

export const arcModelRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string(),
      })
    )
    .min(1),
  complexity: z.enum(['simple', 'balanced', 'reasoning', 'coding', 'vision']).default('balanced'),
  privacyMode: z.enum(['hybrid', 'local_only', 'cloud_preferred']).default('hybrid'),
  preferredProvider: z.string().optional(),
  preferredModel: z.string().optional(),
  strictProvider: z.boolean().optional().default(false),
  requireJson: z.boolean().optional().default(false),
  temperature: z.number().min(0).max(2).optional().default(0.2),
  maxTokens: z.number().int().positive().max(32768).optional().default(2048),
  timeoutMs: z.number().int().positive().max(120000).optional().default(25000),
});

export type ArcModelRequest = z.input<typeof arcModelRequestSchema>;
export type ParsedArcModelRequest = z.infer<typeof arcModelRequestSchema>;

export const arcModelResponseSchema = z.object({
  content: z.string(),
  provider: z.string(),
  model: z.string(),
  latencyMs: z.number().nonnegative(),
  usage: z
    .object({
      promptTokens: z.number().int().nonnegative(),
      completionTokens: z.number().int().nonnegative(),
      totalTokens: z.number().int().nonnegative(),
      estimatedCostUsd: z.number().nonnegative(),
    })
    .optional(),
  fallbackUsed: z.boolean().default(false),
});

export type ArcModelResponse = z.infer<typeof arcModelResponseSchema>;
