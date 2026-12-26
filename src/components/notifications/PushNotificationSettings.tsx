'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Clock,
  Laptop,
  Moon,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  cn,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { NotificationCategoryPreferences, NotificationPreference } from '@/lib/types';

interface SafePushDevice {
  id: string;
  device_label: string;
  endpoint_host: string;
  is_active: boolean;
  failure_count: number;
  last_error_code: string | null;
  last_sent_at: string | null;
  created_at: string;
}

interface SafeDeliveryItem {
  id: string;
  report_id: string | null;
  notification_type: string;
  title: string;
  status: string;
  devices_attempted: number;
  devices_succeeded: number;
  last_error_code: string | null;
  created_at: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(outputBuffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectClientDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser Device';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android') && ua.includes('samsung')) return 'Samsung Galaxy S24 / Android';
  if (ua.includes('android')) return 'Android PWA';
  if (ua.includes('iphone')) return 'iPhone PWA';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('windows')) return 'Windows Desktop';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac Desktop';
  return 'Browser Device';
}

const CATEGORY_LABELS: Array<{ key: keyof NotificationCategoryPreferences; label: string }> = [
  { key: 'briefings', label: 'Morning & Nightly Briefings' },
  { key: 'calendar', label: 'Calendar Alerts' },
  { key: 'study', label: 'Study & JEE Revisions' },
  { key: 'tasks', label: 'Tasks & Deadlines' },
  { key: 'business', label: 'Business & LeadSense' },
  { key: 'gmail', label: 'Important Gmail Highlights' },
];

export function PushNotificationSettings({
  cronSecretConfigured,
}: {
  cronSecretConfigured?: boolean;
}) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [subscriptions, setSubscriptions] = useState<SafePushDevice[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreference | null>(null);
  const [deliveries, setDeliveries] = useState<SafeDeliveryItem[]>([]);

  const [permissionState, setPermissionState] = useState<
    'granted' | 'denied' | 'default' | 'unsupported'
  >('default');
  const [browserHasSub, setBrowserHasSub] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [nudgingTasks, setNudgingTasks] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsSavedMsg, setPrefsSavedMsg] = useState('');

  const refreshPushState = useCallback(async () => {
    try {
      const [subRes, prefRes, delRes] = await Promise.all([
        fetch('/api/push/subscriptions'),
        fetch('/api/push/preferences'),
        fetch('/api/push/deliveries'),
      ]);

      if (subRes.ok) {
        const subJson = (await subRes.json()) as {
          configured: boolean;
          error: string | null;
          vapidPublicKey: string;
          subscriptions: SafePushDevice[];
        };
        setConfigured(Boolean(subJson.configured));
        setConfigError(subJson.error || null);
        setVapidPublicKey(subJson.vapidPublicKey || '');
        setSubscriptions(Array.isArray(subJson.subscriptions) ? subJson.subscriptions : []);
      }

      if (prefRes.ok) {
        const prefJson = (await prefRes.json()) as { preferences: NotificationPreference };
        setPreferences(prefJson.preferences);
      }

      if (delRes.ok) {
        const delJson = (await delRes.json()) as { deliveries: SafeDeliveryItem[] };
        setDeliveries(Array.isArray(delJson.deliveries) ? delJson.deliveries : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshPushState();

    if (typeof window === 'undefined') return;
    const supported =
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window;

    queueMicrotask(() => {
      if (!supported) {
        setPermissionState('unsupported');
        return;
      }
      setPermissionState(Notification.permission);
    });

    if (!supported) return;

    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setBrowserHasSub(Boolean(sub)))
      .catch(() => {});
  }, [refreshPushState]);

  const handleEnableBrowserPush = async () => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      showToast({
        title: 'Push not supported in this browser',
        description: 'On iOS, install ARC to your Home Screen first. Android Chrome & desktop support Web Push directly.',
        tone: 'amber',
      });
      return;
    }

    if (!configured || !vapidPublicKey) {
      showToast({
        title: 'Server VAPID keys not configured',
        description: configError || 'Add NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to server environment variables.',
        tone: 'amber',
      });
      return;
    }

    setSubscribing(true);
    try {
      // Explicit user action only — never request notification permission on page load
      const permission = await Notification.requestPermission();
      setPermissionState(permission);
      if (permission !== 'granted') {
        showToast({
          title: 'Notification permission not granted',
          description:
            permission === 'denied'
              ? 'Browser notifications are blocked for this site. Re-enable them in site settings.'
              : 'Permission prompt was dismissed.',
          tone: 'amber',
        });
        return;
      }

      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      const json = subscription.toJSON();
      const res = await fetch('/api/push/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: json.keys,
          deviceLabel: detectClientDeviceLabel(),
        }),
      });

      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast({
          title: 'Could not register device',
          description: data.error || 'Server rejected push subscription.',
          tone: 'red',
        });
        return;
      }

      setBrowserHasSub(true);
      await refreshPushState();
      showToast({
        title: 'Device subscribed for ARC Push',
        description: 'This browser can now receive Morning Briefings and Nightly Reviews.',
        tone: 'green',
      });
    } catch (err) {
      showToast({
        title: 'Push subscription failed',
        description: err instanceof Error ? err.message : 'Unable to register service worker push.',
        tone: 'red',
      });
    } finally {
      setSubscribing(false);
    }
  };

  const handleDisableThisDevice = async () => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await sub.unsubscribe();
        }
        setBrowserHasSub(false);
      } catch {
        // Ignore browser unsubscribe errors and let user manage server rows
      }
    }
    showToast({
      title: 'Browser push paused locally',
      description: 'Remove any stale device entry below if no longer needed.',
      tone: 'neutral',
    });
  };

  const handleRemoveDevice = async (id: string) => {
    const res = await fetch(`/api/push/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setSubscriptions((prev) => prev.filter((s) => s.id !== id));
      showToast({ title: 'Device removed', tone: 'neutral' });
    }
  };

  const handleSendTestNotification = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: { succeeded: number; attempted: number; lastErrorCode: string | null };
      };
      if (!res.ok) {
        showToast({
          title: 'Test notification not sent',
          description: data.error || 'Register an active device first.',
          tone: 'amber',
        });
        return;
      }

      await refreshPushState();
      if (data.ok) {
        showToast({
          title: 'Test push dispatched',
          description: `Sent to ${data.result?.succeeded || 0} of ${data.result?.attempted || 0} active device(s).`,
          tone: 'green',
        });
      } else {
        showToast({
          title: 'Push delivery failed',
          description: data.result?.lastErrorCode || 'Push gateway rejected delivery.',
          tone: 'red',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handlePushPendingTasksNow = async () => {
    setNudgingTasks(true);
    try {
      const res = await fetch('/api/push/pending-tasks', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        action?: string;
        message?: string;
        error?: string;
        summary?: { openCount: number; overdueCount: number; dueRevisionsCount: number };
        result?: { succeeded: number; attempted: number; lastErrorCode: string | null };
      };
      if (!res.ok) {
        showToast({
          title: 'Pending-task push not sent',
          description: data.error || 'Register an active device first.',
          tone: 'amber',
        });
        return;
      }
      await refreshPushState();
      if (data.action === 'no_pending_items') {
        showToast({
          title: 'All clear — nothing pending',
          description: data.message || 'Zero pending tasks or due revisions right now.',
          tone: 'green',
        });
        return;
      }
      if (data.ok) {
        showToast({
          title: 'Pending-task nudge sent',
          description: `Alerted ${data.result?.succeeded || 0}/${data.result?.attempted || 0} device(s) · ${data.summary?.openCount || 0} pending task(s).`,
          tone: 'green',
        });
      } else {
        showToast({
          title: 'Pending-task push failed',
          description: data.result?.lastErrorCode || 'Push gateway rejected delivery.',
          tone: 'red',
        });
      }
    } finally {
      setNudgingTasks(false);
    }
  };

  const handleSavePreferences = async () => {
    if (!preferences) return;
    setSavingPrefs(true);
    setPrefsSavedMsg('');
    try {
      const res = await fetch('/api/push/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          push_enabled: preferences.push_enabled,
          morning_briefing_enabled: preferences.morning_briefing_enabled,
          morning_time: preferences.morning_time,
          nightly_review_enabled: preferences.nightly_review_enabled,
          nightly_time: preferences.nightly_time,
          timezone: preferences.timezone,
          quiet_hours_enabled: preferences.quiet_hours_enabled,
          quiet_hours_start: preferences.quiet_hours_start,
          quiet_hours_end: preferences.quiet_hours_end,
          categories: preferences.categories,
        }),
      });
      const json = (await res.json()) as {
        preferences?: NotificationPreference;
        error?: string;
      };
      if (!res.ok) {
        showToast({
          title: 'Could not save schedule preferences',
          description: json.error || 'Validation failed.',
          tone: 'red',
        });
        return;
      }
      if (json.preferences) setPreferences(json.preferences);
      setPrefsSavedMsg('Push & briefing schedule saved.');
      showToast({
        title: 'Briefing schedule updated',
        tone: 'green',
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Bell className="h-4 w-4 text-[var(--arc-accent-text)]" />
            Web Push &amp; Daily Briefing Alerts
          </div>
          <p className="mt-1 text-xs text-[var(--arc-text-muted)]">
            Real VAPID Web Push across multiple devices. Payloads carry only generic alert titles + report links—sensitive personal data stays behind authentication.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Badge tone={configured ? 'green' : 'amber'}>
            VAPID: {configured ? 'Configured' : 'Missing server keys'}
          </Badge>
          <Badge
            tone={
              permissionState === 'granted'
                ? 'green'
                : permissionState === 'denied'
                  ? 'red'
                  : 'neutral'
            }
          >
            Browser Permission: {permissionState}
          </Badge>
          {typeof cronSecretConfigured === 'boolean' && (
            <Badge tone={cronSecretConfigured ? 'green' : 'amber'}>
              Cron Auth: {cronSecretConfigured ? 'Configured' : 'ARC_CRON_SECRET unset'}
            </Badge>
          )}
        </div>
      </div>

      {configError && (
        <div className="rounded border border-[var(--arc-amber)]/35 bg-[var(--arc-amber-soft)] px-3 py-2 text-xs text-[var(--arc-text)]">
          {configError}
        </div>
      )}

      {/* Action Buttons — Explicit Permission Prompt Only on Click */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          onClick={handleEnableBrowserPush}
          loading={subscribing}
          disabled={permissionState === 'unsupported'}
        >
          <Bell className="h-4 w-4" />
          {browserHasSub ? 'Refresh Device Subscription' : 'Enable Push on This Device'}
        </Button>

        {browserHasSub && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={handleDisableThisDevice}
          >
            <BellOff className="h-4 w-4" />
            Pause This Browser
          </Button>
        )}

        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={handleSendTestNotification}
          loading={testing}
          disabled={!configured || subscriptions.filter((s) => s.is_active).length === 0}
        >
          <Send className="h-4 w-4" />
          Send Test Notification
        </Button>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => void handlePushPendingTasksNow()}
          loading={nudgingTasks}
          disabled={!configured || subscriptions.filter((s) => s.is_active).length === 0}
        >
          <Bell className="h-4 w-4 text-[var(--arc-accent-text)]" />
          Push Pending Tasks Now
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void refreshPushState()}
          disabled={loading}
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {/* Multi-device subscriptions */}
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
          Registered Devices ({subscriptions.filter((s) => s.is_active).length} active)
        </div>
        {subscriptions.length === 0 ? (
          <p className="rounded border border-dashed border-[var(--arc-border)] px-3 py-3 text-xs text-[var(--arc-text-muted)]">
            No devices registered yet. Click &ldquo;Enable Push on This Device&rdquo; on your Galaxy S24 PWA or desktop browser to subscribe.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {subscriptions.map((sub) => {
              const isPhone = /galaxy|android|iphone|ipad/i.test(sub.device_label);
              return (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isPhone ? (
                      <Smartphone className="h-4 w-4 shrink-0 text-[var(--arc-accent-text)]" />
                    ) : (
                      <Laptop className="h-4 w-4 shrink-0 text-[var(--arc-text-muted)]" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium truncate">
                          {sub.device_label}
                        </span>
                        <Badge tone={sub.is_active ? 'green' : 'red'}>
                          {sub.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                        Gateway: {sub.endpoint_host}
                        {sub.last_error_code ? ` · ${sub.last_error_code}` : ''}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveDevice(sub.id)}
                    aria-label={`Remove ${sub.device_label}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[var(--arc-border)] text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] hover:border-[var(--arc-danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Schedule, Quiet Hours & Category Preferences */}
      {preferences && (
        <div className="space-y-3 border-t border-[var(--arc-border)] pt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] px-3 py-2 text-xs cursor-pointer">
              <span>Master Push Delivery</span>
              <input
                type="checkbox"
                checked={preferences.push_enabled}
                onChange={(e) =>
                  setPreferences({ ...preferences, push_enabled: e.target.checked })
                }
              />
            </label>

            <div className="rounded border border-[var(--arc-border)] px-3 py-2 space-y-1.5">
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="flex items-center gap-1.5 font-medium">
                  <Clock className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                  Morning Briefing
                </span>
                <input
                  type="checkbox"
                  checked={preferences.morning_briefing_enabled}
                  onChange={(e) =>
                    setPreferences({
                      ...preferences,
                      morning_briefing_enabled: e.target.checked,
                    })
                  }
                />
              </label>
              <Input
                type="time"
                value={preferences.morning_time}
                onChange={(e) =>
                  setPreferences({ ...preferences, morning_time: e.target.value })
                }
                aria-label="Morning briefing time"
              />
            </div>

            <div className="rounded border border-[var(--arc-border)] px-3 py-2 space-y-1.5">
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="flex items-center gap-1.5 font-medium">
                  <Moon className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                  Nightly Review
                </span>
                <input
                  type="checkbox"
                  checked={preferences.nightly_review_enabled}
                  onChange={(e) =>
                    setPreferences({
                      ...preferences,
                      nightly_review_enabled: e.target.checked,
                    })
                  }
                />
              </label>
              <Input
                type="time"
                value={preferences.nightly_time}
                onChange={(e) =>
                  setPreferences({ ...preferences, nightly_time: e.target.value })
                }
                aria-label="Nightly review time"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">
                Briefing Timezone
              </label>
              <Input
                value={preferences.timezone}
                onChange={(e) =>
                  setPreferences({ ...preferences, timezone: e.target.value })
                }
                placeholder="Asia/Kolkata"
              />
            </div>
            <div>
              <label className="mb-1 flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
                <span>Quiet Hours Start</span>
                <input
                  type="checkbox"
                  checked={preferences.quiet_hours_enabled}
                  onChange={(e) =>
                    setPreferences({
                      ...preferences,
                      quiet_hours_enabled: e.target.checked,
                    })
                  }
                  aria-label="Enable quiet hours"
                />
              </label>
              <Input
                type="time"
                value={preferences.quiet_hours_start}
                onChange={(e) =>
                  setPreferences({
                    ...preferences,
                    quiet_hours_start: e.target.value,
                  })
                }
                disabled={!preferences.quiet_hours_enabled}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--arc-text-muted)]">
                Quiet Hours End
              </label>
              <Input
                type="time"
                value={preferences.quiet_hours_end}
                onChange={(e) =>
                  setPreferences({ ...preferences, quiet_hours_end: e.target.value })
                }
                disabled={!preferences.quiet_hours_enabled}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-[var(--arc-text-muted)]">
              Notification Categories
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {CATEGORY_LABELS.map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] px-3 py-2 text-xs cursor-pointer"
                >
                  <span>{item.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(preferences.categories[item.key])}
                    onChange={(e) =>
                      setPreferences({
                        ...preferences,
                        categories: {
                          ...preferences.categories,
                          [item.key]: e.target.checked,
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {prefsSavedMsg ? (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--arc-success)]">
                <Check className="h-4 w-4" /> {prefsSavedMsg}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--arc-text-muted)]">
                Defaults: 07:00 Morning · 21:00 Nightly. Automatic pending-task nudges follow the Tasks &amp; Deadlines toggle (turn Quiet Hours off for 24/7 alerts).
              </span>
            )}
            <Button
              type="button"
              size="sm"
              onClick={handleSavePreferences}
              loading={savingPrefs}
            >
              Save Notification Preferences
            </Button>
          </div>
        </div>
      )}

      {/* Recent Deliveries */}
      {deliveries.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--arc-border)] pt-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
            Recent Push Delivery Log
          </div>
          <div className="space-y-1">
            {deliveries.slice(0, 5).map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--arc-border)] px-2.5 py-1.5 text-[11px]"
              >
                <span className="font-medium truncate">{d.title}</span>
                <div className="flex items-center gap-2">
                  <span className="text-[var(--arc-text-muted)]">
                    {d.devices_succeeded}/{d.devices_attempted} devices
                  </span>
                  <Badge
                    tone={
                      d.status === 'sent'
                        ? 'green'
                        : d.status === 'failed'
                          ? 'red'
                          : 'amber'
                    }
                  >
                    {d.status}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
