'use client';

import React, { useState } from 'react';
import {
  Download,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ActivityDiagnosticsPanel,
  describeCaptureBadge,
  type AgentConnectionState,
  type LocalActivityPreviewPayload,
  type LocalAgentActivityStatusPayload,
} from '@/components/productivity/ActivityDiagnosticsPanel';
import { Badge, Button, Card, Input, Select, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type {
  ActivityCategoryPermissions,
  ActivityTrackingSettingsRecord,
  CloudAgentDeviceDto,
  ProjectMatchRule,
} from '@/lib/types';

interface Props {
  settings: ActivityTrackingSettingsRecord;
  projects: Array<{ id: string; name: string }>;
  localAgentOnline: boolean;
  localAgentError?: string | null;
  localAgentConnectionState?: AgentConnectionState;
  localAgentLatencyMs?: number;
  cloudDevice?: CloudAgentDeviceDto | null;
  localAgentStatus?: LocalAgentActivityStatusPayload;
  localActivityPreview?: LocalActivityPreviewPayload | null;
  onRefresh?: () => void;
  onUpdated: (next: ActivityTrackingSettingsRecord) => void;
  onCleared: () => void;
}

const CATEGORY_LABELS: Array<{ key: keyof ActivityCategoryPermissions; label: string }> = [
  { key: 'coding', label: 'Coding & Dev Tools' },
  { key: 'study', label: 'Study & Notes' },
  { key: 'meeting', label: 'Meetings & Calls' },
  { key: 'content', label: 'Content Production' },
  { key: 'browsing', label: 'Web Browsing' },
  { key: 'communication', label: 'Messaging & Email' },
  { key: 'other', label: 'Other Applications' },
];

export function ProductivitySettingsPanel({
  settings,
  projects,
  localAgentOnline,
  localAgentError,
  localAgentConnectionState,
  localAgentLatencyMs,
  cloudDevice,
  localAgentStatus,
  localActivityPreview,
  onRefresh,
  onUpdated,
  onCleared,
}: Props) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<ActivityTrackingSettingsRecord>(settings);
  const [excludedText, setExcludedText] = useState(settings.excluded_apps.join(', '));
  const [allowedDirsText, setAllowedDirsText] = useState(settings.allowed_project_dirs.join(', '));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Quick rule creator state
  const [ruleProjectId, setRuleProjectId] = useState(projects[0]?.id || '');
  const [ruleApps, setRuleApps] = useState('');
  const [rulePaths, setRulePaths] = useState('');
  const [ruleKeywords, setRuleKeywords] = useState('');

  const persist = async (patch: Partial<ActivityTrackingSettingsRecord>, toastMsg: string) => {
    setSaving(true);
    try {
      const res = await fetch('/api/productivity/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as {
        settings?: ActivityTrackingSettingsRecord;
        agentSync?: { ok: boolean };
        error?: string;
      };
      if (!res.ok || !json.settings) {
        showToast({ title: 'Could not save settings', description: json.error, tone: 'red' });
        return;
      }
      setDraft(json.settings);
      onUpdated(json.settings);
      showToast({
        title: toastMsg,
        description: json.agentSync?.ok
          ? 'Synced with Windows Local Agent.'
          : 'Saved in ARC (local agent offline — will apply on next start).',
        tone: 'green',
        durationMs: 2400,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    await persist(
      {
        tracking_enabled: draft.tracking_enabled,
        paused: draft.paused,
        local_only: draft.local_only,
        sync_aggregates_only: draft.sync_aggregates_only,
        idle_threshold_seconds: draft.idle_threshold_seconds,
        poll_interval_seconds: draft.poll_interval_seconds,
        retention_days: draft.retention_days,
        excluded_apps: excludedText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        allowed_project_dirs: allowedDirsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        category_permissions: draft.category_permissions,
        project_rules: draft.project_rules,
        focus_mode_shortcut: draft.focus_mode_shortcut.trim() || 'Ctrl+Alt+F',
      },
      'Privacy & tracking settings saved'
    );
  };

  const handleAddRule = () => {
    if (!ruleProjectId) return;
    const newRule: ProjectMatchRule = {
      id: `rule-${Date.now()}`,
      project_id: ruleProjectId,
      app_names: ruleApps.split(',').map((s) => s.trim()).filter(Boolean),
      path_keywords: rulePaths.split(',').map((s) => s.trim()).filter(Boolean),
      window_keywords: ruleKeywords.split(',').map((s) => s.trim()).filter(Boolean),
      enabled: true,
    };
    if (
      newRule.app_names.length === 0 &&
      newRule.path_keywords.length === 0 &&
      newRule.window_keywords.length === 0
    ) {
      showToast({ title: 'Add at least one app, path, or keyword', tone: 'amber' });
      return;
    }
    setDraft((prev) => ({ ...prev, project_rules: [...prev.project_rules, newRule] }));
    setRuleApps('');
    setRulePaths('');
    setRuleKeywords('');
  };

  const handleDeleteAll = async () => {
    const res = await fetch('/api/productivity/settings', { method: 'DELETE' });
    if (res.ok) {
      setConfirmDelete(false);
      showToast({ title: 'All tracked activity deleted', tone: 'green' });
      onCleared();
    } else {
      showToast({ title: 'Failed deleting activity history', tone: 'red' });
    }
  };

  return (
    <form onSubmit={handleSaveAll} className="space-y-4">
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h3 className="text-sm font-bold">Activity Tracking Privacy &amp; Controls</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(() => {
              const cap = describeCaptureBadge({
                agentOnline: localAgentOnline,
                trackingEnabled: draft.tracking_enabled,
                paused: draft.paused,
                status: localAgentStatus,
              });
              return <Badge tone={cap.tone}>Capture: {cap.label}</Badge>;
            })()}
            <Badge tone={draft.local_only ? 'green' : 'amber'}>
              <Lock className="h-3 w-3 mr-1 inline" />
              {draft.local_only ? 'Local-Only' : 'Sync Enabled'}
            </Badge>
            <Badge tone={localAgentOnline ? 'green' : 'red'}>
              Agent: {localAgentOnline ? 'Online' : 'Offline'}
            </Badge>
          </div>
        </div>

        <p className="text-xs text-[var(--arc-text-secondary)]">
          ARC never records keystrokes, clipboard contents, passwords, private messages, or continuous screenshots.
          Desktop tracking is opt-in, disabled by default, auto-pauses on lock/idle, and stays local unless you turn off Local-Only mode.
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant={draft.paused ? 'primary' : 'secondary'}
            disabled={saving || !draft.tracking_enabled}
            onClick={() => void persist({ paused: !draft.paused }, draft.paused ? 'Tracking resumed' : 'Tracking paused immediately')}
          >
            {draft.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {draft.paused ? 'Resume Tracking' : 'Pause Immediately'}
          </Button>
          <a
            href="/api/productivity/settings?export=1"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] px-3 text-xs font-semibold hover:border-[var(--arc-accent)]"
          >
            <Download className="h-3.5 w-3.5" /> Export Activity JSON
          </a>
          {!confirmDelete ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="h-3.5 w-3.5 text-red-500" /> Delete Tracked Activity
            </Button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <Button type="button" size="sm" variant="primary" onClick={() => void handleDeleteAll()}>
                Confirm Delete
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      </Card>

      <ActivityDiagnosticsPanel
        agentOnline={localAgentOnline}
        agentError={localAgentError}
        connectionState={localAgentConnectionState}
        latencyMs={localAgentLatencyMs}
        cloudDevice={cloudDevice}
        status={localAgentStatus}
        localOnly={draft.local_only}
        trackingEnabled={draft.tracking_enabled}
        paused={draft.paused}
        lastSyncedAt={settings.last_synced_at}
        preview={localActivityPreview}
        onRefresh={onRefresh}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
            Core Opt-In &amp; Thresholds
          </h4>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.tracking_enabled}
              onChange={(e) => setDraft({ ...draft, tracking_enabled: e.target.checked })}
            />
            <span>Enable optional Windows local activity tracking</span>
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.local_only}
              onChange={(e) => setDraft({ ...draft, local_only: e.target.checked })}
            />
            <span>Local-only mode (keep raw desktop activity strictly on device)</span>
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.sync_aggregates_only}
              onChange={(e) => setDraft({ ...draft, sync_aggregates_only: e.target.checked })}
            />
            <span>Sync aggregate durations only when cloud sync is authorized</span>
          </label>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <div>
              <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Idle threshold (s)</label>
              <Input
                type="number"
                min={60}
                max={3600}
                value={draft.idle_threshold_seconds}
                onChange={(e) => setDraft({ ...draft, idle_threshold_seconds: Number(e.target.value) || 300 })}
              />
            </div>
            <div>
              <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Poll interval (s)</label>
              <Input
                type="number"
                min={5}
                max={300}
                value={draft.poll_interval_seconds}
                onChange={(e) => setDraft({ ...draft, poll_interval_seconds: Number(e.target.value) || 15 })}
              />
            </div>
            <div>
              <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">Retention (days)</label>
              <Input
                type="number"
                min={1}
                max={365}
                value={draft.retention_days}
                onChange={(e) => setDraft({ ...draft, retention_days: Number(e.target.value) || 30 })}
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">
              Focus Mode Keyboard Shortcut
            </label>
            <Input
              value={draft.focus_mode_shortcut}
              onChange={(e) => setDraft({ ...draft, focus_mode_shortcut: e.target.value })}
              placeholder="Ctrl+Alt+F"
            />
          </div>
        </Card>

        <Card className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
            Exclusions &amp; Per-Category Permissions
          </h4>
          <div>
            <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">
              Excluded applications (comma-separated)
            </label>
            <Input
              value={excludedText}
              onChange={(e) => setExcludedText(e.target.value)}
              placeholder="1password, bitwarden, whatsapp, signal"
            />
          </div>
          <div>
            <label className="text-[11px] text-[var(--arc-text-muted)] block mb-1">
              Allowed project directories (optional, comma-separated)
            </label>
            <Input
              value={allowedDirsText}
              onChange={(e) => setAllowedDirsText(e.target.value)}
              placeholder="C:\Users\...\Projects\ARC"
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {CATEGORY_LABELS.map(({ key, label }) => (
              <label
                key={key}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer',
                  draft.category_permissions[key]
                    ? 'border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)]/50'
                    : 'border-[var(--arc-border)] opacity-70'
                )}
              >
                <input
                  type="checkbox"
                  checked={Boolean(draft.category_permissions[key])}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      category_permissions: {
                        ...draft.category_permissions,
                        [key]: e.target.checked,
                      },
                    })
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Card>
      </div>

      {/* Automatic Project Association Rules */}
      <Card className="space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--arc-text-secondary)]">
          Automatic Project Detection Rules ({draft.project_rules.length})
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <Select
            value={ruleProjectId}
            onChange={(e) => setRuleProjectId(e.target.value)}
            className="sm:col-span-3"
          >
            {projects.length === 0 ? (
              <option value="">No projects yet</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))
            )}
          </Select>
          <Input
            value={ruleApps}
            onChange={(e) => setRuleApps(e.target.value)}
            placeholder="Apps (e.g. code, antigravity, windowsterminal, chrome)"
            className="sm:col-span-3"
          />
          <Input
            value={rulePaths}
            onChange={(e) => setRulePaths(e.target.value)}
            placeholder="Path keywords (e.g. leadsense)"
            className="sm:col-span-3"
          />
          <Input
            value={ruleKeywords}
            onChange={(e) => setRuleKeywords(e.target.value)}
            placeholder="Window keywords"
            className="sm:col-span-2"
          />
          <Button type="button" size="sm" onClick={handleAddRule} className="sm:col-span-1">
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>

        {draft.project_rules.length > 0 && (
          <ul className="space-y-1.5">
            {draft.project_rules.map((r) => {
              const pName = projects.find((p) => p.id === r.project_id)?.name || r.project_id;
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--arc-bg)]/70 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <strong>{pName}</strong>
                    <span className="text-[var(--arc-text-muted)]">
                      {r.app_names.length ? ` · apps: ${r.app_names.join(', ')}` : ''}
                      {r.path_keywords.length ? ` · path: ${r.path_keywords.join(', ')}` : ''}
                      {r.window_keywords.length ? ` · title: ${r.window_keywords.join(', ')}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        project_rules: draft.project_rules.filter((item) => item.id !== r.id),
                      })
                    }
                    className="text-red-500 hover:underline text-[11px] cursor-pointer"
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save Privacy & Tracking Settings'}
        </Button>
      </div>
    </form>
  );
}
