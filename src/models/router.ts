import { z } from 'zod';
import {
  arcModelRequestSchema,
  type ArcModelRequest,
  type ArcModelResponse,
} from '@/core/contracts';
import { PROVIDER_ADAPTERS, type ModelProviderAdapter } from '@/models/adapters';
import { MODEL_REGISTRY, PROVIDER_REGISTRY } from '@/models/registry';
import type {
  ModelCapability,
  ModelProviderId,
  ProviderHealthStatus,
  UsageMetricRecord,
} from '@/models/types';

export interface RouteCandidate {
  provider: ModelProviderId;
  model: string;
  reason: string;
}

const usageHistory: UsageMetricRecord[] = [];
const MAX_USAGE_HISTORY = 200;

export function getRecentModelUsage(limit = 30): UsageMetricRecord[] {
  return usageHistory.slice(-limit).reverse();
}

export function selectModelRoute(
  req: Pick<
    ArcModelRequest,
    'complexity' | 'privacyMode' | 'preferredProvider' | 'preferredModel' | 'strictProvider'
  >,
  adapters: Record<ModelProviderId, ModelProviderAdapter> = PROVIDER_ADAPTERS
): RouteCandidate[] {
  const candidates: RouteCandidate[] = [];
  const pushUnique = (provider: ModelProviderId, model: string, reason: string) => {
    if (!adapters[provider]?.isConfigured()) return;
    if (!candidates.some((c) => c.provider === provider && c.model === model)) {
      candidates.push({ provider, model, reason });
    }
  };

  if (req.preferredProvider && req.preferredProvider in adapters) {
    const p = req.preferredProvider as ModelProviderId;
    if (!(req.privacyMode === 'local_only' && !PROVIDER_REGISTRY[p].isLocal)) {
      if (req.strictProvider && !adapters[p]?.isConfigured()) {
        return [];
      }
      pushUnique(
        p,
        req.preferredModel || PROVIDER_REGISTRY[p].defaultModel,
        'User-selected preferred provider/model'
      );
      if (req.strictProvider) {
        return candidates;
      }
    } else if (req.strictProvider) {
      return [];
    }
  }

  const desiredCap: ModelCapability =
    req.complexity === 'simple'
      ? 'fast'
      : req.complexity === 'coding'
        ? 'coding'
        : req.complexity === 'reasoning'
          ? 'reasoning'
          : req.complexity === 'vision'
            ? 'vision'
            : 'chat';

  const matchingSpecs = MODEL_REGISTRY.filter((spec) => {
    if (req.privacyMode === 'local_only' && !spec.isLocal) return false;
    return spec.capabilities.includes(desiredCap);
  }).sort((a, b) => {
    if (req.privacyMode === 'local_only') {
      return Number(b.isLocal) - Number(a.isLocal);
    }
    if (req.complexity === 'simple') {
      const rank = { ultra_fast: 0, fast: 1, medium: 2, slow: 3 };
      return rank[a.latencyTier] - rank[b.latencyTier];
    }
    if (req.complexity === 'reasoning' || req.complexity === 'coding') {
      const aStrong = a.capabilities.includes(req.complexity) ? 0 : 1;
      const bStrong = b.capabilities.includes(req.complexity) ? 0 : 1;
      return aStrong - bStrong || a.inputCostPerMillionUsd - b.inputCostPerMillionUsd;
    }
    return a.inputCostPerMillionUsd - b.inputCostPerMillionUsd;
  });

  for (const spec of matchingSpecs) {
    pushUnique(
      spec.provider,
      spec.id,
      `Matched complexity="${req.complexity}", capability="${desiredCap}", privacy="${req.privacyMode}"`
    );
  }

  // Fallback to any configured provider matching privacy mode
  for (const [id, adapter] of Object.entries(adapters) as Array<[ModelProviderId, ModelProviderAdapter]>) {
    if (!adapter.isConfigured()) continue;
    if (req.privacyMode === 'local_only' && !PROVIDER_REGISTRY[id].isLocal) continue;
    pushUnique(id, PROVIDER_REGISTRY[id].defaultModel, 'Fallback configured provider');
  }

  return candidates;
}

export async function routeAndCompleteModel(
  rawReq: ArcModelRequest,
  options?: {
    adapters?: Record<ModelProviderId, ModelProviderAdapter>;
    maxRetriesPerProvider?: number;
  }
): Promise<ArcModelResponse> {
  const req = arcModelRequestSchema.parse(rawReq);
  const adapters = options?.adapters || PROVIDER_ADAPTERS;
  const maxRetries = options?.maxRetriesPerProvider ?? 1;
  const route = selectModelRoute(req, adapters);

  if (route.length === 0) {
    if (req.strictProvider && req.preferredProvider && req.preferredProvider in PROVIDER_REGISTRY) {
      const desc = PROVIDER_REGISTRY[req.preferredProvider as ModelProviderId];
      if (req.privacyMode === 'local_only' && !desc.isLocal) {
        throw new Error(
          `Selected provider "${desc.displayName}" is a cloud provider and is blocked under privacyMode="local_only". Configure Ollama (OLLAMA_BASE_URL) or a local OpenAI-compatible model.`
        );
      }
      throw new Error(
        `Selected AI provider "${desc.displayName}" is unavailable or unconfigured (${desc.envHint}). Configure credentials in .env.local or switch providers in Settings -> Models.`
      );
    }
    throw new Error(
      req.privacyMode === 'local_only'
        ? 'No local AI provider (Ollama or Local OpenAI-Compatible) is configured.'
        : 'No AI model provider is configured. Add GROQ_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, or OLLAMA_BASE_URL.'
    );
  }

  const errors: string[] = [];
  for (let i = 0; i < route.length; i++) {
    const candidate = route[i];
    const adapter = adapters[candidate.provider];
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await adapter.complete(candidate.model, req);
        const result: ArcModelResponse = {
          ...res,
          fallbackUsed: i > 0,
        };
        usageHistory.push({
          timestamp: new Date().toISOString(),
          provider: candidate.provider,
          model: result.model,
          promptTokens: result.usage?.promptTokens ?? 0,
          completionTokens: result.usage?.completionTokens ?? 0,
          totalTokens: result.usage?.totalTokens ?? 0,
          estimatedCostUsd: result.usage?.estimatedCostUsd ?? 0,
          latencyMs: result.latencyMs,
        });
        if (usageHistory.length > MAX_USAGE_HISTORY) {
          usageHistory.splice(0, usageHistory.length - MAX_USAGE_HISTORY);
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Provider call failed';
        errors.push(`${candidate.provider}/${candidate.model}: ${msg}`);
      }
    }
  }

  throw new Error(`All configured model routes failed: ${errors.join(' | ')}`);
}

export async function routeAndCompleteStructuredJson<T>(
  rawReq: ArcModelRequest,
  schema: z.ZodType<T>,
  options?: { adapters?: Record<ModelProviderId, ModelProviderAdapter> }
): Promise<{ data: T; response: ArcModelResponse }> {
  const response = await routeAndCompleteModel({ ...rawReq, requireJson: true }, options);
  const trimmed = response.content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonText = fenced ? fenced[1].trim() : trimmed;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    throw new Error(`Model ${response.provider}/${response.model} returned invalid JSON.`);
  }
  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    throw new Error(
      `Model output failed schema validation: ${validated.error.issues[0]?.message || 'Invalid shape'}`
    );
  }
  return { data: validated.data, response };
}

export async function listProviderHealthStatuses(
  adapters: Record<ModelProviderId, ModelProviderAdapter> = PROVIDER_ADAPTERS
): Promise<ProviderHealthStatus[]> {
  return Promise.all(Object.values(adapters).map((a) => a.healthCheck()));
}
