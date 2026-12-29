import fs from 'node:fs';
import path from 'node:path';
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

export interface DailyAiBudgetConfig {
  maxRequests?: number;
  maxTokens?: number;
}

export class AiBudgetExceededError extends Error {
  public readonly userId: string;
  public readonly limitKind: 'requests' | 'tokens';
  public readonly used: number;
  public readonly limit: number;

  constructor(userId: string, limitKind: 'requests' | 'tokens', used: number, limit: number) {
    super(
      `Daily AI ${limitKind} budget exceeded for user (${used}/${limit}). Adjust ARC_AI_DAILY_${limitKind === 'requests' ? 'REQUEST' : 'TOKEN'}_LIMIT or wait until UTC midnight.`
    );
    this.name = 'AiBudgetExceededError';
    this.userId = userId;
    this.limitKind = limitKind;
    this.used = used;
    this.limit = limit;
  }
}

const MAX_USAGE_HISTORY_PER_USER = 200;
const MAX_TOTAL_USAGE_HISTORY = 2000;
const usageCacheByFile = new Map<string, UsageMetricRecord[]>();

function getUsageStoreFile(): string {
  const dir = process.env.ARC_DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), '.arc-data');
  return path.join(/*turbopackIgnore: true*/ dir, 'ai-usage.json');
}

function loadUsageHistory(): UsageMetricRecord[] {
  const file = getUsageStoreFile();
  const cached = usageCacheByFile.get(file);
  if (cached) return cached;
  try {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ file, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    const rows = Array.isArray(parsed) ? (parsed as UsageMetricRecord[]) : [];
    usageCacheByFile.set(file, rows);
    return rows;
  } catch {
    const empty: UsageMetricRecord[] = [];
    usageCacheByFile.set(file, empty);
    return empty;
  }
}

function persistUsageHistory(rows: UsageMetricRecord[]): void {
  const file = getUsageStoreFile();
  usageCacheByFile.set(file, rows);
  try {
    fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(/*turbopackIgnore: true*/ tmp, JSON.stringify(rows, null, 2), 'utf8');
    fs.renameSync(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ file);
  } catch {
    // Non-fatal in read-only serverless filesystems; in-memory cache still tracks usage.
  }
}

export function recordModelUsageMetric(entry: UsageMetricRecord): void {
  const rows = loadUsageHistory();
  rows.push(entry);

  // Enforce per-user and global bounds so storage cannot grow unboundedly
  if (entry.userId) {
    let userCount = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].userId === entry.userId) {
        userCount += 1;
        if (userCount > MAX_USAGE_HISTORY_PER_USER) {
          rows.splice(i, 1);
        }
      }
    }
  }
  if (rows.length > MAX_TOTAL_USAGE_HISTORY) {
    rows.splice(0, rows.length - MAX_TOTAL_USAGE_HISTORY);
  }
  persistUsageHistory(rows);
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function assertUserAiBudget(userId?: string, override?: DailyAiBudgetConfig): void {
  if (!userId) return;
  const budget = resolveDailyBudget(override);
  const todayTotals = getUserDailyUsageTotals(userId);
  if (budget.maxRequests > 0 && todayTotals.requests >= budget.maxRequests) {
    throw new AiBudgetExceededError(userId, 'requests', todayTotals.requests, budget.maxRequests);
  }
  if (budget.maxTokens > 0 && todayTotals.tokens >= budget.maxTokens) {
    throw new AiBudgetExceededError(userId, 'tokens', todayTotals.tokens, budget.maxTokens);
  }
}

function resolveDailyBudget(override?: DailyAiBudgetConfig): {
  maxRequests: number;
  maxTokens: number;
} {
  const envReq = Number(process.env.ARC_AI_DAILY_REQUEST_LIMIT);
  const envTok = Number(process.env.ARC_AI_DAILY_TOKEN_LIMIT);
  return {
    maxRequests:
      override?.maxRequests !== undefined
        ? override.maxRequests
        : Number.isFinite(envReq) && envReq >= 0
          ? envReq
          : 500,
    maxTokens:
      override?.maxTokens !== undefined
        ? override.maxTokens
        : Number.isFinite(envTok) && envTok >= 0
          ? envTok
          : 250_000,
  };
}

function getUserDailyUsageTotals(userId: string, nowIso = new Date().toISOString()) {
  const dayPrefix = nowIso.slice(0, 10);
  const rows = loadUsageHistory();
  let requests = 0;
  let tokens = 0;
  for (const u of rows) {
    if (u.userId === userId && u.timestamp.startsWith(dayPrefix)) {
      requests += 1;
      tokens += u.totalTokens;
    }
  }
  return { requests, tokens, day: dayPrefix };
}

export function getRecentModelUsage(limit = 30, userId?: string): UsageMetricRecord[] {
  const rows = loadUsageHistory();
  const scoped = userId ? rows.filter((u) => u.userId === userId) : rows;
  return scoped.slice(-limit).reverse();
}

export function getUsageDashboardSummary(userId?: string) {
  const rows = loadUsageHistory();
  const scoped = userId ? rows.filter((u) => u.userId === userId) : rows;
  const byModel = new Map<
    string,
    { provider: string; model: string; requests: number; totalTokens: number; estimatedCostUsd: number }
  >();
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const u of scoped) {
    totalTokens += u.totalTokens;
    totalCostUsd += u.estimatedCostUsd;
    const key = `${u.provider}/${u.model}`;
    const existing = byModel.get(key) || {
      provider: u.provider,
      model: u.model,
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    existing.requests += 1;
    existing.totalTokens += u.totalTokens;
    existing.estimatedCostUsd += u.estimatedCostUsd;
    byModel.set(key, existing);
  }
  const budget = resolveDailyBudget();
  const todayTotals = userId ? getUserDailyUsageTotals(userId) : null;
  return {
    scope: userId ? 'user' : 'process',
    totalRequests: scoped.length,
    totalTokens,
    estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
    historyLimit: MAX_USAGE_HISTORY_PER_USER,
    dailyBudget: {
      maxRequests: budget.maxRequests,
      maxTokens: budget.maxTokens,
      usedRequestsToday: todayTotals?.requests ?? 0,
      usedTokensToday: todayTotals?.tokens ?? 0,
    },
    byModel: Array.from(byModel.values()).sort((a, b) => b.requests - a.requests),
    configuredProviders: Object.entries(PROVIDER_ADAPTERS)
      .filter(([, adapter]) => adapter.isConfigured())
      .map(([id]) => id),
    recent: getRecentModelUsage(15, userId),
  };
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
    userId?: string;
    dailyBudget?: DailyAiBudgetConfig;
  }
): Promise<ArcModelResponse> {
  const req = arcModelRequestSchema.parse(rawReq);
  const adapters = options?.adapters || PROVIDER_ADAPTERS;
  const maxRetries = options?.maxRetriesPerProvider ?? 1;
  const userId = options?.userId;

  assertUserAiBudget(userId, options?.dailyBudget);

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
        recordModelUsageMetric({
          userId,
          timestamp: new Date().toISOString(),
          provider: candidate.provider,
          model: result.model,
          promptTokens: result.usage?.promptTokens ?? 0,
          completionTokens: result.usage?.completionTokens ?? 0,
          totalTokens: result.usage?.totalTokens ?? 0,
          estimatedCostUsd: result.usage?.estimatedCostUsd ?? 0,
          latencyMs: result.latencyMs,
        });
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
  options?: {
    adapters?: Record<ModelProviderId, ModelProviderAdapter>;
    userId?: string;
    dailyBudget?: DailyAiBudgetConfig;
  }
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
