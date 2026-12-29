'use client';

import React, { useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Laptop,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Badge, Button, Card, Input } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { CloudAgentDeviceDto, DeviceFreshnessState } from '@/lib/types';

export function describeFreshnessBadge(state: DeviceFreshnessState): {
  label: string;
  tone: 'green' | 'amber' | 'red' | 'neutral';
} {
  switch (state) {
    case 'online':
      return { label: 'Online', tone: 'green' };
    case 'sync_pending':
      return { label: 'Sync Pending', tone: 'amber' };
    case 'paused':
      return { label: 'Paused', tone: 'amber' };
    case 'stale':
      return { label: 'Stale (>2m)', tone: 'amber' };
    case 'offline':
      return { label: 'Offline (>10m)', tone: 'red' };
    case 'revoked':
      return { label: 'Revoked', tone: 'red' };
    default:
      return { label: 'Disconnected', tone: 'neutral' };
  }
}

function formatAge(ageSec: number | null | undefined, iso?: string | null): string {
  if (ageSec === null || ageSec === undefined) {
    if (!iso) return 'Never';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return 'Never';
    ageSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  }
  if (ageSec < 60) return `${ageSec}s ago`;
  if (ageSec < 3600) return `${Math.floor(ageSec / 60)}m ago`;
  if (ageSec < 86400) return `${Math.floor(ageSec / 3600)}h ago`;
  return `${Math.floor(ageSec / 86400)}d ago`;
}

export function CloudDevicesPanel({
  devices,
  agentMode,
  onChanged,
}: {
  devices: CloudAgentDeviceDto[];
  agentMode: 'cloud' | 'local';
  onChanged: () => void;
}) {
  const { showToast } = useToast();
  const [newName, setNewName] = useState('My Windows PC');
  const [heartbeatDefault, setHeartbeatDefault] = useState(false);
  const [cloudSyncDefault, setCloudSyncDefault] = useState(false);
  const [creating, setCreating] = useState(false);
  const [oneTimeToken, setOneTimeToken] = useState<{
    deviceName: string;
    token: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const cloudOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://arc-sigma-wheat.vercel.app';

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      const res = await fetch('/api/agent/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_name: newName.trim(),
          platform: 'windows',
          heartbeat_consent: heartbeatDefault,
          cloud_sync_enabled: cloudSyncDefault,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        device?: CloudAgentDeviceDto;
        deviceToken?: string;
        error?: string;
      };
      if (!res.ok || !json.deviceToken) {
        showToast({
          dedupeKey: 'cloud-device-err',
          title: 'Could not register device',
          description: json.error || 'Try again.',
          tone: 'red',
        });
        return;
      }
      setOneTimeToken({ deviceName: json.device?.device_name || newName.trim(), token: json.deviceToken });
      setCopied(false);
      showToast({
        dedupeKey: 'cloud-device-created',
        title: 'Windows device paired',
        description: 'Copy the one-time token into your local agent .env.local.',
        tone: 'green',
      });
      onChanged();
    } finally {
      setCreating(false);
    }
  };

  const handlePatch = async (id: string, body: Record<string, unknown>, okTitle: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/agent/devices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        showToast({
          dedupeKey: 'cloud-device-err',
          title: 'Device update failed',
          description: json.error || 'Unable to update device.',
          tone: 'amber',
        });
        return;
      }
      showToast({ dedupeKey: `cloud-device-${id}`, title: okTitle, tone: 'green', durationMs: 2200 });
      onChanged();
    } finally {
      setBusyId(null);
    }
  };

  const handleRequestSync = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/agent/devices/${encodeURIComponent(id)}/request-sync`, {
        method: 'POST',
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        showToast({
          dedupeKey: 'cloud-device-err',
          title: 'Sync request failed',
          description: json.error || 'Unable to request sync.',
          tone: 'amber',
        });
        return;
      }
      showToast({
        dedupeKey: 'cloud-sync-requested',
        title: 'Cloud sync requested',
        description: json.message,
        tone: 'accent',
        durationMs: 3600,
      });
      onChanged();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/agent/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        showToast({ dedupeKey: 'cloud-device-deleted', title: 'Device removed', tone: 'neutral' });
        onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  const envSnippet = oneTimeToken
    ? [
        `ARC_CLOUD_API_URL=${cloudOrigin}`,
        `ARC_CLOUD_DEVICE_TOKEN=${oneTimeToken.token}`,
        `ARC_CLOUD_HEARTBEAT_CONSENT=${heartbeatDefault ? 'true' : 'false'}`,
        `ARC_CLOUD_SYNC_ENABLED=${cloudSyncDefault ? 'true' : 'false'}`,
      ].join('\n')
    : '';

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Cloud className="h-4 w-4 text-[var(--arc-accent-text)]" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
            Paired Windows Devices ({devices.length})
          </h4>
          <Badge tone={agentMode === 'cloud' ? 'accent' : 'neutral'}>
            {agentMode === 'cloud' ? 'Cloud Sync Mode' : 'Hybrid Local + Cloud'}
          </Badge>
        </div>
        <span className="text-[11px] text-[var(--arc-text-muted)]">
          Outbound HTTPS only · No open ports · Heartbeat separate from activity upload
        </span>
      </div>

      {oneTimeToken && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-800 dark:text-emerald-200">
              One-time pairing credentials for {oneTimeToken.deviceName} (shown once)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard?.writeText(envSnippet);
                  setCopied(true);
                }}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy .env.local'}
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setOneTimeToken(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <pre className="arc-mono overflow-x-auto rounded-lg border border-[var(--arc-border)] bg-[var(--arc-bg)] p-2.5 text-[11px] select-all">
            {envSnippet}
          </pre>
          <p className="text-[11px] text-[var(--arc-text-secondary)]">
            Paste these lines into your Windows PC&apos;s root <code>.env.local</code> and restart the Local Agent. No Supabase service-role key is ever placed on your PC.
          </p>
        </div>
      )}

      <form onSubmit={handleRegister} className="flex flex-wrap items-center gap-2">
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Device name (e.g. Home Desktop)"
          className="w-56"
        />
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--arc-text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={heartbeatDefault}
            onChange={(e) => setHeartbeatDefault(e.target.checked)}
          />
          Allow heartbeat (status only)
        </label>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--arc-text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={cloudSyncDefault}
            onChange={(e) => setCloudSyncDefault(e.target.checked)}
          />
          Allow aggregate upload
        </label>
        <Button type="submit" size="sm" disabled={creating}>
          <Plus className="h-3.5 w-3.5" /> {creating ? 'Pairing…' : 'Pair Windows Device'}
        </Button>
      </form>

      {devices.length === 0 ? (
        <p className="text-xs text-[var(--arc-text-muted)]">
          No Windows devices paired yet. Pair a device to see live heartbeats and sync approved activity aggregates securely from your PC to Vercel.
        </p>
      ) : (
        <ul className="space-y-2">
          {devices.map((d) => {
            const badge = describeFreshnessBadge(d.freshness_state);
            const isRevoked = d.freshness_state === 'revoked';
            const busy = busyId === d.id;
            return (
              <li
                key={d.id}
                className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-bg)]/55 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Laptop className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                    <span className="font-semibold truncate">{d.device_name}</span>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                    <Badge tone="neutral">v{d.agent_version}</Badge>
                    {d.credential_prefix && (
                      <span className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                        {d.credential_prefix}…
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--arc-text-muted)]">
                    <span>Heartbeat: {formatAge(d.last_seen_age_seconds, d.last_seen_at)}</span>
                    <span>Capture: {d.capture_state || 'unknown'}</span>
                    <span>Last Sync: {formatAge(null, d.last_cloud_sync_at)}</span>
                    <span>Pending: {d.pending_sync_count ?? 0}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!isRevoked && (
                    <>
                      <label className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2 py-1 text-[10.5px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(d.heartbeat_consent)}
                          disabled={busy}
                          onChange={(e) =>
                            void handlePatch(
                              d.id,
                              { heartbeat_consent: e.target.checked },
                              e.target.checked ? 'Heartbeat enabled' : 'Heartbeat paused'
                            )
                          }
                        />
                        Heartbeat
                      </label>
                      <label className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-border)] px-2 py-1 text-[10.5px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(d.cloud_sync_enabled)}
                          disabled={busy}
                          onChange={(e) =>
                            void handlePatch(
                              d.id,
                              { cloud_sync_enabled: e.target.checked },
                              e.target.checked ? 'Cloud upload enabled' : 'Cloud upload disabled'
                            )
                          }
                        />
                        Cloud Upload
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void handleRequestSync(d.id)}
                      >
                        <RefreshCw className="h-3 w-3" /> Sync
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void handlePatch(d.id, { action: 'revoke' }, 'Device token revoked')}
                      >
                        <ShieldAlert className="h-3 w-3 text-amber-500" /> Revoke
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleDelete(d.id)}
                    aria-label="Delete paired device"
                  >
                    <Trash2 className="h-3 w-3 text-red-500" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
