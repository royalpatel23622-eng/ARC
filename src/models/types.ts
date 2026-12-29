export type ModelProviderId =
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'ollama'
  | 'openai_compatible';

export type ModelCapability = 'chat' | 'fast' | 'reasoning' | 'coding' | 'vision' | 'json';

export interface RegisteredModelSpec {
  id: string;
  provider: ModelProviderId;
  displayName: string;
  capabilities: ModelCapability[];
  contextWindow: number;
  latencyTier: 'ultra_fast' | 'fast' | 'medium' | 'slow';
  costTier: 'free_local' | 'low' | 'medium' | 'high';
  inputCostPerMillionUsd: number;
  outputCostPerMillionUsd: number;
  isLocal: boolean;
}

export interface ProviderHealthStatus {
  provider: ModelProviderId;
  displayName: string;
  configured: boolean;
  isLocal: boolean;
  healthy: boolean;
  statusNote: string;
  defaultModel: string;
  checkedAt: string;
}

export interface UsageMetricRecord {
  userId?: string;
  timestamp: string;
  provider: ModelProviderId;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
}
