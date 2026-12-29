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
  opportunities: '/api/opportunities/search',
  salesClients: '/api/sales/clients',
  salesActivities: '/api/sales/activities',
  salesReminders: '/api/sales/reminders',
  prospects: '/api/prospects',
  websiteIntelligence: '/api/website-intelligence/analyze',
  tasks: '/api/tasks',
} as const;

export class LeadSenseAdapter {
  private readonly baseUrl: string;
  private readonly apiToken: string;
  private readonly allowLoopback: boolean;

  constructor(options?: { baseUrl?: string; apiToken?: string; allowLoopback?: boolean }) {
    this.baseUrl = (options?.baseUrl || process.env.LEADSENSE_API_URL || '').trim().replace(/\/$/, '');
    this.apiToken = (options?.apiToken || process.env.LEADSENSE_API_TOKEN || '').trim();
    this.allowLoopback = options?.allowLoopback ?? process.env.LEADSENSE_ALLOW_LOOPBACK === '1';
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
      const res = await this.safeFetch(LEADSENSE_ENDPOINTS.health, {
        headers: this.buildHeaders(),
        signal: AbortSignal.timeout(4000),
      });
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
    const health = await this.checkHealth();
    if (!health.configured) {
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
