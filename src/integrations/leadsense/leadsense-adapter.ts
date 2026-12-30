import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeIntegrationFetch } from '@/lib/integrations/ssrf-guard';
import type {
  LeadSenseHealthStatus,
  LeadSensePipelineSnapshot,
  LeadSenseProspectSummary,
  LeadSenseWebsiteAuditResult,
} from '@/integrations/leadsense/types';

export const LEADSENSE_ENDPOINTS = {
  health: '/api/health',
  arcSummary: '/api/integrations/arc/summary',
  opportunities: '/api/opportunities/search',
  salesClients: '/api/sales/clients',
  salesActivities: '/api/sales/activities',
  salesReminders: '/api/sales/reminders',
  prospects: '/api/prospects',
  websiteIntelligence: '/api/website-intelligence/analyze',
  tasks: '/api/tasks',
} as const;

const LEADSENSE_SUMMARY_CACHE = new Map<string, { snapshot: LeadSensePipelineSnapshot; cachedAt: string }>();

export function clearLeadSenseCacheForTests(): void {
  LEADSENSE_SUMMARY_CACHE.clear();
}

function cacheKeyFor(cacheScope: string, baseUrl: string, apiToken: string): string | null {
  const scope = cacheScope.trim();
  if (!scope) return null; // Fail closed: never share cached summaries across unscoped callers
  return crypto.createHash('sha256').update(`${scope}|${baseUrl}|${apiToken}`).digest('hex');
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function isTransientError(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  return /aborted|timed out|timeout|fetch failed|econnreset|etimedout|socket hang up/i.test(err.message);
}

export class LeadSenseAdapter {
  private readonly baseUrl: string;
  private readonly apiToken: string;
  private readonly allowLoopback: boolean;
  private readonly cacheScope: string;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  private readonly healthTimeoutMs: number;
  private readonly summaryTimeoutMs: number;

  constructor(options?: {
    baseUrl?: string;
    apiToken?: string;
    allowLoopback?: boolean;
    cacheScope?: string;
    maxAttempts?: number;
    retryDelayMs?: number;
    healthTimeoutMs?: number;
    summaryTimeoutMs?: number;
  }) {
    this.baseUrl = (options?.baseUrl || process.env.LEADSENSE_API_URL || '').trim().replace(/\/$/, '');
    this.apiToken = (options?.apiToken || process.env.LEADSENSE_API_TOKEN || '').trim();
    this.allowLoopback = options?.allowLoopback ?? process.env.LEADSENSE_ALLOW_LOOPBACK === '1';
    this.cacheScope = (options?.cacheScope || '').trim();
    this.maxAttempts = Math.min(3, Math.max(1, options?.maxAttempts ?? 2));
    this.retryDelayMs = Math.max(0, options?.retryDelayMs ?? 400);
    this.healthTimeoutMs = Math.max(250, options?.healthTimeoutMs ?? 6000);
    this.summaryTimeoutMs = Math.max(250, options?.summaryTimeoutMs ?? 10000);
  }

  private async safeFetchWithRetry(
    endpointPath: string,
    init: Omit<RequestInit, 'signal'>,
    timeoutMs: number
  ): Promise<Response> {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        const res = await this.safeFetch(endpointPath, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!isRetryableStatus(res.status) || attempt === this.maxAttempts) {
          return res;
        }
      } catch (err) {
        lastErr = err;
        if (!isTransientError(err) || attempt === this.maxAttempts) {
          throw err;
        }
      }
      if (this.retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * attempt));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('LeadSense request failed.');
  }

  private safeFetch(endpointPath: string, init: RequestInit): Promise<Response> {
    return safeIntegrationFetch(`${this.baseUrl}${endpointPath}`, init, {
      allowLoopback: this.allowLoopback,
      requireHttps: !this.allowLoopback,
    });
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiToken) {
      headers.Authorization = `Bearer ${this.apiToken}`;
    }
    return headers;
  }

  async checkHealth(): Promise<LeadSenseHealthStatus> {
    const checkedAt = new Date().toISOString();
    if (!this.baseUrl) {
      return {
        state: 'unconfigured',
        configured: false,
        reachable: false,
        baseUrl: '',
        statusNote: 'Set LEADSENSE_API_URL (or configure in Agent Settings) to connect LeadSense.',
        checkedAt,
        endpoints: { ...LEADSENSE_ENDPOINTS },
      };
    }

    try {
      const res = await this.safeFetchWithRetry(
        LEADSENSE_ENDPOINTS.health,
        { headers: this.buildHeaders() },
        this.healthTimeoutMs
      );
      return {
        state: res.ok ? 'connected' : 'unavailable',
        configured: true,
        reachable: res.ok,
        baseUrl: this.baseUrl,
        statusNote: res.ok
          ? 'Connected to LeadSense API.'
          : `LeadSense responded with HTTP ${res.status}.`,
        checkedAt,
        endpoints: { ...LEADSENSE_ENDPOINTS },
      };
    } catch (err) {
      return {
        state: 'unavailable',
        configured: true,
        reachable: false,
        baseUrl: this.baseUrl,
        statusNote: err instanceof Error ? err.message : 'Unable to reach LeadSense server.',
        checkedAt,
        endpoints: { ...LEADSENSE_ENDPOINTS },
      };
    }
  }

  /**
   * Read-only live pipeline snapshot using ONLY verified LeadSense endpoints.
   * Failed or unconfigured endpoints report null + explicit error strings
   * so outages are never misrepresented as valid zero-value metrics.
   */
  async getPipelineSnapshot(): Promise<LeadSensePipelineSnapshot> {
    const checkedAt = new Date().toISOString();
    if (!this.baseUrl) {
      const health = await this.checkHealth();
      return {
        state: 'unconfigured',
        health,
        prospects: null,
        prospectsCount: null,
        prospectsError: 'LeadSense API URL is not configured.',
        stageDistribution: null,
        clientsCount: null,
        clientsError: null,
        remindersCount: null,
        remindersError: null,
        checkedAt,
      };
    }

    // When a dedicated integration token is configured, consume ONLY the read-only aggregate summary endpoint.
    if (this.apiToken) {
      return this.getArcReadonlySummarySnapshot(checkedAt);
    }

    const health = await this.checkHealth();
    if (!health.reachable) {
      return {
        state: 'unavailable',
        health,
        prospects: null,
        prospectsCount: null,
        prospectsError: health.statusNote,
        stageDistribution: null,
        clientsCount: null,
        clientsError: health.statusNote,
        remindersCount: null,
        remindersError: health.statusNote,
        checkedAt,
      };
    }

    const [prospectsRes, clientsRes, remindersRes] = await Promise.allSettled([
      this.listProspects(),
      this.fetchArrayCount(LEADSENSE_ENDPOINTS.salesClients, ['clients', 'items', 'data']),
      this.fetchArrayCount(LEADSENSE_ENDPOINTS.salesReminders, ['reminders', 'items', 'data']),
    ]);

    const prospects = prospectsRes.status === 'fulfilled' ? prospectsRes.value : null;
    const prospectsError =
      prospectsRes.status === 'rejected'
        ? prospectsRes.reason instanceof Error
          ? prospectsRes.reason.message
          : 'Failed to load prospects.'
        : null;

    let stageDistribution: Record<string, number> | null = null;
    if (prospects) {
      stageDistribution = {};
      for (const p of prospects) {
        const stage = p.stage || 'New Prospect';
        stageDistribution[stage] = (stageDistribution[stage] || 0) + 1;
      }
    }

    const clientsCount = clientsRes.status === 'fulfilled' ? clientsRes.value : null;
    const clientsError =
      clientsRes.status === 'rejected'
        ? clientsRes.reason instanceof Error
          ? clientsRes.reason.message
          : 'Failed to load clients.'
        : null;

    const remindersCount = remindersRes.status === 'fulfilled' ? remindersRes.value : null;
    const remindersError =
      remindersRes.status === 'rejected'
        ? remindersRes.reason instanceof Error
          ? remindersRes.reason.message
          : 'Failed to load reminders.'
        : null;

    const hasPartialError = Boolean(prospectsError || clientsError || remindersError);
    const state = hasPartialError
      ? prospects === null && clientsCount === null && remindersCount === null
        ? 'unavailable'
        : 'degraded'
      : 'connected';

    return {
      state,
      health: { ...health, state },
      prospects,
      prospectsCount: prospects ? prospects.length : null,
      prospectsError,
      stageDistribution,
      clientsCount,
      clientsError,
      remindersCount,
      remindersError,
      checkedAt,
    };
  }

  private async getArcReadonlySummarySnapshot(checkedAt: string): Promise<LeadSensePipelineSnapshot> {
    const cacheKey = cacheKeyFor(this.cacheScope, this.baseUrl, this.apiToken);
    const failSnapshot = (statusNote: string, allowCachedFallback = true): LeadSensePipelineSnapshot => {
      const cachedEntry = allowCachedFallback && cacheKey ? LEADSENSE_SUMMARY_CACHE.get(cacheKey) : undefined;
      if (cachedEntry) {
        return {
          ...cachedEntry.snapshot,
          state: 'degraded',
          health: {
            ...cachedEntry.snapshot.health,
            state: 'degraded',
            reachable: false,
            statusNote: `Using cached summary from ${cachedEntry.cachedAt} (${statusNote})`,
            checkedAt,
          },
          cached: true,
          stale: true,
          cachedAt: cachedEntry.cachedAt,
          lastError: statusNote,
          checkedAt,
        };
      }
      return {
        state: 'unavailable',
        health: {
          state: 'unavailable',
          configured: true,
          reachable: false,
          baseUrl: this.baseUrl,
          statusNote,
          checkedAt,
          endpoints: { ...LEADSENSE_ENDPOINTS },
        },
        prospects: null,
        prospectsCount: null,
        prospectsError: statusNote,
        stageDistribution: null,
        clientsCount: null,
        clientsError: statusNote,
        remindersCount: null,
        remindersError: statusNote,
        openOpportunities: null,
        dueFollowUps: null,
        pendingTasks: null,
        pipelineValueTotal: null,
        wonRevenueTotal: null,
        recentActivities7d: null,
        activityByKind7d: null,
        conversionRatePercent: null,
        readOnlyAggregate: true,
        cached: false,
        stale: false,
        lastError: statusNote,
        checkedAt,
      };
    };

    try {
      const res = await this.safeFetchWithRetry(
        LEADSENSE_ENDPOINTS.arcSummary,
        {
          headers: this.buildHeaders(),
          cache: 'no-store',
        },
        this.summaryTimeoutMs
      );
      if (!res.ok) {
        const hint =
          res.status === 401 || res.status === 403
            ? 'LeadSense rejected the integration token.'
            : res.status === 404
              ? 'LeadSense summary endpoint is not deployed or ARC_INTEGRATION_TOKEN is unset on LeadSense.'
              : res.status === 429
                ? 'LeadSense rate-limited or edge-challenged the request (HTTP 429).'
                : `LeadSense summary returned HTTP ${res.status}.`;
        // Never serve cached metrics when credentials are rejected
        return failSnapshot(hint, res.status !== 401 && res.status !== 403);
      }

      const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const isNonNegInt = (v: unknown): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0;
      const isNonNegNum = (v: unknown): v is number =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0;
      const isStageMap = (v: unknown): v is Record<string, number> =>
        Boolean(v) &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        Object.values(v as Record<string, unknown>).every(isNonNegInt);

      if (
        !raw ||
        raw.schemaVersion !== 1 ||
        raw.readOnly !== true ||
        !isNonNegInt(raw.prospects) ||
        !isNonNegInt(raw.clients) ||
        !isNonNegInt(raw.openOpportunities) ||
        !isNonNegInt(raw.pendingFollowUps) ||
        !isNonNegInt(raw.dueFollowUps) ||
        !isNonNegInt(raw.recentActivities7d) ||
        !isNonNegInt(raw.pendingTasks) ||
        !isNonNegNum(raw.pipelineValueTotal) ||
        !isNonNegNum(raw.wonRevenueTotal) ||
        !isStageMap(raw.pipelineStages) ||
        (raw.conversionRatePercent !== null &&
          (!isNonNegNum(raw.conversionRatePercent) || raw.conversionRatePercent > 100))
      ) {
        return failSnapshot('Unexpected response schema from /api/integrations/arc/summary.');
      }

      const activityByKind7d = isStageMap(raw.activityByKind7d) ? raw.activityByKind7d : null;
      const asOf = typeof raw.asOf === 'string' ? raw.asOf : checkedAt;
      const liveSnapshot: LeadSensePipelineSnapshot = {
        state: 'connected',
        health: {
          state: 'connected',
          configured: true,
          reachable: true,
          baseUrl: this.baseUrl,
          statusNote: 'Connected via read-only aggregate summary endpoint (zero customer PII).',
          checkedAt: asOf,
          endpoints: { ...LEADSENSE_ENDPOINTS },
        },
        prospects: null,
        prospectsCount: raw.prospects,
        prospectsError: null,
        stageDistribution: raw.pipelineStages,
        clientsCount: raw.clients,
        clientsError: null,
        remindersCount: raw.pendingFollowUps,
        remindersError: null,
        openOpportunities: raw.openOpportunities,
        dueFollowUps: raw.dueFollowUps,
        pendingTasks: raw.pendingTasks,
        pipelineValueTotal: raw.pipelineValueTotal,
        wonRevenueTotal: raw.wonRevenueTotal,
        recentActivities7d: raw.recentActivities7d,
        activityByKind7d,
        conversionRatePercent: raw.conversionRatePercent as number | null,
        readOnlyAggregate: true,
        cached: false,
        stale: false,
        cachedAt: asOf,
        lastError: null,
        checkedAt: asOf,
      };
      if (cacheKey) {
        LEADSENSE_SUMMARY_CACHE.set(cacheKey, { snapshot: liveSnapshot, cachedAt: asOf });
      }
      return liveSnapshot;
    } catch (err) {
      return failSnapshot(
        err instanceof Error ? err.message : 'Unable to reach LeadSense summary endpoint.'
      );
    }
  }

  private async fetchArrayCount(endpoint: string, keys: string[]): Promise<number> {
    const res = await this.safeFetch(endpoint, {
      headers: this.buildHeaders(),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`LeadSense ${endpoint} failed (HTTP ${res.status}).`);
    }
    const json = (await res.json()) as Record<string, unknown> | unknown[];
    if (Array.isArray(json)) return json.length;
    for (const k of keys) {
      if (Array.isArray(json[k])) return (json[k] as unknown[]).length;
    }
    throw new Error(`Unexpected response shape from ${endpoint}.`);
  }

  async listProspects(): Promise<LeadSenseProspectSummary[]> {
    if (!this.baseUrl) {
      throw new Error('LeadSense API URL is not configured.');
    }
    const res = await this.safeFetch(LEADSENSE_ENDPOINTS.prospects, {
      headers: this.buildHeaders(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`LeadSense prospects fetch failed (HTTP ${res.status}).`);
    }
    const json = (await res.json()) as { prospects?: Array<Record<string, unknown>> };
    const rows = Array.isArray(json.prospects) ? json.prospects : [];
    return rows.map((r) => ({
      id: String(r.id || ''),
      businessName: String(r.business_name || r.businessName || ''),
      website: String(r.website || ''),
      category: String(r.category || ''),
      location: String(r.location || ''),
      stage: String(r.stage || 'New Prospect'),
      email: typeof r.email === 'string' ? r.email : undefined,
      phone: typeof r.phone === 'string' ? r.phone : undefined,
    }));
  }

  async analyzeWebsite(url: string): Promise<LeadSenseWebsiteAuditResult> {
    if (!this.baseUrl) {
      throw new Error('LeadSense API URL is not configured.');
    }
    const res = await this.safeFetch(LEADSENSE_ENDPOINTS.websiteIntelligence, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`LeadSense website analysis failed (HTTP ${res.status}).`);
    }
    return (await res.json()) as LeadSenseWebsiteAuditResult;
  }

  /**
   * Inspects an authorized local LeadSense project directory (guarded by allowedDirectories)
   * and returns factual technical findings backed by actual files.
   */
  async inspectLocalLeadSenseProject(projectDir: string): Promise<{
    projectDir: string;
    exists: boolean;
    packageName: string | null;
    routesDetected: string[];
    testFilesCount: number;
    recommendations: Array<{ area: string; evidence: string; suggestion: string }>;
  }> {
    try {
      await fs.access(projectDir);
    } catch {
      return {
        projectDir,
        exists: false,
        packageName: null,
        routesDetected: [],
        testFilesCount: 0,
        recommendations: [],
      };
    }

    let packageName: string | null = null;
    try {
      const pkgRaw = await fs.readFile(path.join(projectDir, 'package.json'), 'utf8');
      const pkg = JSON.parse(pkgRaw) as { name?: string };
      packageName = pkg.name || null;
    } catch {
      packageName = null;
    }

    const routesDetected: string[] = [];
    try {
      const serverPath = path.join(projectDir, 'server.mjs');
      const serverText = await fs.readFile(serverPath, 'utf8');
      const matches = serverText.matchAll(/pathname\s*===\s*['"](\/api\/[^'"]+)['"]/g);
      for (const m of matches) {
        if (!routesDetected.includes(m[1])) routesDetected.push(m[1]);
      }
    } catch {
      // Optional
    }

    let testFilesCount = 0;
    try {
      const entries = await fs.readdir(path.join(projectDir, 'test'));
      testFilesCount = entries.filter((f) => f.endsWith('.test.mjs') || f.endsWith('.test.ts')).length;
    } catch {
      testFilesCount = 0;
    }

    const recommendations: Array<{ area: string; evidence: string; suggestion: string }> = [];
    if (routesDetected.length > 0) {
      recommendations.push({
        area: 'API Surface & Routing',
        evidence: `server.mjs exposes ${routesDetected.length} monolithic pathname checks (${routesDetected.slice(0, 5).join(', ')}).`,
        suggestion: 'Extract per-domain router modules with shared schema validation to simplify maintenance and auth auditing.',
      });
    }
    if (testFilesCount > 0) {
      recommendations.push({
        area: 'Test & Contract Coverage',
        evidence: `Detected ${testFilesCount} test files under test/ alongside ${routesDetected.length} API routes.`,
        suggestion: 'Ensure automated contract tests cover rate limits, ownership isolation, and error-logging sanitization on every route.',
      });
    }

    return {
      projectDir,
      exists: true,
      packageName,
      routesDetected,
      testFilesCount,
      recommendations,
    };
  }

  prepareOutreachDraft(params: {
    prospectName: string;
    website: string;
    confirmedFinding: string;
    serviceSuggestion: string;
  }): {
    subject: string;
    body: string;
    requiresHumanApproval: true;
  } {
    return {
      subject: `Quick observation on ${params.website || params.prospectName}`,
      body: [
        `Hi ${params.prospectName},`,
        '',
        `While reviewing ${params.website}, I noticed an observable opportunity: ${params.confirmedFinding}`,
        `If helpful, I can share a concise breakdown covering ${params.serviceSuggestion}.`,
        '',
        'Best,',
      ].join('\n'),
      requiresHumanApproval: true,
    };
  }
}
