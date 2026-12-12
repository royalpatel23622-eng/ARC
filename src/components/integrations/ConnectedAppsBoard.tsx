'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  Info,
  KeyRound,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { Button, Modal } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

export interface RuntimeConnectionInfo {
  mode: 'supabase' | 'local';
  supabaseConfigured: boolean;
  aiConfigured: boolean;
  allowlistedEmailConfigured?: boolean;
  aiProvider?: string;
  aiModel?: string;
  googleOAuthConfigured?: boolean;
  googleOAuthPartial?: boolean;
  googleOAuthError?: string | null;
  integrationVaultReady?: boolean;
}

export interface GoogleIntegrationStatusView {
  configured: boolean;
  partial: boolean;
  vaultReady: boolean;
  configError: string | null;
  connection: {
    status: 'disconnected' | 'connected' | 'expired' | 'revoked' | 'error';
    accountEmail: string;
    grantedScopes: string[];
    gmailPermissionGranted: boolean;
    calendarListPermissionGranted?: boolean;
    calendarReadPermissionGranted: boolean;
    calendarSyncPermissionGranted?: boolean;
    calendarFullEventsPermissionGranted?: boolean;
    calendarWritePermissionGranted?: boolean;
    gmailSyncImplemented: false;
    calendarSyncImplemented: boolean;
    lastCalendarSyncedAt?: string | null;
    syncedCalendarsCount?: number;
    tokenStatus: 'none' | 'valid' | 'expired' | 'revoked' | 'error';
    lastErrorCode: string | null;
    updatedAt: string | null;
  };
}

interface AppConnectorSpec {
  id: 'supabase' | 'groq' | 'gmail' | 'calendar';
  name: string;
  subtitle: string;
  cableColor: string;
  glowColor: string;
  configured: boolean;
  connectedByDefault: boolean;
  detailText: string;
  hubActionLabel: string;
  honestNote: string;
}

function BrandTileIcon({ id }: { id: AppConnectorSpec['id'] }) {
  if (id === 'supabase') {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M13.3 20.6C12.7 21.3 11.5 20.9 11.5 20V13.4H18.4C19.6 13.4 20.3 14.8 19.5 15.8L13.3 20.6Z"
          fill="#3ECF8E"
        />
        <path
          d="M10.7 3.4C11.3 2.7 12.5 3.1 12.5 4V10.6H5.6C4.4 10.6 3.7 9.2 4.5 8.2L10.7 3.4Z"
          fill="#3ECF8E"
          opacity="0.72"
        />
      </svg>
    );
  }
  if (id === 'groq') {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#FF6D1F" />
        <circle cx="12" cy="12" r="5" stroke="#FAF3E1" strokeWidth="2.4" />
        <path d="M12 12L17 17" stroke="#FAF3E1" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === 'gmail') {
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M4 7.5V17.5C4 18.1 4.4 18.5 5 18.5H7.2V10.8L12 14.3L16.8 10.8V18.5H19C19.6 18.5 20 18.1 20 17.5V7.5C20 6.3 18.6 5.6 17.6 6.4L12 10.6L6.4 6.4C5.4 5.6 4 6.3 4 7.5Z"
          fill="#EA4335"
        />
        <path d="M4 7.5V17.5C4 18.1 4.4 18.5 5 18.5H7.2V10.8L4 8.4V7.5Z" fill="#4285F4" />
        <path d="M20 7.5V17.5C20 18.1 19.6 18.5 19 18.5H16.8V10.8L20 8.4V7.5Z" fill="#34A853" />
      </svg>
    );
  }
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="4" width="17" height="16.5" rx="3" fill="#FAF3E1" />
      <path d="M3.5 7C3.5 5.3 4.8 4 6.5 4H17.5C19.2 4 20.5 5.3 20.5 7V8.5H3.5V7Z" fill="#3B82F6" />
      <text
        x="12"
        y="16.8"
        textAnchor="middle"
        fill="#222222"
        fontSize="8.5"
        fontWeight="800"
        fontFamily="monospace"
      >
        31
      </text>
    </svg>
  );
}

/**
 * Interactive Connected Apps Cable Board (directly reproducing References 1 & 2):
 * - Top app tiles display authentic icons & real configuration status
 * - White/warm ivory USB plug heads hang vertically on curved SVG cables
 * - Configured engines (Supabase/Local Store & Groq AI) can be visually docked/undocked
 *   while unconfigured external OAuth providers (Gmail, Google Calendar) remain honestly
 *   "Not connected" above "Empty" sockets and open an honest configuration drawer on pull/click.
 */
export function ConnectedAppsBoard({
  runtime,
  hubName = 'ARC Command Hub',
  hubSummary = 'Verified data engines & upcoming external OAuth bridges',
  className = '',
}: {
  runtime: RuntimeConnectionInfo | null;
  hubName?: string;
  hubSummary?: string;
  className?: string;
}) {
  const { showToast } = useToast();
  const [googleStatus, setGoogleStatus] = useState<GoogleIntegrationStatusView | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [syncingCalendar, setSyncingCalendar] = useState(false);

  const loadGoogleStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/integrations/google/status');
      if (res.ok) {
        const json = (await res.json()) as GoogleIntegrationStatusView;
        setGoogleStatus(json);
      }
    } catch {
      // Keep UI functional when status endpoint is temporarily unreachable
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadGoogleStatus(), 0);
    return () => window.clearTimeout(t);
  }, [loadGoogleStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ok = params.get('google');
    const err = params.get('google_error');
    if (ok === 'connected') {
      showToast({
        title: 'Google account linked',
        description: 'Encrypted offline credentials saved in ARC server vault.',
        tone: 'green',
      });
    } else if (err) {
      showToast({
        title: 'Google connection not completed',
        description: `OAuth status: ${err.replace(/_/g, ' ')}`,
        tone: 'red',
      });
    }
  }, [showToast]);

  const gConn = googleStatus?.connection;
  const googleConfigured = Boolean(
    googleStatus?.configured ?? runtime?.googleOAuthConfigured
  );
  const googleVaultReady = Boolean(
    googleStatus?.vaultReady ?? runtime?.integrationVaultReady
  );
  const googleConnected = gConn?.status === 'connected';
  const gmailPerm = Boolean(googleConnected && gConn?.gmailPermissionGranted);
  const calReadPerm = Boolean(googleConnected && gConn?.calendarReadPermissionGranted);
  const calListPerm = Boolean(googleConnected && gConn?.calendarListPermissionGranted);
  const calSyncPerm = Boolean(googleConnected && calReadPerm && calListPerm);
  const calFullPerm = Boolean(googleConnected && gConn?.calendarFullEventsPermissionGranted);
  const calWritePerm = Boolean(googleConnected && gConn?.calendarWritePermissionGranted);

  const startGoogleOAuth = async (
    scope: 'identity' | 'gmail' | 'calendar_read' | 'calendar',
    mode: 'connect' | 'incremental' | 'reconnect'
  ) => {
    const returnTo =
      typeof window !== 'undefined' ? window.location.pathname : '/business';
    const target = `/api/integrations/google/connect?scope=${encodeURIComponent(
      scope
    )}&mode=${encodeURIComponent(mode)}&returnTo=${encodeURIComponent(returnTo)}&format=json`;
    try {
      const res = await fetch(target);
      const json = (await res.json().catch(() => ({}))) as { authUrl?: string; error?: string };
      if (!res.ok || !json.authUrl) {
        showToast({
          title: 'Cannot start Google OAuth',
          description: json.error || 'OAuth endpoint rejected the request.',
          tone: 'red',
        });
        return;
      }
      window.location.assign(json.authUrl);
    } catch {
      showToast({
        title: 'Network error',
        description: 'Could not reach Google OAuth start endpoint.',
        tone: 'red',
      });
    }
  };

  const handleDisconnectGoogle = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/integrations/google/disconnect', {
        method: 'POST',
      });
      const json = (await res.json().catch(() => ({}))) as GoogleIntegrationStatusView & {
        error?: string;
      };
      if (!res.ok) {
        showToast({
          title: 'Disconnect failed',
          description: json.error || 'Could not disconnect Google account.',
          tone: 'red',
        });
        return;
      }
      setGoogleStatus(json);
      showToast({
        title: 'Google account disconnected',
        description: 'Refresh token revoked and purged from server vault.',
        tone: 'green',
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSyncCalendarNow = async () => {
    if (syncingCalendar) return;
    setSyncingCalendar(true);
    try {
      const res = await fetch('/api/integrations/google/calendar/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullResync: false }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        calendarsSynced?: number;
        eventsUpserted?: number;
        skipped?: boolean;
      };
      if (!res.ok) {
        showToast({
          title: 'Calendar sync failed',
          description: json.error || 'Unable to sync Google Calendar.',
          tone: 'red',
        });
        return;
      }
      await loadGoogleStatus();
      window.dispatchEvent(new CustomEvent('arc:data-updated'));
      showToast({
        title: json.skipped ? 'Sync already running' : 'Google Calendar synced',
        description: json.skipped
          ? 'Another sync is currently completing.'
          : `${json.calendarsSynced ?? 0} calendar(s) · ${json.eventsUpserted ?? 0} active event(s).`,
        tone: 'green',
      });
    } finally {
      setSyncingCalendar(false);
    }
  };

  const specs = useMemo<AppConnectorSpec[]>(() => {
    const supaActive = Boolean(runtime?.supabaseConfigured);
    const groqActive = Boolean(runtime?.aiConfigured);

    return [
      {
        id: 'supabase',
        name: supaActive ? 'Supabase' : 'Local Vault',
        subtitle: supaActive ? 'PostgreSQL + RLS synced' : 'Active local storage',
        cableColor: '#3ECF8E',
        glowColor: 'rgba(62, 207, 142, 0.35)',
        configured: true,
        connectedByDefault: true,
        detailText: supaActive
          ? 'PostgreSQL tables & authenticated RLS session are live.'
          : 'Running in verified Local Private Store mode (.arc-data).',
        hubActionLabel: supaActive ? 'Synced' : 'Local Active',
        honestNote: supaActive
          ? 'Supabase URL, publishable key, and authenticated user session are active. Toggle plug to inspect routing status.'
          : 'ARC is currently persisting all records cleanly into your local private JSON store.',
      },
      {
        id: 'groq',
        name: 'Groq AI',
        subtitle: groqActive
          ? runtime?.aiModel || 'LLM ready'
          : 'Not connected',
        cableColor: '#FF6D1F',
        glowColor: 'rgba(255, 109, 31, 0.42)',
        configured: groqActive,
        connectedByDefault: groqActive,
        detailText: groqActive
          ? `Server-side ${runtime?.aiProvider ?? 'groq'} inference active.`
          : 'Set GROQ_API_KEY in .env.local to activate AI reasoning.',
        hubActionLabel: groqActive ? 'AI Active' : 'Not configured',
        honestNote: groqActive
          ? `Connected securely on server-side (${runtime?.aiModel ?? 'Groq'}). Context queries stay private to your authenticated account.`
          : 'GROQ_API_KEY is not configured in this environment. ARC never simulates AI answers; configure GROQ_API_KEY server-side to connect.',
      },
      {
        id: 'gmail',
        name: 'Gmail',
        subtitle: gmailPerm
          ? 'Read scope ready (Phase 3.4)'
          : googleConnected
            ? 'Identity linked · Not granted'
            : 'Not connected',
        cableColor: '#3B82F6',
        glowColor: 'rgba(59, 130, 246, 0.35)',
        configured: false,
        connectedByDefault: false,
        detailText: gmailPerm
          ? `gmail.readonly granted for ${gConn?.accountEmail || 'your account'} — email sync arrives in Phase 3.4.`
          : 'Phase 3.1 establishes Google OAuth identity first; grant gmail.readonly incrementally when ready.',
        hubActionLabel: gmailPerm ? 'Scope Ready' : 'Phase 3 OAuth',
        honestNote: gmailPerm
          ? 'Read-only Gmail permission is stored cleanly via your unified Google connection. Active email triage & sync will roll out in Phase 3.4.'
          : googleConnected
            ? 'Your Google identity is connected, but Gmail access has not been requested yet. Add read-only permission incrementally whenever ready.'
            : 'Connect your Google account below first (identity-only), then add Gmail Read-Only incrementally.',
      },
      {
        id: 'calendar',
        name: 'G-Calendar',
        subtitle: calSyncPerm
          ? calWritePerm
            ? calFullPerm
              ? `Full two-way synced (${gConn?.syncedCalendarsCount ?? 0} cal)`
              : `Two-way synced · upgrade (${gConn?.syncedCalendarsCount ?? 0} cal)`
            : 'Read-only synced'
          : calReadPerm
            ? 'Needs calendar list scope'
            : googleConnected
              ? 'Identity linked · Not granted'
              : 'Not connected',
        cableColor: '#FBBF24',
        glowColor: 'rgba(251, 191, 36, 0.35)',
        configured: calSyncPerm,
        connectedByDefault: calSyncPerm,
        detailText: calSyncPerm
          ? calWritePerm
            ? `${calFullPerm ? 'calendar.events' : 'calendar.events.owned'} + calendarlist.readonly active for ${gConn?.accountEmail || 'your account'}${
                gConn?.lastCalendarSyncedAt
                  ? ` · Last sync ${new Date(gConn.lastCalendarSyncedAt).toLocaleString()}`
                  : ''
              }.`
            : `Read-only Calendar scope active for ${gConn?.accountEmail || 'your account'}. Enable full Calendar access (\`calendar.events\`) to manage events across all accessible calendars.`
          : calReadPerm
            ? `Event permission granted for ${gConn?.accountEmail || 'your account'}, but calendar.calendarlist.readonly is missing for calendarList.list sync.`
            : 'Grant Google Calendar (`calendar.events` + `calendar.calendarlist.readonly`) to sync schedules and approve ARC events.',
        hubActionLabel: calSyncPerm
          ? calWritePerm
            ? calFullPerm
              ? 'Full Sync Active'
              : 'Upgrade Scope'
            : 'Read Sync Active'
          : calReadPerm
            ? 'Needs List Scope'
            : 'Grant Calendar',
        honestNote: calSyncPerm
          ? calWritePerm
            ? calFullPerm
              ? 'Full calendar-events permission (`calendar.events` + `calendar.calendarlist.readonly`) is active across accessible calendars. Synced events appear in Calendar, Plan, Study, and ARC Intelligence, and writes require approval.'
              : 'Owned-calendar scope is active. Upgrade incrementally to `calendar.events` so ARC can access and manage events across all your accessible calendars without disconnecting.'
            : 'Read-only owned-calendar and calendar-list permissions are active. Upgrade incrementally to `calendar.events` whenever you want ARC to create, update, or delete events after approval.'
          : calReadPerm
            ? 'Your account has event permissions, but Google requires `calendar.calendarlist.readonly` for calendarList.list synchronization. Click "Grant Calendar List Sync" to add it incrementally without disconnecting.'
            : googleConnected
              ? 'Your Google identity is connected, but Calendar permission has not been granted yet.'
              : 'Connect your Google account below, then enable Google Calendar access incrementally.',
      },
    ];
  }, [runtime, googleConnected, gConn, gmailPerm, calReadPerm, calSyncPerm, calFullPerm, calWritePerm]);

  const [pluggedOverrides, setPluggedOverrides] = useState<
    Partial<Record<AppConnectorSpec['id'], boolean>>
  >({});
  const [inspectApp, setInspectApp] = useState<AppConnectorSpec | null>(null);
  const [hoveredId, setHoveredId] = useState<AppConnectorSpec['id'] | null>(null);

  const isPlugged = (spec: AppConnectorSpec) => {
    if (!spec.configured) return false;
    return pluggedOverrides[spec.id] ?? spec.connectedByDefault;
  };

  const connectedCount = specs.filter(isPlugged).length;

  const handleSocketOrPlugClick = (spec: AppConnectorSpec) => {
    if (!spec.configured) {
      setInspectApp(spec);
      return;
    }
    setPluggedOverrides((prev) => ({
      ...prev,
      [spec.id]: !(prev[spec.id] ?? spec.connectedByDefault),
    }));
  };

  const handleDragStart = (
    e: React.DragEvent,
    id: AppConnectorSpec['id']
  ) => {
    e.dataTransfer.setData('text/arc-connector', id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnSocket = (
    e: React.DragEvent,
    spec: AppConnectorSpec
  ) => {
    e.preventDefault();
    const draggedId = e.dataTransfer.getData('text/arc-connector');
    if (draggedId === spec.id) {
      handleSocketOrPlugClick(spec);
    }
  };

  return (
    <>
      <section
        className={`relative overflow-hidden rounded-[22px] border border-[#2C2C32] bg-[#141416] p-4 sm:p-6 text-[#FAF3E1] arc-dot-grid shadow-[0_20px_50px_-24px_rgba(0,0,0,0.65)] ${className}`}
        aria-label="Connect your apps"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-editorial text-2xl sm:text-[26px] font-medium tracking-tight text-[#FAF3E1]">
              Connect your apps
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#A39E93]">
              Pull or tap a cable into {hubName} to inspect live integration routes.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2F2F36] bg-[#1C1C20] px-3 py-1 text-xs font-mono text-[#F5E7C6]">
            <span
              className={`h-2 w-2 rounded-full ${
                connectedCount > 0 ? 'bg-[#3F9E6E]' : 'bg-[#6B675E]'
              }`}
            />
            {connectedCount} of {specs.length} connected
          </span>
        </div>

        {/* App Tiles + Hanging Cables -> Recessed Hub Dock */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          {specs.map((spec) => {
            const plugged = isPlugged(spec);
            const activeHover = hoveredId === spec.id;
            return (
              <div
                key={spec.id}
                className="flex flex-col items-center"
                onMouseEnter={() => setHoveredId(spec.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                {/* Top App Tile */}
                <button
                  type="button"
                  onClick={() => setInspectApp(spec)}
                  className={`group relative flex w-full flex-col items-center rounded-2xl border px-3 py-4 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D1F] ${
                    plugged
                      ? 'border-[#3B82F6]/50 bg-[#1B1B20]'
                      : 'border-[#27272C] bg-[#19191D] hover:border-[#3A3A42]'
                  }`}
                  style={
                    plugged
                      ? {
                          borderColor: `${spec.cableColor}88`,
                          boxShadow: `0 0 0 1px ${spec.cableColor}25`,
                        }
                      : undefined
                  }
                >
                  <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#242429] shadow-inner">
                    <BrandTileIcon id={spec.id} />
                  </div>
                  <span className="text-sm font-semibold text-[#FAF3E1]">
                    {spec.name}
                  </span>
                  <span
                    className={`mt-1 line-clamp-1 text-[11px] font-medium ${
                      plugged ? 'text-[#F5E7C6]' : 'text-[#8C877E]'
                    }`}
                  >
                    {plugged ? spec.hubActionLabel : spec.subtitle}
                  </span>

                  {/* Bottom port ring on tile */}
                  <span
                    className={`absolute -bottom-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full border-2 bg-[#141416] transition-colors ${
                      plugged ? 'border-[#FAF3E1]' : 'border-[#4D4D56]'
                    }`}
                    style={plugged ? { borderColor: spec.cableColor } : undefined}
                  />
                </button>

                {/* Vertical Cable + Movable Ivory/White Plug Head */}
                <div className="relative flex h-24 w-full flex-col items-center justify-end overflow-visible">
                  <svg
                    viewBox="0 0 80 96"
                    className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                    aria-hidden="true"
                  >
                    <path
                      d={
                        plugged
                          ? 'M 40 2 C 36 32, 44 64, 40 94'
                          : activeHover
                            ? 'M 40 2 C 35 28, 43 44, 40 56'
                            : 'M 40 2 C 42 26, 38 42, 40 54'
                      }
                      fill="none"
                      stroke={plugged ? spec.cableColor : '#4F4F58'}
                      strokeWidth={plugged ? '2.8' : '2'}
                      strokeLinecap="round"
                      style={
                        plugged
                          ? { filter: `drop-shadow(0 0 6px ${spec.glowColor})` }
                          : undefined
                      }
                    />
                    {plugged && (
                      <path
                        d="M 40 2 C 36 32, 44 64, 40 94"
                        fill="none"
                        stroke="#FAF3E1"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        className="arc-cable-flow opacity-85"
                      />
                    )}
                  </svg>

                  {/* Interactive Plug Cap */}
                  <button
                    type="button"
                    draggable={spec.configured}
                    onDragStart={(e) => handleDragStart(e, spec.id)}
                    onClick={() => handleSocketOrPlugClick(spec)}
                    aria-label={
                      spec.configured
                        ? `${plugged ? 'Unplug' : 'Plug'} ${spec.name} cable`
                        : `Configure ${spec.name} integration`
                    }
                    className={`relative z-10 flex w-8 flex-col items-center rounded-md border border-[#D4CEC2] bg-[#FAF3E1] py-1.5 text-[#222222] shadow-md transition-all duration-300 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D1F] ${
                      plugged ? 'translate-y-3.5' : '-translate-y-4'
                    }`}
                  >
                    <span
                      className="h-1 w-3.5 rounded-full"
                      style={{
                        backgroundColor: plugged ? spec.cableColor : '#9E998E',
                      }}
                    />
                    <span className="mt-1 text-[9px] font-bold uppercase tracking-tighter">
                      {plugged ? 'ON' : spec.configured ? 'IN' : 'SET'}
                    </span>
                    {/* Metal prongs below plug */}
                    <span className=" -mb-3 mt-1 h-2 w-4 rounded-b-sm bg-[#9E998E]" />
                  </button>
                </div>

                {/* Recessed Socket Cutout at Top of Dock */}
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDropOnSocket(e, spec)}
                  onClick={() => handleSocketOrPlugClick(spec)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSocketOrPlugClick(spec);
                    }
                  }}
                  className={`flex w-full cursor-pointer flex-col items-center rounded-t-xl border-x border-t pt-2.5 pb-2 text-center transition-colors ${
                    plugged
                      ? 'border-[#33333A] bg-[#1A1A1E]'
                      : 'border-[#25252A] bg-[#18181C] hover:border-[#35353D]'
                  }`}
                >
                  <div
                    className={`mb-1.5 h-2.5 w-8 rounded-b-md border-x border-b ${
                      plugged
                        ? 'border-[#FAF3E1]/35 bg-[#0D0D10]'
                        : 'border-[#2E2E35] bg-[#0B0B0D]'
                    }`}
                    style={
                      plugged
                        ? { borderColor: `${spec.cableColor}88` }
                        : undefined
                    }
                  />
                  <span
                    className={`text-[11px] font-medium ${
                      plugged ? 'text-[#FAF3E1]' : 'text-[#6B675E]'
                    }`}
                  >
                    {plugged ? spec.name : 'Empty'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Recessed Command Hub Floor */}
        <div className="rounded-b-2xl border border-t-0 border-[#28282F] bg-[#19191D] px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#26262C] pt-3">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FAF3E1] text-[#222222]">
                <PlugZap className="h-4 w-4 text-[#FF6D1F]" />
              </span>
              <div>
                <p className="text-sm font-semibold text-[#FAF3E1]">{hubName}</p>
                <p className="text-xs text-[#A39E93]">{hubSummary}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#A39E93]">
              <Info className="h-3.5 w-3.5 text-[#FF6D1F]" />
              Click any tile for live connection details
            </span>
          </div>

          {/* Unified Google Account OAuth Panel (Phase 3.1) */}
          <div
            data-testid="google-oauth-panel"
            className="mt-4 rounded-xl border border-[#2C2C34] bg-[#141416] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#FF6D1F]" />
                  <span className="text-sm font-semibold text-[#FAF3E1]">
                    Unified Google Account
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      gConn?.status === 'connected'
                        ? 'bg-[#3F9E6E]/20 text-[#3F9E6E]'
                        : gConn?.status === 'expired' || gConn?.status === 'error'
                          ? 'bg-[#D99B26]/20 text-[#D99B26]'
                          : 'bg-[#26262C] text-[#A39E93]'
                    }`}
                  >
                    {gConn?.status ? gConn.status.toUpperCase() : 'DISCONNECTED'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#A39E93] break-words">
                  {gConn?.accountEmail ? (
                    <>
                      Linked account:{' '}
                      <span className="font-mono text-[#FAF3E1]">{gConn.accountEmail}</span>
                      {' · '}Token status: {gConn.tokenStatus}
                    </>
                  ) : !googleConfigured || !googleVaultReady ? (
                    googleStatus?.configError ||
                    'Google OAuth & AES-256-GCM vault env vars not configured yet on this server.'
                  ) : (
                    'Link your Google identity first; Gmail & Calendar scopes are granted incrementally later.'
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(!googleConnected || gConn?.status === 'revoked' || gConn?.status === 'disconnected') && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!googleConfigured || !googleVaultReady}
                    onClick={() => startGoogleOAuth('identity', 'connect')}
                  >
                    <KeyRound className="h-3.5 w-3.5" /> Connect Google
                  </Button>
                )}

                {googleConnected && (
                  <>
                    {!gConn?.gmailPermissionGranted && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!googleConfigured || !googleVaultReady}
                        onClick={() => startGoogleOAuth('gmail', 'incremental')}
                      >
                        Add Gmail Read
                      </Button>
                    )}
                    {calReadPerm && !calListPerm && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={!googleConfigured || !googleVaultReady}
                        onClick={() =>
                          startGoogleOAuth(calWritePerm ? 'calendar' : 'calendar_read', 'incremental')
                        }
                      >
                        Grant Calendar List Sync
                      </Button>
                    )}
                    {(!calWritePerm || (calListPerm && !calFullPerm)) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!googleConfigured || !googleVaultReady}
                        onClick={() => startGoogleOAuth('calendar', 'incremental')}
                      >
                        {calWritePerm
                          ? 'Upgrade Full Calendar Access'
                          : calReadPerm
                            ? 'Enable Full Calendar Access'
                            : 'Enable Google Calendar'}
                      </Button>
                    )}
                    {calSyncPerm && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={syncingCalendar}
                        onClick={() => void handleSyncCalendarNow()}
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Sync Calendar
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!googleConfigured || !googleVaultReady}
                      onClick={() => startGoogleOAuth('identity', 'reconnect')}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Reconnect
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      loading={disconnecting}
                      onClick={() => void handleDisconnectGoogle()}
                    >
                      <Unplug className="h-3.5 w-3.5" /> Disconnect
                    </Button>
                  </>
                )}

                {(gConn?.status === 'expired' || gConn?.status === 'error') && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!googleConfigured || !googleVaultReady}
                      onClick={() => startGoogleOAuth('identity', 'reconnect')}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Reconnect Google
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      loading={disconnecting}
                      onClick={() => void handleDisconnectGoogle()}
                    >
                      Disconnect
                    </Button>
                  </>
                )}
              </div>
            </div>

            {gConn && gConn.grantedScopes.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#242429]">
                <span className="text-[11px] text-[#8C877E] mr-1">Granted scopes:</span>
                {gConn.grantedScopes.map((scope) => (
                  <span
                    key={scope}
                    className="rounded border border-[#2C2C34] bg-[#1C1C20] px-2 py-0.5 font-mono text-[10px] text-[#F5E7C6]"
                  >
                    {scope.replace('https://www.googleapis.com/auth/', '')}
                  </span>
                ))}
              </div>
            )}

            {googleConnected && (
              <p className="text-[11px] text-[#8C877E]">
                {calSyncPerm
                  ? `Google Calendar sync is active (${gConn?.syncedCalendarsCount ?? 0} calendar(s)${
                      gConn?.lastCalendarSyncedAt
                        ? `, last synced ${new Date(gConn.lastCalendarSyncedAt).toLocaleString()}`
                        : ''
                    }). Gmail email triage activates in Phase 3.4.`
                  : calReadPerm && !calListPerm
                    ? 'Calendar event scope is linked, but `calendar.calendarlist.readonly` is required for calendarList.list sync. Click "Grant Calendar List Sync" above without disconnecting.'
                    : 'Google OAuth vault active. Enable Google Calendar above for two-way sync; Gmail email triage arrives in Phase 3.4.'}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Honest Setup & Diagnostic Drawer */}
      <Modal
        open={Boolean(inspectApp)}
        onClose={() => setInspectApp(null)}
        title={inspectApp ? `${inspectApp.name} Connection Status` : ''}
      >
        {inspectApp && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-border bg-elevated p-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#18181B]">
                <BrandTileIcon id={inspectApp.id} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-semibold">{inspectApp.name}</p>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      inspectApp.configured
                        ? 'bg-[#3F9E6E]/15 text-[#3F9E6E]'
                        : 'bg-[#D99B26]/15 text-[#D99B26]'
                    }`}
                  >
                    {inspectApp.configured ? (
                      <>
                        <Check className="h-3 w-3" /> Configured
                      </>
                    ) : (
                      <>
                        <Unplug className="h-3 w-3" /> Not connected
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-muted">{inspectApp.detailText}</p>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-muted">
              {inspectApp.honestNote}
            </p>

            {inspectApp.configured ? (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleSocketOrPlugClick(inspectApp);
                    setInspectApp(null);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#FAF3E1] hover:opacity-90"
                >
                  <PlugZap className="h-4 w-4" />
                  {isPlugged(inspectApp) ? 'Disconnect Preview Cable' : 'Reconnect Cable'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-xs text-muted">
                  <span>
                    {googleConfigured && googleVaultReady
                      ? 'Google OAuth & encrypted server vault are ready.'
                      : 'Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET & ARC_INTEGRATION_ENCRYPTION_KEY on the server.'}
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-accent" />
                </div>
                {(inspectApp.id === 'gmail' || inspectApp.id === 'calendar') &&
                  googleConfigured &&
                  googleVaultReady && (
                    <div className="flex flex-wrap justify-end gap-2">
                      {!googleConnected ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => startGoogleOAuth('identity', 'connect')}
                        >
                          Connect Google Identity
                        </Button>
                      ) : inspectApp.id === 'gmail' && !gConn?.gmailPermissionGranted ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => startGoogleOAuth('gmail', 'incremental')}
                        >
                          Add Gmail Read Permission
                        </Button>
                      ) : inspectApp.id === 'calendar' && (!calListPerm || !calFullPerm) ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            startGoogleOAuth(
                              calReadPerm && !calWritePerm && !calListPerm
                                ? 'calendar_read'
                                : 'calendar',
                              'incremental'
                            )
                          }
                        >
                          {!calListPerm
                            ? calReadPerm
                              ? 'Grant Calendar List Sync'
                              : 'Enable Google Calendar'
                            : 'Upgrade Full Calendar Access'}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => startGoogleOAuth('identity', 'reconnect')}
                        >
                          Reconnect Google
                        </Button>
                      )}
                    </div>
                  )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
