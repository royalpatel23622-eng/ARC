import { LEADSENSE_ENDPOINTS, LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import type { LeadSensePipelineSnapshot } from '@/integrations/leadsense/types';
import { safeIntegrationFetch, validateIntegrationUrl } from '@/lib/integrations/ssrf-guard';

export interface LeadSenseExtendedSnapshot extends LeadSensePipelineSnapshot {
  activitiesCount: number | null;
  activitiesError: string | null;
  recentActivities: Array<{ id: string; type: string; note: string; date: string }>;
  conversionRatePercent: number | null;
}

/**
 * Extends the existing read-only LeadSense adapter with SSRF validation,
 * outreach activities, and explicit conversion metrics (never zeroes on error).
 */
export async function fetchExtendedLeadSenseSnapshot(options?: {
  baseUrl?: string;
  apiToken?: string;
  allowLoopback?: boolean;
  cacheScope?: string;
}): Promise<LeadSenseExtendedSnapshot> {
  const baseUrl = (options?.baseUrl || process.env.LEADSENSE_API_URL || '').trim().replace(/\/$/, '');
  const allowLoopback = options?.allowLoopback ?? process.env.LEADSENSE_ALLOW_LOOPBACK === '1';
  const checkedAt = new Date().toISOString();

  if (baseUrl) {
    const ssrf = validateIntegrationUrl(baseUrl, { allowLoopback, requireHttps: !allowLoopback });
    if (!ssrf.ok) {
      return {
        state: 'unavailable',
        health: {
          state: 'unavailable',
          configured: true,
          reachable: false,
          baseUrl,
          statusNote: `Blocked LeadSense URL: ${ssrf.reason}`,
          checkedAt,
          endpoints: { ...LEADSENSE_ENDPOINTS },
        },
        prospects: null,
        prospectsCount: null,
        prospectsError: ssrf.reason || 'Blocked by SSRF guard.',
        stageDistribution: null,
        clientsCount: null,
        clientsError: ssrf.reason || 'Blocked by SSRF guard.',
        remindersCount: null,
        remindersError: ssrf.reason || 'Blocked by SSRF guard.',
        activitiesCount: null,
        activitiesError: ssrf.reason || 'Blocked by SSRF guard.',
        recentActivities: [],
        conversionRatePercent: null,
        checkedAt,
      };
    }
  }

  const adapter = new LeadSenseAdapter({
    baseUrl: baseUrl || undefined,
    apiToken: options?.apiToken,
    allowLoopback,
    cacheScope: options?.cacheScope,
  });
  const base = await adapter.getPipelineSnapshot();

  // When served via the read-only aggregate summary endpoint, reuse its verified counts with zero extra requests or PII.
  if (base.readOnlyAggregate) {
    const kindEntries = base.activityByKind7d ? Object.entries(base.activityByKind7d) : [];
    return {
      ...base,
      activitiesCount: base.recentActivities7d ?? null,
      activitiesError: base.state === 'connected' ? null : base.health.statusNote,
      recentActivities: kindEntries.slice(0, 8).map(([kind, count]) => ({
        id: `agg-${kind.toLowerCase()}`,
        type: kind,
        note: `${count} event(s) in last 7 days`,
        date: base.checkedAt,
      })),
      conversionRatePercent: base.conversionRatePercent ?? null,
    };
  }

  let activitiesCount: number | null = null;
  let activitiesError: string | null = null;
  let recentActivities: Array<{ id: string; type: string; note: string; date: string }> = [];

  if (base.health.configured && base.health.reachable && baseUrl) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = (options?.apiToken || process.env.LEADSENSE_API_TOKEN || '').trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await safeIntegrationFetch(
        `${baseUrl}${LEADSENSE_ENDPOINTS.salesActivities}`,
        {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        },
        { allowLoopback, requireHttps: !allowLoopback }
      );
      if (!res.ok) {
        throw new Error(`LeadSense activities returned HTTP ${res.status}.`);
      }
      const json = (await res.json()) as Record<string, unknown> | unknown[];
      const rows = Array.isArray(json)
        ? json
        : Array.isArray(json.activities)
          ? json.activities
          : Array.isArray(json.items)
            ? json.items
            : Array.isArray(json.data)
              ? json.data
              : null;
      if (!rows) {
        throw new Error('Unexpected response shape from /api/sales/activities.');
      }
      activitiesCount = rows.length;
      recentActivities = (rows as Array<Record<string, unknown>>).slice(0, 8).map((a) => ({
        id: String(a.id || ''),
        type: String(a.type || a.channel || 'activity'),
        note: String(a.summary || a.note || a.subject || '').slice(0, 140),
        date: String(a.created_at || a.date || ''),
      }));
    } catch (err) {
      activitiesError = err instanceof Error ? err.message : 'Failed to load sales activities.';
    }
  } else if (base.state === 'unconfigured') {
    activitiesError = null;
  } else {
    activitiesError = base.health.statusNote;
  }

  // Only compute conversion when BOTH prospectsCount and clientsCount are genuinely available
  const conversionRatePercent =
    base.prospectsCount !== null && base.clientsCount !== null && base.prospectsCount > 0
      ? Math.round((base.clientsCount / base.prospectsCount) * 1000) / 10
      : null;

  return {
    ...base,
    activitiesCount,
    activitiesError,
    recentActivities,
    conversionRatePercent,
  };
}

export function formatLeadSenseBriefingLine(snap: LeadSenseExtendedSnapshot): string | null {
  if (snap.state === 'unconfigured') return null;
  if (snap.state === 'unavailable') return `LeadSense API unavailable (${snap.health.statusNote}).`;
  const parts: string[] = [];
  if (snap.prospectsCount !== null) parts.push(`${snap.prospectsCount} prospects`);
  if (snap.clientsCount !== null) parts.push(`${snap.clientsCount} clients`);
  if (snap.remindersCount !== null) parts.push(`${snap.remindersCount} reminders`);
  if (snap.conversionRatePercent !== null) parts.push(`${snap.conversionRatePercent}% conv.`);
  if (snap.cached && snap.stale) {
    const freshLabel = snap.cachedAt ? `cached ${snap.cachedAt.slice(0, 16).replace('T', ' ')} UTC` : 'cached summary';
    const reason = snap.lastError ? ` · ${snap.lastError}` : '';
    return parts.length > 0
      ? `LeadSense (${freshLabel}${reason}): ${parts.join(' · ')}.`
      : `LeadSense (${freshLabel}${reason}) — no counts returned.`;
  }
  if (parts.length === 0) return `LeadSense connected (${snap.state}) — no counts returned.`;
  return `LeadSense (${snap.state}): ${parts.join(' · ')}.`;
}
