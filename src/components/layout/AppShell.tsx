'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  Bot,
  Brain,
  Briefcase,
  CalendarDays,
  CheckSquare,
  CloudOff,
  Command,
  Compass,
  Cpu,
  Download,
  FileText,
  Film,
  History,
  Home,
  Library,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Plus,
  Quote as QuoteIcon,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Sun,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import { ArcLogo } from '@/components/brand/ArcLogo';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { usePwa } from '@/components/pwa/PwaProvider';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge, Input, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefixes?: string[];
}

const MOBILE_PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/study', label: 'Study', icon: BookOpen },
  {
    href: '/business',
    label: 'Business',
    shortLabel: 'Biz',
    icon: Briefcase,
    matchPrefixes: ['/business', '/plan', '/network', '/content'],
  },
  {
    href: '/progress',
    label: 'Progress',
    shortLabel: 'Stats',
    icon: TrendingUp,
    matchPrefixes: ['/progress', '/personal', '/quotes'],
  },
  { href: '/arc', label: 'ARC Intelligence', shortLabel: 'ARC', icon: Command },
];

const TABLET_RAIL_EXTRA: NavItem[] = [
  { href: '/briefings', label: 'Briefings', shortLabel: 'Briefs', icon: FileText },
  { href: '/calendar', label: 'Calendar', shortLabel: 'Cal', icon: CalendarDays },
  { href: '/finance', label: 'Finance', shortLabel: 'Capital', icon: Wallet },
  { href: '/vault', label: 'Vault', shortLabel: 'Vault', icon: Library },
];

const MORE_MODULES: NavItem[] = [
  { href: '/agent', label: 'Live Agent OS', icon: Bot },
  { href: '/tasks', label: 'OS Task History', icon: History },
  { href: '/approvals', label: 'Approval Center', icon: ShieldCheck },
  { href: '/memory', label: 'Memory Manager', icon: Brain },
  { href: '/messaging', label: 'WhatsApp & IG Hub', icon: MessageSquare },
  { href: '/settings/models', label: 'Model Providers', icon: Cpu },
  { href: '/settings/agent', label: 'Wake, Orb & Guard', icon: Sliders },
  { href: '/briefings', label: 'Executive Briefings', icon: FileText },
  { href: '/calendar', label: 'Calendar Workspace', icon: CalendarDays },
  { href: '/finance', label: 'Capital Room (Finance)', icon: Wallet },
  { href: '/plan', label: 'Tasks & Planner', icon: CheckSquare },
  { href: '/network', label: 'Network CRM', icon: Users },
  { href: '/content', label: 'Startup Diaries', icon: Film },
  { href: '/vault', label: 'Knowledge Vault', icon: Library },
  { href: '/personal', label: 'Personal Dev', icon: Compass },
  { href: '/quotes', label: 'Quote Library', icon: QuoteIcon },
  { href: '/search', label: 'Search Page', icon: Search },
  { href: '/settings', label: 'Settings & Backup', icon: Settings },
];

const DESKTOP_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Command',
    items: [
      { href: '/', label: 'Mission Control', icon: Home },
      { href: '/agent', label: 'Live Agent OS', icon: Bot },
      { href: '/briefings', label: 'Daily Briefings', icon: FileText },
      { href: '/arc', label: 'ARC Intelligence', icon: Command },
    ],
  },
  {
    title: 'ARC OS',
    items: [
      { href: '/tasks', label: 'Task History', icon: History },
      { href: '/approvals', label: 'Approval Center', icon: ShieldCheck },
      { href: '/memory', label: 'Memory Manager', icon: Brain },
      { href: '/messaging', label: 'Communication Hub', icon: MessageSquare },
      { href: '/settings/models', label: 'Model Providers', icon: Cpu },
      { href: '/settings/agent', label: 'Wake, Orb & Guard', icon: Sliders },
    ],
  },
  {
    title: 'Workspaces',
    items: [
      { href: '/calendar', label: 'Calendar', icon: CalendarDays },
      { href: '/study', label: 'Study · Focus Lab', icon: BookOpen },
      { href: '/business', label: 'Business · Desk', icon: Briefcase },
      { href: '/progress', label: 'Progress · Ledger', icon: TrendingUp },
      { href: '/finance', label: 'Finance · Capital', icon: Wallet },
    ],
  },
  {
    title: 'Operations',
    items: [
      { href: '/plan', label: 'Tasks & Planner', icon: CheckSquare },
      { href: '/network', label: 'Network CRM', icon: Users },
      { href: '/content', label: 'Startup Diaries', icon: Film },
      { href: '/vault', label: 'Knowledge Vault', icon: Library },
    ],
  },
  {
    title: 'System',
    items: [
      { href: '/personal', label: 'Personal Dev', icon: Compass },
      { href: '/quotes', label: 'Quote Library', icon: QuoteIcon },
      { href: '/settings', label: 'Settings & Backup', icon: Settings },
    ],
  },
];

interface ReminderItem {
  id: string;
  title: string;
  body: string;
  link_url: string;
  is_read: boolean;
}

interface SearchResultItem {
  id: string;
  module: string;
  title: string;
  subtitle: string;
  href: string;
}

function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (item.href === '/') return pathname === '/';
  if (item.matchPrefixes?.some((p) => pathname.startsWith(p))) return true;
  return pathname.startsWith(item.href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const { showToast } = useToast();
  const { isOnline, canInstall, queuedCount, triggerInstall, syncOfflineQueue } = usePwa();

  const [quickOpen, setQuickOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadNotifications = async () => {
    try {
      const res = await fetch('/api/notifications');
      if (!res.ok) return;
      const json = (await res.json()) as {
        reminders?: ReminderItem[];
        unreadCount?: number;
      };
      setReminders(json.reminders || []);
      setUnreadCount(json.unreadCount || 0);
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void loadNotifications(), 0);
    const onUpdated = () => void loadNotifications();
    window.addEventListener('arc:data-updated', onUpdated);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('arc:data-updated', onUpdated);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setQuickOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setMoreOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      queueMicrotask(() => setSearchResults([]));
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const json = (await res.json()) as { results: SearchResultItem[] };
          setSearchResults(json.results || []);
        }
      } finally {
        setSearchLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery, searchOpen]);

  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    showToast({ title: 'Session locked', tone: 'neutral' });
    router.push('/login');
    router.refresh();
  };

  const toggleTheme = () => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    showToast({
      title: next === 'dark' ? 'Charcoal Mode' : 'Warm Ivory Mode',
      tone: 'neutral',
      durationMs: 2000,
    });
  };

  const activeMobileIndex = MOBILE_PRIMARY_NAV.findIndex((item) =>
    isNavItemActive(pathname, item)
  );

  // Group search results cleanly by module
  const groupedResults = searchResults.reduce<Record<string, SearchResultItem[]>>((acc, item) => {
    if (!acc[item.module]) acc[item.module] = [];
    acc[item.module].push(item);
    return acc;
  }, {});

  const isFullViewportChat = pathname === '/arc' || pathname.startsWith('/arc/');

  return (
    <div
      className={cn(
        'flex bg-[var(--arc-bg)] text-[var(--arc-text)] relative',
        isFullViewportChat ? 'h-dvh overflow-hidden' : 'min-h-dvh'
      )}
    >
      {/* Desktop Full Editorial Sidebar (>=1280px) */}
      <aside className="hidden xl:flex xl:w-64 xl:flex-col xl:fixed xl:inset-y-0 border-r arc-nav-bar z-30">
        <div className="flex items-center justify-between px-5 pt-5 pb-4">
          <Link href="/" className="group block">
            <ArcLogo variant="lockup" subtitle="Command System" />
          </Link>
        </div>

        <div className="px-4 pb-3 space-y-2">
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-md bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] text-[var(--arc-accent-ink)] text-sm font-semibold transition-colors active:scale-[0.985] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Quick Capture
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="w-full min-h-[38px] flex items-center justify-between rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 text-xs text-[var(--arc-text-muted)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)] cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              Command Search
            </span>
            <kbd className="arc-mono text-[10px] border border-[var(--arc-border)] px-1.5 py-0.5 rounded">
              Ctrl K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5" aria-label="Main navigation">
          {DESKTOP_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-[var(--arc-text-muted)]">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isNavItemActive(pathname, item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        'relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-100',
                        active
                          ? 'bg-[var(--arc-surface-elevated)] text-[var(--arc-text)] border border-[var(--arc-border-strong)]'
                          : 'text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)]/60 hover:text-[var(--arc-text)] border border-transparent'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="ml-auto h-1.5 w-1.5 rounded-full bg-[var(--arc-accent)]"
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-[var(--arc-border)] p-3 space-y-2">
          {canInstall && (
            <button
              type="button"
              onClick={triggerInstall}
              className="w-full min-h-[38px] flex items-center justify-center gap-2 rounded-md border border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)] text-xs font-medium text-[var(--arc-accent-text)] cursor-pointer hover:opacity-90 transition-opacity"
            >
              <Download className="h-3.5 w-3.5" />
              Install ARC App
            </button>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex-1 min-h-[38px] flex items-center justify-center gap-1.5 rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-xs font-medium text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] cursor-pointer transition-colors"
              aria-label="Toggle theme"
            >
              {resolvedTheme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-[var(--arc-warning)]" /> Ivory
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" /> Charcoal
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex-1 min-h-[38px] flex items-center justify-center gap-1.5 rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-xs font-medium text-[var(--arc-danger)] hover:bg-[var(--arc-danger-soft)] cursor-pointer transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" /> Lock
            </button>
          </div>
        </div>
      </aside>

      {/* Tablet Compact Left Rail (640px – 1279px) */}
      <aside className="hidden sm:flex xl:hidden sm:w-20 sm:flex-col sm:fixed sm:inset-y-0 border-r arc-nav-bar z-30 items-center py-4 justify-between">
        <div className="flex flex-col items-center gap-3 w-full px-2">
          <Link href="/" aria-label="ARC Home" className="mb-1">
            <ArcLogo variant="mark" markClassName="h-9 w-9" />
          </Link>
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            aria-label="Quick Capture"
            className="flex h-10 w-10 items-center justify-center rounded-md bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] hover:bg-[var(--arc-accent-hover)] cursor-pointer"
          >
            <Plus className="h-5 w-5" />
          </button>

          <nav className="flex flex-col items-center gap-1.5 w-full mt-2" aria-label="Tablet navigation">
            {[...MOBILE_PRIMARY_NAV, ...TABLET_RAIL_EXTRA].map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex w-full flex-col items-center justify-center gap-0.5 rounded-md py-2 text-[10px] font-medium transition-colors border',
                    active
                      ? 'border-[var(--arc-border-strong)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text)]'
                      : 'border-transparent text-[var(--arc-text-muted)] hover:text-[var(--arc-text)]'
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4',
                      active ? 'text-[var(--arc-accent-text)]' : ''
                    )}
                  />
                  <span>{item.shortLabel || item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-1.5 w-full px-2">
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label="More modules"
            className="flex h-10 w-full flex-col items-center justify-center gap-0.5 rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[10px] text-[var(--arc-text-secondary)] cursor-pointer"
          >
            <MoreHorizontal className="h-4 w-4" />
            <span>More</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] cursor-pointer"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-4 w-4 text-[var(--arc-warning)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--arc-accent-text)]" />
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 sm:pl-20 xl:pl-64',
          isFullViewportChat && 'h-dvh min-h-0 overflow-hidden'
        )}
      >
        {/* Top Utility Header */}
        <header
          className={cn(
            'sticky top-0 z-30 pt-safe border-b arc-nav-bar shrink-0',
            isFullViewportChat && 'relative'
          )}
        >
          <div
            className={cn(
              'mx-auto flex items-center justify-between gap-2 px-4 sm:px-6',
              isFullViewportChat ? 'h-12 max-w-none' : 'h-14 max-w-6xl'
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Link href="/" className="flex sm:hidden items-center shrink-0">
                <ArcLogo variant="lockup" markClassName="h-8 w-8" />
              </Link>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 rounded border border-[var(--arc-warning)]/40 bg-[var(--arc-warning-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--arc-warning)]">
                  <CloudOff className="h-3 w-3" />
                  Offline {queuedCount > 0 ? `(${queuedCount} queued)` : ''}
                </span>
              )}
              {isOnline && queuedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void syncOfflineQueue()}
                  className="rounded border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--arc-accent-text)] cursor-pointer"
                >
                  Sync {queuedCount} queued
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Open Universal Search"
                className="flex h-10 w-10 items-center justify-center rounded-md text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] cursor-pointer transition-colors"
              >
                <Search className="h-5 w-5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Notifications"
                  className="relative flex h-10 w-10 items-center justify-center rounded-md text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] cursor-pointer transition-colors"
                >
                  <Bell className="h-5 w-5" />
                  {unreadCount > 0 && (
                    <span className="arc-mono absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded bg-[var(--arc-accent)] px-1 text-[10px] font-bold text-[var(--arc-accent-ink)]">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="arc-notif-enter absolute right-0 mt-2 w-72 sm:w-80 rounded border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-4 shadow-2xl z-50">
                    <div className="mb-2 flex items-center justify-between border-b border-[var(--arc-border)] pb-2">
                      <span className="text-xs font-semibold">Reminders &amp; Alerts</span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-xs text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                    {reminders.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--arc-text-muted)]">
                        All clear. No overdue tasks, revisions, or follow-ups.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto">
                        {reminders.map((r) => (
                          <Link
                            key={r.id}
                            href={r.link_url}
                            onClick={() => setNotifOpen(false)}
                            className="block rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 hover:border-[var(--arc-accent)]/50 transition-colors"
                          >
                            <div className="text-xs font-semibold">{r.title}</div>
                            {r.body && (
                              <div className="mt-0.5 text-[11px] text-[var(--arc-text-secondary)] line-clamp-2">
                                {r.body}
                              </div>
                            )}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="flex sm:hidden h-10 w-10 items-center justify-center rounded-md text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)] cursor-pointer transition-colors"
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="h-5 w-5 text-[var(--arc-warning)]" />
                ) : (
                  <Moon className="h-5 w-5 text-[var(--arc-accent-text)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setMoreOpen(true)}
                aria-label="More modules"
                className="flex sm:hidden h-10 w-10 items-center justify-center rounded-md bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] text-[var(--arc-text)] cursor-pointer active:scale-95 transition-transform"
              >
                <MoreHorizontal className="h-5 w-5" />
              </button>
            </div>
          </div>
        </header>

        {/* Page Container */}
        <main
          className={cn(
            'flex-1 w-full',
            isFullViewportChat
              ? 'min-h-0 overflow-hidden px-2 sm:px-4 pt-2 pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:pb-3'
              : 'mx-auto max-w-6xl px-4 sm:px-6 pt-5 pb-28 sm:pb-12'
          )}
        >
          <PageTransition
            routeKey={pathname}
            className={isFullViewportChat ? 'h-full min-h-0 flex flex-col overflow-hidden' : undefined}
          >
            {children}
          </PageTransition>
        </main>
      </div>

      {/* Mobile Floating Quick Capture Button (<640px) — hidden on /arc so composer stays clear */}
      <button
        type="button"
        onClick={() => setQuickOpen(true)}
        aria-label="Quick Capture"
        className={cn(
          'sm:hidden fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] text-[var(--arc-accent-ink)] border border-[#222222]/25 shadow-lg active:scale-95 transition-transform cursor-pointer',
          isFullViewportChat && 'hidden'
        )}
      >
        <Plus className="h-5 w-5 stroke-[2.4]" />
      </button>

      {/* Mobile Icons-Only Floating Capsule Bottom Dock (<640px) */}
      <nav
        aria-label="Mobile primary navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 px-4 pb-[max(0.65rem,env(safe-area-inset-bottom))] pointer-events-none"
      >
        <div className="arc-dock pointer-events-auto relative mx-auto max-w-sm rounded-full p-1.5">
          <div className="relative grid grid-cols-5 h-12 items-center">
            {activeMobileIndex >= 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/5 transition-transform duration-150 ease-out"
                style={{ transform: `translateX(${activeMobileIndex * 100}%)` }}
              >
                <div className="arc-dock-lens h-full w-full rounded-full" />
              </div>
            )}

            {MOBILE_PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  className={cn(
                    'relative z-10 flex h-full items-center justify-center transition-colors duration-100',
                    active
                      ? 'text-[var(--arc-accent)]'
                      : 'text-[#ADA38D] hover:text-[#FAF3E1]'
                  )}
                >
                  <Icon className={cn('h-5 w-5', active && 'stroke-[2.3]')} />
                  <span className="sr-only">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Full-Screen Universal Search Overlay (Cmd/Ctrl + K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-12 sm:pt-20"
          role="dialog"
          aria-modal="true"
          aria-label="Universal Search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="arc-modal-enter w-full max-w-2xl rounded border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[var(--arc-border)] px-4 py-3">
              <Search className="h-4 w-4 text-[var(--arc-accent-text)] shrink-0" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks, projects, study chapters, vault notes, CRM contacts..."
                className="border-0 bg-transparent px-1 focus:ring-0"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60dvh] overflow-y-auto p-4 space-y-4">
              {!searchQuery.trim() ? (
                <div className="py-6 text-center space-y-2">
                  <p className="font-editorial text-base text-[var(--arc-text)]">
                    Search across your entire command system
                  </p>
                  <p className="text-xs text-[var(--arc-text-muted)]">
                    Type keywords or jump directly to{' '}
                    <Link
                      href="/search"
                      onClick={() => setSearchOpen(false)}
                      className="text-[var(--arc-accent-text)] underline"
                    >
                      dedicated search page
                    </Link>
                    .
                  </p>
                </div>
              ) : searchLoading ? (
                <p className="py-4 text-center text-xs text-[var(--arc-text-muted)]">
                  Searching records...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--arc-text-muted)]">
                  No records matched &ldquo;{searchQuery}&rdquo;.
                </p>
              ) : (
                Object.entries(groupedResults).map(([modName, items]) => (
                  <div key={modName} className="space-y-1.5">
                    <div className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                      {modName} ({items.length})
                    </div>
                    {items.slice(0, 5).map((r) => (
                      <Link
                        key={`${r.module}-${r.id}`}
                        href={r.href}
                        onClick={() => setSearchOpen(false)}
                        className="flex items-center justify-between gap-3 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5 hover:border-[var(--arc-accent)] transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{r.title}</div>
                          <div className="text-[11px] text-[var(--arc-text-muted)] truncate">
                            {r.subtitle}
                          </div>
                        </div>
                        <Badge tone="neutral">{r.module}</Badge>
                      </Link>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Overflow Modules Sheet (Mobile + Tablet More) */}
      {moreOpen && (
        <div
          className="xl:hidden fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-label="More modules"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div className="arc-sheet-enter w-full sm:max-w-lg rounded-t sm:rounded border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-5 pb-safe max-h-[85dvh] overflow-y-auto shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[var(--arc-border)] pb-3">
              <div>
                <h2 className="font-editorial text-lg font-medium">ARC Modules</h2>
                <p className="text-xs text-[var(--arc-text-muted)]">
                  Your Personal Command System
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-md bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MORE_MODULES.map((item) => {
                const Icon = item.icon;
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      'flex items-center gap-3 rounded-md border p-3 min-h-[48px] text-sm font-medium transition-colors',
                      active
                        ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        active ? 'text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {canInstall && (
                <button
                  type="button"
                  onClick={() => {
                    void triggerInstall();
                    setMoreOpen(false);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-md bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] text-sm font-semibold cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  Install ARC PWA
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-md border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] text-[var(--arc-danger)] text-sm font-medium cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Lock Session
              </button>
            </div>
          </div>
        </div>
      )}

      <QuickCaptureModal open={quickOpen} onClose={() => setQuickOpen(false)} />
    </div>
  );
}
