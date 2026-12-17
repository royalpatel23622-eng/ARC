import { z } from 'zod';

export const FREEFALL_COMPAT_VERSION = '0.2.0';

export const FREEFALL_MODES = ['dry-run', 'background', 'drive', 'guide'] as const;
export type FreefallMode = (typeof FREEFALL_MODES)[number];

export const FREEFALL_VERIFIED_TOOLS = [
  'freefall_observe',
  'freefall_run_task',
  'freefall_task_status',
  'freefall_tasks',
  'freefall_act',
  'freefall_point',
  'freefall_decide',
  'freefall_stop',
  'freefall_set_mode',
] as const;
export type FreefallToolName = (typeof FREEFALL_VERIFIED_TOOLS)[number];

export const freefallDecisionQuestionSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['predicate', 'choice', 'score']),
  instructions: z.string().min(1),
  options: z.array(z.string()).nullable().optional(),
  levels: z.number().int().min(2).max(10).nullable().optional(),
});
export type FreefallDecisionQuestion = z.infer<typeof freefallDecisionQuestionSchema>;

export const freefallRunTaskInputSchema = z.object({
  text: z.string().min(1).max(2000),
  mode: z.enum(FREEFALL_MODES).nullable().optional(),
  provider: z.string().nullable().optional(),
  decider: z.string().nullable().optional(),
});

export interface FreefallObserveResult {
  frame_seq?: number;
  seq?: number;
  mode?: FreefallMode;
  label?: string;
  tasks?: unknown[];
  jpegBase64?: string;
  rawMetadata: Record<string, unknown>;
}

export interface FreefallHealthInfo {
  installed: boolean;
  connected: boolean;
  transportMode: 'stdio' | 'http' | 'mock' | 'unavailable';
  versionPin: string;
  platform: string;
  windowsPreviewNote: string;
  binaryPath: string | null;
  lastError: string | null;
}

export type DesktopLifecycleState =
  | 'Disconnected'
  | 'Starting'
  | 'Initializing'
  | 'Ready'
  | 'Running'
  | 'Waiting for approval'
  | 'Completed'
  | 'Failed'
  | 'Interrupted';

export type DesktopTaskLifecycleState =
  | 'starting'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'cancelled'
  | 'timed_out';

export interface DesktopRuntimeDiagnosticsDto {
  installed: boolean;
  connected: boolean;
  state: DesktopLifecycleState;
  transportMode: 'stdio' | 'http' | 'unavailable';
  binaryPath: string | null;
  windowsExePath: string | null;
  discoveredTools: string[];
  brainRunning: boolean;
  brainManagedByArc: boolean;
  brainUrl: string;
  controlFilePresent: boolean;
  windowsClientRunning: boolean;
  provider: string;
  decider: string;
  mode: FreefallMode;
  ollamaReachable: boolean;
  ollamaModelAvailable: boolean;
  ollamaSizeVram: number | null;
  validationErrors: string[];
  restartAttempts: number;
  lastError: string | null;
}

export interface DesktopTaskDiagnosticEntryDto {
  correlationId: string;
  taskId: string | null;
  executionId?: string | null;
  commandSummary: string;
  mode: FreefallMode;
  provider: string;
  state: 'Starting' | 'Running' | 'Completed' | 'Failed' | 'Interrupted';
  lifecycleState?: DesktopTaskLifecycleState;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  actionsDispatched?: number;
  notes: string[];
  error: string | null;
  diagnostics?: {
    taskId?: string | null;
    executionId?: string | null;
    localAgentConnected?: boolean;
    freefallMcpConnected?: boolean;
    modeBeforeExecution?: FreefallMode;
    requestedMode?: FreefallMode;
    modeSwitchResult?: { ok: boolean; mode?: FreefallMode; error?: string };
    actionsDispatched?: number;
    postActionScreenshotAt?: string | null;
    verificationResult?: {
      verified: boolean;
      observed: string;
      model: string;
      width: number;
      height: number;
      durationMs: number;
    } | null;
  };
}

export interface DesktopVisionDescribeResult {
  ok: boolean;
  seq?: number | null;
  mode?: string | null;
  label?: string | null;
  imageBytes?: number;
  width?: number;
  height?: number;
  model?: string;
  provider?: 'ollama';
  durationMs?: number;
  description?: string;
  error?: string;
}

export interface FreefallMcpToolResponse {
  content: Array<{
    type: 'text' | 'image';
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  isError?: boolean;
  structuredContent?: unknown;
}
