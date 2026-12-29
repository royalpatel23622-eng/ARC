'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Unplug,
} from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/Primitives';
import type {
  LeadSenseConnectionState,
  LeadSenseProspectSummary,
} from '@/integrations/leadsense/types';

export interface LeadSenseApiPayload {
  state: LeadSenseConnectionState;
  health: {
    state: LeadSenseConnectionState;
    configured: boolean;
    reachable: boolean;
    baseUrl: string;
    statusNote: string;
    checkedAt: string;
  };
  prospects: LeadSenseProspectSummary[] | null;
  prospectsCount: number | null;
  prospectsError: string | null;
  stageDistribution: Record<string, number> | null;
  clientsCount: number | null;
  clientsError: string | null;
  remindersCount: number | null;
  remindersError: string | null;
  checkedAt: string;
}

const STATE_META: Record<
  LeadSenseConnectionState,
  { label: string; tone: 'green' | 'amber' | 'red' | 'neutral'; description: string }
> = {
  connected: {
    label: 'Connected (Live)',
    tone: 'green',
    description: 'Read-only pipeline synced from LeadSense API. Outbound actions stay approval-gated.',
  },
  degraded: {
    label: 'Degraded',
    tone: 'amber',
    description: 'LeadSense API responded, but one or more endpoints failed. Unavailable metrics show "—".',
  },
  unavailable: {
    label: 'Unavailable',
    tone: 'red',
    description: 'Configured LeadSense API could not be reached. Failed metrics are not shown as zero.',
  },
  unconfigured: {
    label: 'Not Configured',
    tone: 'neutral',
    description: 'Set LEADSENSE_API_URL in env or Agent Settings to enable live pipeline tracking.',
  },
};

export function LeadSenseStatusCard() {
  const [data, setData] = useState<LeadSenseApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadSnapshot = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/leadsense', { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `LeadSense endpoint returned HTTP ${res.status}.`);
      }
      const json = (await res.json()) as LeadSenseApiPayload;
      setData(json);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Unable to query LeadSense status.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadSnapshot(false), 0);
    return () => window.clearTimeout(timer);
  }, [loadSnapshot]);

  const effectiveState: LeadSenseConnectionState = fetchError
    ? 'unavailable'
    : data?.state || 'unconfigured';
  const meta = STATE_META[effectiveState];

  const stageEntries = data?.stageDistribution
    ? Object.entries(data.stageDistribution).sort((a, b) => b[1] - a[1])
    : [];

  const largestStage = Math.max(1, ...stageEntries.map(([, count]) => count));

  return (
    <Card className="arc-signal-card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[var(--arc-accent-text)] shrink-0" />
            <h2 className="font-editorial text-lg font-medium">LeadSense Live Pipeline</h2>
            <Badge withStatusIcon tone={meta.tone}>
              {loading ? 'Checking…' : meta.label}
            </Badge>
          </div>
          <p className="text-xs text-[var(--arc-text-secondary)]">
            {fetchError || data?.health.statusNote || meta.description}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            disabled={loading || refreshing}
            onClick={() => void loadSnapshot(true)}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Link href="/settings/agent">
            <Button size="sm" variant="ghost">
              Configure
            </Button>
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 animate-pulse">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-16 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-muted)]"
            />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <MetricTile
              label="Prospects"
              value={data?.prospectsCount ?? null}
              error={data?.prospectsError || (fetchError ? 'Unavailable' : null)}
              icon={<Activity className="h-3.5 w-3.5" />}
            />
            <MetricTile
              label="Clients"
              value={data?.clientsCount ?? null}
              error={data?.clientsError || (effectiveState === 'unconfigured' ? 'Not configured' : fetchError ? 'Unavailable' : null)}
              icon={<TrendingUp className="h-3.5 w-3.5" />}
            />
            <MetricTile
              label="Reminders"
              value={data?.remindersCount ?? null}
              error={data?.remindersError || (effectiveState === 'unconfigured' ? 'Not configured' : fetchError ? 'Unavailable' : null)}
              icon={<AlertCircle className="h-3.5 w-3.5" />}
            />
          </div>

          {stageEntries.length > 0 && (
            <div className="space-y-2 border-t border-[var(--arc-border)] pt-3">
              <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                Pipeline Stage Distribution (Live)
              </div>
              <ul className="arc-signal-distribution">
                {stageEntries.map(([stage, count]) => (
                  <li key={stage} className="arc-signal-row">
                    <span className="text-xs font-medium text-[var(--arc-text)] break-words">{stage}</span>
                    <meter aria-label={stage} min={0} max={largestStage} value={count} />
                    <span className="arc-mono font-bold text-xs tabular-nums">{count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {effectiveState === 'unconfigured' && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/70 px-3.5 py-2.5 text-xs text-[var(--arc-text-secondary)]">
              <Unplug className="h-4 w-4 text-[var(--arc-text-muted)] shrink-0 mt-0.5" />
              <span>
                LeadSense is not connected in this environment. No placeholder counts are displayed.
                Configure <code className="arc-mono text-[11px]">LEADSENSE_API_URL</code> (and optional{' '}
                <code className="arc-mono text-[11px]">LEADSENSE_API_TOKEN</code>) or set the base URL in{' '}
                <Link href="/settings/agent" className="text-[var(--arc-accent-text)] underline">
                  Agent Settings
                </Link>
                .
              </span>
            </div>
          )}

          {effectiveState === 'unavailable' && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/5 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Live LeadSense check failed. Metrics stay blank (&mdash;) rather than showing misleading zeroes.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--arc-text-muted)] arc-mono">
            <span>Read-only · Outbound outreach requires ARC Guard approval</span>
            {data?.checkedAt && (
              <span>Checked {new Date(data.checkedAt).toLocaleTimeString()}</span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function MetricTile({
  label,
  value,
  error,
  icon,
}: {
  label: string;
  value: number | null;
  error: string | null;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
        {icon}
        <span>{label}</span>
      </div>
      {value !== null ? (
        <div className="arc-mono mt-1 text-xl font-bold text-[var(--arc-text)]">{value}</div>
      ) : (
        <div className="mt-1 space-y-0.5">
          <div className="arc-mono text-lg font-bold text-[var(--arc-text-muted)]">&mdash;</div>
          {error && (
            <div className="text-[10.5px] text-[var(--arc-text-muted)] truncate" title={error}>
              {error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
