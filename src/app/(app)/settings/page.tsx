'use client';

import { BrowserSpeechSetting } from '@/components/BrowserSpeechSetting';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Download, Shield, Upload } from 'lucide-react';
import { ConnectedAppsBoard } from '@/components/integrations/ConnectedAppsBoard';
import { PushNotificationSettings } from '@/components/notifications/PushNotificationSettings';
import { useTheme } from '@/components/theme/ThemeProvider';
import {
  Badge,
  Button,
  Card,
  Input,
  LoadingCards,
  Select,
  Textarea,
} from '@/components/ui/Primitives';
import type { AiContextCategory, Profile, ThemePreference } from '@/lib/types';

const AI_CATEGORIES: Array<{ id: AiContextCategory; label: string; sensitive?: boolean }> = [
  { id: 'tasks', label: 'Tasks & Priorities' },
  { id: 'projects', label: 'Projects & Decisions' },
  { id: 'goals', label: 'Goals & Milestones' },
  { id: 'study', label: 'Study, Syllabus & Mock Tests' },
  { id: 'notes', label: 'Vault Notes' },
  { id: 'content', label: 'Content Studio' },
  { id: 'quotes', label: 'Quotes Library' },
  { id: 'contacts', label: 'Network CRM Contacts', sensitive: true },
  { id: 'journal', label: 'Personal Journal & Reviews', sensitive: true },
  { id: 'finance', label: 'Finance & Transactions', sensitive: true },
];

export default function SettingsPage() {
  const { setTheme } = useTheme();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [runtime, setRuntime] = useState<{
    mode: 'supabase' | 'local';
    supabaseConfigured: boolean;
    aiConfigured: boolean;
    allowlistedEmailConfigured: boolean;
    cronSecretConfigured?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  const [importEntity, setImportEntity] = useState<'tasks' | 'notes' | 'contacts' | 'quotes' | 'transactions'>('tasks');
  const [importJson, setImportJson] = useState('');
  const [importMsg, setImportMsg] = useState('');

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/profile');
      if (res.ok) {
        const json = (await res.json()) as {
          profile: Profile;
          runtime: NonNullable<typeof runtime>;
        };
        setProfile(json.profile);
        setRuntime(json.runtime);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          display_name: profile.display_name,
          tagline: profile.tagline,
          timezone: profile.timezone,
          currency: profile.currency,
          theme: profile.theme,
          default_focus_minutes: profile.default_focus_minutes,
          daily_study_goal_minutes: profile.daily_study_goal_minutes,
          notifications_enabled: profile.notifications_enabled,
          ai_provider: profile.ai_provider,
          ai_model: profile.ai_model,
          ai_allowed_categories: profile.ai_allowed_categories,
        }),
      });
      if (res.ok) {
        setTheme(profile.theme);
        setSavedMsg('Settings saved.');
        window.dispatchEvent(new CustomEvent('arc:data-updated'));
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleAiCategory = (cat: AiContextCategory) => {
    if (!profile) return;
    const set = new Set(profile.ai_allowed_categories);
    if (set.has(cat)) set.delete(cat);
    else set.add(cat);
    setProfile({ ...profile, ai_allowed_categories: Array.from(set) });
  };

  if (loading || !profile || !runtime) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Settings & Security</h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Profile, appearance, study goals, AI privacy permissions, and full data backup.
        </p>
      </div>

      {/* Security & Integration Status */}
      <Card className="space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Shield className="h-4 w-4 text-[var(--arc-accent-text)]" />
          Runtime & Security Status
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={runtime.supabaseConfigured ? 'green' : 'amber'}>
            Database: {runtime.supabaseConfigured ? 'Supabase PostgreSQL + RLS' : 'Local Private Store (.arc-data)'}
          </Badge>
          <Badge tone={runtime.aiConfigured ? 'green' : 'amber'}>
            ARC AI: {runtime.aiConfigured ? 'Configured (Server-side)' : 'GROQ_API_KEY not set'}
          </Badge>
          <Badge tone={runtime.allowlistedEmailConfigured ? 'green' : 'neutral'}>
            Email Allowlist: {runtime.allowlistedEmailConfigured ? 'Enforced' : 'Single-user mode'}
          </Badge>
        </div>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Signed in as <strong>{profile.email}</strong>. Public registration is disabled across ARC.
        </p>
      </Card>

      {/* Interactive Connected Apps Cable Board */}
      <ConnectedAppsBoard
        runtime={runtime}
        hubName="ARC System Core"
        hubSummary="Verified server database, AI inference engine & external OAuth connectors"
      />

      {/* Web Push & Scheduled Briefing Alerts */}
      <PushNotificationSettings
        cronSecretConfigured={runtime.cronSecretConfigured}
      />

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="space-y-3">
            <h2 className="text-sm font-semibold">Profile & Appearance</h2>
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Display Name</label>
              <Input
                value={profile.display_name}
                onChange={(e) => setProfile({ ...profile, display_name: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Tagline</label>
              <Input
                value={profile.tagline}
                onChange={(e) => setProfile({ ...profile, tagline: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Theme</label>
                <Select
                  value={profile.theme}
                  onChange={(e) =>
                    setProfile({ ...profile, theme: e.target.value as ThemePreference })
                  }
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Currency</label>
                <Select
                  value={profile.currency}
                  onChange={(e) => setProfile({ ...profile, currency: e.target.value })}
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Timezone</label>
                <Input
                  value={profile.timezone}
                  onChange={(e) => setProfile({ ...profile, timezone: e.target.value })}
                />
              </div>
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-sm font-semibold">Study & Notification Preferences</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">
                  Default Focus Duration (mins)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={180}
                  value={profile.default_focus_minutes}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      default_focus_minutes: Number(e.target.value) || 25,
                    })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">
                  Daily Study Goal (mins)
                </label>
                <Input
                  type="number"
                  min={30}
                  max={960}
                  value={profile.daily_study_goal_minutes}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      daily_study_goal_minutes: Number(e.target.value) || 360,
                    })
                  }
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs pt-2 cursor-pointer">
              <input
                type="checkbox"
                checked={profile.notifications_enabled}
                onChange={(e) =>
                  setProfile({ ...profile, notifications_enabled: e.target.checked })
                }
              />
              Enable in-app reminders for overdue tasks, revisions, and follow-ups
            </label>
          </Card>
        </div>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">ARC AI Model & Privacy Permissions</h2>
          <BrowserSpeechSetting />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Provider</label>
              <Input
                value={profile.ai_provider}
                onChange={(e) => setProfile({ ...profile, ai_provider: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">Model</label>
              <Input
                value={profile.ai_model}
                onChange={(e) => setProfile({ ...profile, ai_model: e.target.value })}
              />
            </div>
          </div>

          <div className="text-xs font-medium pt-1">
            Categories permitted to be shared with external AI service:
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {AI_CATEGORIES.map((c) => {
              const checked = profile.ai_allowed_categories.includes(c.id);
              return (
                <label
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] px-3 py-2.5 text-xs cursor-pointer"
                >
                  <span>{c.label}</span>
                  <div className="flex items-center gap-1.5">
                    {c.sensitive && <Badge tone="amber">Private</Badge>}
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAiCategory(c.id)}
                    />
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2">
            {savedMsg ? (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--arc-success)]">
                <Check className="h-4 w-4" /> {savedMsg}
              </span>
            ) : (
              <span />
            )}
            <Button type="submit" loading={saving}>
              Save Settings
            </Button>
          </div>
        </Card>
      </form>

      {/* Export & Import */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Export & Backup</h2>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Download a complete JSON snapshot of your ARC personal command system, or export CSV sheets for individual modules.
          </p>
          <div className="flex flex-wrap gap-2">
            <a href="/api/export?format=json">
              <Button type="button" size="sm">
                <Download className="h-4 w-4" /> Full JSON Backup
              </Button>
            </a>
            {(['tasks', 'notes', 'contacts', 'transactions', 'quotes'] as const).map((ent) => (
              <a key={ent} href={`/api/export?format=csv&entity=${ent}`}>
                <Button type="button" size="sm" variant="secondary">
                  CSV: {ent}
                </Button>
              </a>
            ))}
          </div>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">Structured JSON Import</h2>
          <div className="flex gap-2">
            <Select
              value={importEntity}
              onChange={(e) => setImportEntity(e.target.value as typeof importEntity)}
            >
              <option value="tasks">Tasks</option>
              <option value="notes">Notes</option>
              <option value="contacts">Contacts</option>
              <option value="quotes">Quotes</option>
              <option value="transactions">Transactions</option>
            </Select>
          </div>
          <Textarea
            rows={3}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder='Paste JSON array e.g. [{"title":"Sample task","priority":"medium","status":"todo"}]'
          />
          {importMsg && <p className="text-xs text-[var(--arc-success)]">{importMsg}</p>}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              setImportMsg('');
              try {
                const records = JSON.parse(importJson) as unknown;
                if (!Array.isArray(records)) {
                  setImportMsg('Paste a JSON array of records.');
                  return;
                }
                const res = await fetch('/api/import', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ entity: importEntity, records }),
                });
                const json = (await res.json()) as {
                  importedCount?: number;
                  error?: string;
                };
                if (!res.ok) {
                  setImportMsg(json.error || 'Import failed.');
                  return;
                }
                setImportMsg(`Imported ${json.importedCount || 0} ${importEntity} record(s).`);
                setImportJson('');
              } catch {
                setImportMsg('Invalid JSON syntax.');
              }
            }}
          >
            <Upload className="h-4 w-4" /> Import Records
          </Button>
        </Card>
      </div>
    </div>
  );
}
