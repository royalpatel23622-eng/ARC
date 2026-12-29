import { safeIntegrationFetch, validateIntegrationUrl } from '@/lib/integrations/ssrf-guard';

export interface InfraDeploymentItem {
  id: string;
  state: string;
  failed: boolean;
  url: string | null;
  branchOrCommit: string | null;
  createdAt: string;
}

export interface InfraSnapshot {
  provider: 'vercel' | 'render' | 'supabase';
  target: string;
  status: 'connected' | 'degraded' | 'unavailable' | 'unconfigured';
  statusNote: string;
  checkedAt: string;
  failedDeploymentsCount: number | null;
  deployments: InfraDeploymentItem[];
  healthOk: boolean | null;
}

export async function syncVercelProject(params: {
  projectId: string;
  token?: string | null;
}): Promise<InfraSnapshot> {
  const checkedAt = new Date().toISOString();
  const target = params.projectId.trim();
  const token = (params.token || process.env.VERCEL_API_TOKEN || '').trim();
  if (!target || !token) {
    return {
      provider: 'vercel',
      target,
      status: 'unconfigured',
      statusNote: 'Provide Vercel Project ID and a read-only token to monitor deployments.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }

  try {
    const res = await safeIntegrationFetch(
      `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(target)}&limit=10`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      },
      { requireHttps: true, allowLoopback: false, allowedHosts: ['api.vercel.com'] }
    );
    if (!res.ok) {
      throw new Error(`Vercel API responded HTTP ${res.status}.`);
    }
    const json = (await res.json()) as { deployments?: Array<Record<string, unknown>> };
    const rows = Array.isArray(json.deployments) ? json.deployments : [];
    const deployments: InfraDeploymentItem[] = rows.map((d) => {
      const state = String(d.state || d.readyState || 'UNKNOWN');
      const failed = state === 'ERROR' || state === 'CANCELED';
      return {
        id: String(d.uid || d.id || ''),
        state,
        failed,
        url: typeof d.url === 'string' ? `https://${d.url.replace(/^https?:\/\//, '')}` : null,
        branchOrCommit: String((d.meta as Record<string, unknown> | undefined)?.githubCommitRef || '').slice(0, 60) || null,
        createdAt: d.created ? new Date(Number(d.created)).toISOString() : checkedAt,
      };
    });
    const failedCount = deployments.filter((d) => d.failed).length;
    return {
      provider: 'vercel',
      target,
      status: failedCount > 0 ? 'degraded' : 'connected',
      statusNote: failedCount > 0 ? `${failedCount} recent failed/canceled deployment(s).` : 'Latest Vercel deployments healthy.',
      checkedAt,
      failedDeploymentsCount: failedCount,
      deployments,
      healthOk: failedCount === 0,
    };
  } catch (err) {
    return {
      provider: 'vercel',
      target,
      status: 'unavailable',
      statusNote: err instanceof Error ? err.message : 'Unable to reach Vercel API.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }
}

export async function syncRenderService(params: {
  serviceId: string;
  token?: string | null;
}): Promise<InfraSnapshot> {
  const checkedAt = new Date().toISOString();
  const target = params.serviceId.trim();
  const token = (params.token || process.env.RENDER_API_KEY || '').trim();
  if (!target || !token) {
    return {
      provider: 'render',
      target,
      status: 'unconfigured',
      statusNote: 'Provide Render Service ID and a read-only API key to monitor deploys.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }

  try {
    const res = await safeIntegrationFetch(
      `https://api.render.com/v1/services/${encodeURIComponent(target)}/deploys?limit=10`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      },
      { requireHttps: true, allowLoopback: false, allowedHosts: ['api.render.com'] }
    );
    if (!res.ok) {
      throw new Error(`Render API responded HTTP ${res.status}.`);
    }
    const json = (await res.json()) as Array<{ deploy?: Record<string, unknown> }>;
    const deployments: InfraDeploymentItem[] = (Array.isArray(json) ? json : []).map((row) => {
      const d = row.deploy || {};
      const state = String(d.status || 'unknown');
      const failed = /fail|cancel/i.test(state);
      return {
        id: String(d.id || ''),
        state,
        failed,
        url: null,
        branchOrCommit: String((d.commit as Record<string, unknown> | undefined)?.id || '').slice(0, 7) || null,
        createdAt: String(d.createdAt || checkedAt),
      };
    });
    const failedCount = deployments.filter((d) => d.failed).length;
    return {
      provider: 'render',
      target,
      status: failedCount > 0 ? 'degraded' : 'connected',
      statusNote: failedCount > 0 ? `${failedCount} failed Render deploy(s) in recent history.` : 'Render service deploys healthy.',
      checkedAt,
      failedDeploymentsCount: failedCount,
      deployments,
      healthOk: failedCount === 0,
    };
  } catch (err) {
    return {
      provider: 'render',
      target,
      status: 'unavailable',
      statusNote: err instanceof Error ? err.message : 'Unable to reach Render API.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }
}

export async function syncSupabaseProjectHealth(params: {
  projectUrl: string;
  token?: string | null;
  allowLoopback?: boolean;
}): Promise<InfraSnapshot> {
  const checkedAt = new Date().toISOString();
  const target = params.projectUrl.trim();
  const allowLoopback = Boolean(params.allowLoopback);
  if (!target) {
    return {
      provider: 'supabase',
      target: '',
      status: 'unconfigured',
      statusNote: 'Provide your Supabase project URL to check auth & API availability.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }

  const ssrf = validateIntegrationUrl(target, { requireHttps: !allowLoopback, allowLoopback });
  if (!ssrf.ok || !ssrf.normalizedUrl) {
    return {
      provider: 'supabase',
      target,
      status: 'unavailable',
      statusNote: ssrf.reason || 'Blocked Supabase URL.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }

  try {
    const headers: Record<string, string> = {};
    if (params.token?.trim()) {
      headers.apikey = params.token.trim();
    }
    const res = await safeIntegrationFetch(
      `${ssrf.normalizedUrl}/auth/v1/health`,
      {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      },
      { requireHttps: !allowLoopback, allowLoopback }
    );
    const ok = res.ok;
    return {
      provider: 'supabase',
      target: ssrf.normalizedUrl,
      status: ok ? 'connected' : 'degraded',
      statusNote: ok ? 'Supabase Auth health endpoint responded 200 OK.' : `Supabase health returned HTTP ${res.status}.`,
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: ok,
    };
  } catch (err) {
    return {
      provider: 'supabase',
      target: ssrf.normalizedUrl,
      status: 'unavailable',
      statusNote: err instanceof Error ? err.message : 'Unable to reach Supabase health endpoint.',
      checkedAt,
      failedDeploymentsCount: null,
      deployments: [],
      healthOk: null,
    };
  }
}
