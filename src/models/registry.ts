import { DEFAULT_GROQ_MODEL, RETIRED_GROQ_MODELS } from '@/lib/config';
import type { ModelProviderId, RegisteredModelSpec } from '@/models/types';

export interface ProviderDescriptor {
  id: ModelProviderId;
  displayName: string;
  isLocal: boolean;
  envHint: string;
  defaultModel: string;
}

export const PROVIDER_REGISTRY: Record<ModelProviderId, ProviderDescriptor> = {
  groq: {
    id: 'groq',
    displayName: 'Groq Cloud',
    isLocal: false,
    envHint: 'GROQ_API_KEY',
    defaultModel: DEFAULT_GROQ_MODEL,
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    isLocal: false,
    envHint: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o-mini',
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic Claude',
    isLocal: false,
    envHint: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-3-5-sonnet-latest',
  },
  gemini: {
    id: 'gemini',
    displayName: 'Google Gemini',
    isLocal: false,
    envHint: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.5-flash',
  },
  ollama: {
    id: 'ollama',
    displayName: 'Ollama (Local)',
    isLocal: true,
    envHint: 'OLLAMA_BASE_URL',
    defaultModel: 'qwen2.5:7b',
  },
  openai_compatible: {
    id: 'openai_compatible',
    displayName: 'Local OpenAI-Compatible',
    isLocal: true,
    envHint: 'ARC_LOCAL_LLM_BASE_URL',
    defaultModel: 'local-default',
  },
};

export const MODEL_REGISTRY: RegisteredModelSpec[] = [
  {
    id: DEFAULT_GROQ_MODEL,
    provider: 'groq',
    displayName: 'GPT-OSS 120B (Groq)',
    capabilities: ['chat', 'reasoning', 'coding', 'json'],
    contextWindow: 131072,
    latencyTier: 'fast',
    costTier: 'low',
    inputCostPerMillionUsd: 0.15,
    outputCostPerMillionUsd: 0.6,
    isLocal: false,
  },
  {
    id: 'llama-3.1-8b-instant',
    provider: 'groq',
    displayName: 'Llama 3.1 8B Instant (Groq)',
    capabilities: ['chat', 'fast', 'json'],
    contextWindow: 131072,
    latencyTier: 'ultra_fast',
    costTier: 'low',
    inputCostPerMillionUsd: 0.05,
    outputCostPerMillionUsd: 0.08,
    isLocal: false,
  },
  {
    id: 'gpt-4o-mini',
    provider: 'openai',
    displayName: 'GPT-4o Mini',
    capabilities: ['chat', 'fast', 'vision', 'json'],
    contextWindow: 128000,
    latencyTier: 'fast',
    costTier: 'low',
    inputCostPerMillionUsd: 0.15,
    outputCostPerMillionUsd: 0.6,
    isLocal: false,
  },
  {
    id: 'o3-mini',
    provider: 'openai',
    displayName: 'OpenAI o3-mini',
    capabilities: ['reasoning', 'coding', 'json'],
    contextWindow: 200000,
    latencyTier: 'medium',
    costTier: 'medium',
    inputCostPerMillionUsd: 1.1,
    outputCostPerMillionUsd: 4.4,
    isLocal: false,
  },
  {
    id: 'claude-3-5-sonnet-latest',
    provider: 'anthropic',
    displayName: 'Claude 3.5 Sonnet',
    capabilities: ['chat', 'reasoning', 'coding', 'vision', 'json'],
    contextWindow: 200000,
    latencyTier: 'medium',
    costTier: 'high',
    inputCostPerMillionUsd: 3.0,
    outputCostPerMillionUsd: 15.0,
    isLocal: false,
  },
  {
    id: 'claude-3-5-haiku-latest',
    provider: 'anthropic',
    displayName: 'Claude 3.5 Haiku',
    capabilities: ['chat', 'fast', 'json'],
    contextWindow: 200000,
    latencyTier: 'fast',
    costTier: 'low',
    inputCostPerMillionUsd: 0.8,
    outputCostPerMillionUsd: 4.0,
    isLocal: false,
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    displayName: 'Gemini 2.5 Flash',
    capabilities: ['chat', 'fast', 'vision', 'json'],
    contextWindow: 1000000,
    latencyTier: 'fast',
    costTier: 'low',
    inputCostPerMillionUsd: 0.15,
    outputCostPerMillionUsd: 0.6,
    isLocal: false,
  },
  {
    id: 'gemini-2.5-pro',
    provider: 'gemini',
    displayName: 'Gemini 2.5 Pro',
    capabilities: ['chat', 'reasoning', 'coding', 'vision', 'json'],
    contextWindow: 1000000,
    latencyTier: 'medium',
    costTier: 'medium',
    inputCostPerMillionUsd: 1.25,
    outputCostPerMillionUsd: 10.0,
    isLocal: false,
  },
  {
    id: 'qwen2.5:7b',
    provider: 'ollama',
    displayName: 'Qwen 2.5 7B (Ollama Local)',
    capabilities: ['chat', 'fast', 'coding', 'json'],
    contextWindow: 32768,
    latencyTier: 'medium',
    costTier: 'free_local',
    inputCostPerMillionUsd: 0,
    outputCostPerMillionUsd: 0,
    isLocal: true,
  },
  {
    id: 'local-default',
    provider: 'openai_compatible',
    displayName: 'Local OpenAI-Compatible Endpoint',
    capabilities: ['chat', 'fast', 'coding', 'json'],
    contextWindow: 32768,
    latencyTier: 'medium',
    costTier: 'free_local',
    inputCostPerMillionUsd: 0,
    outputCostPerMillionUsd: 0,
    isLocal: true,
  },
];

export function isProviderConfigured(provider: ModelProviderId): boolean {
  switch (provider) {
    case 'groq':
      return Boolean(process.env.GROQ_API_KEY?.trim());
    case 'openai':
      return Boolean(process.env.OPENAI_API_KEY?.trim());
    case 'anthropic':
      return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    case 'gemini':
      return Boolean(process.env.GEMINI_API_KEY?.trim());
    case 'ollama':
      return Boolean(process.env.OLLAMA_BASE_URL?.trim() || process.env.ARC_ENABLE_OLLAMA === 'true');
    case 'openai_compatible':
      return Boolean(process.env.ARC_LOCAL_LLM_BASE_URL?.trim());
    default:
      return false;
  }
}

export function getRegisteredModel(modelId: string, provider?: ModelProviderId): RegisteredModelSpec | null {
  const clean = RETIRED_GROQ_MODELS.has(modelId) ? DEFAULT_GROQ_MODEL : modelId;
  return (
    MODEL_REGISTRY.find(
      (m) => m.id === clean && (!provider || m.provider === provider)
    ) || null
  );
}

export function estimateTokenCostUsd(
  spec: RegisteredModelSpec | null,
  promptTokens: number,
  completionTokens: number
): number {
  if (!spec) return 0;
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * spec.inputCostPerMillionUsd;
  const outCost = (Math.max(0, completionTokens) / 1_000_000) * spec.outputCostPerMillionUsd;
  return Math.round((inCost + outCost) * 1_000_000) / 1_000_000;
}
