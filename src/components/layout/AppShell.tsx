'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  Bot,
  CheckSquare,
  CloudOff,
  Compass,
  Download,
  Film,
  Home,
  Library,
  LogOut,
  Menu,
  Moon,
  Plus,
  Quote as QuoteIcon,
  Search,
  Settings,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { QuickCaptureModal } from '@/components/QuickCaptureModal';
import { LiquidBackground, PageTransition } from '@/components/motion/MotionPrimitives';
import { usePwa } from '@/components/pwa/PwaProvider';
import { useTheme } from '@/components/theme/ThemeProvider';
import { cn } from '@/components/ui/Primitives';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MOBILE_PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/study', label: 'Study', icon: BookOpen },
  { href: '/plan', label: 'Plan', icon: CheckSquare },
  { href: '/network', label: 'Network', icon: Users },
  { href: '/arc', label: 'ARC', icon: Bot },
];

const MORE_MODULES: NavItem[] = [
  { href: '/content', label: 'Startup Diaries', icon: Film },
  { href: '/vault', label: 'Knowledge Vault', icon: Library },
  { href: '/personal', label: 'Personal Dev', icon: Compass },
  { href: '/finance', label: 'Finance', icon: Wallet },
  { href: '/quotes', label: 'Quote Library', icon: QuoteIcon },
  { href: '/search', label: 'Universal Search', icon: Search },
  { href: '/settings', label: 'Settings & Backup', icon: Settings },
];

const DESKTOP_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Command',
    items: [
      { href: '/', label: 'Home', icon: Home },
      { href: '/arc', label: 'ARC AI', icon: Bot },
      { href: '/search', label: 'Search', icon: Search },
    ],
  },
  {
    title: 'Execution',
    items: [
      { href: '/study', label: 'Study Center', icon: BookOpen },
      { href: '/plan', label: 'Plan & Projects', icon: CheckSquare },
    ],
  },
  {
    title: 'Growth & Studio',
    items: [
      { href: '/network', label: 'Network CRM', icon: Users },
      { href: '/content', label: 'Startup Diaries', icon: Film },
      { href: '/vault', label: 'Vault / Notes', icon: Library },
      { href: '/personal', label: 'Personal Dev', icon: Compass },
    ],
  },
  {
    title: 'Resources',
    items: [
      { href: '/finance', label: 'Finance', icon: Wallet },
      { href: '/quotes', label: 'Quote Library', icon: QuoteIcon },
      { href: '/settings', label: 'Settings', icon: Settings },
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

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const { isOnline, canInstall, queuedCount, triggerInstall, syncOfflineQueue } = usePwa();

  const [quickOpen, setQuickOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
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
        router.push('/search');
      } else if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setQuickOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router]);

  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  const activeMobileIndex = MOBILE_PRIMARY_NAV.findIndex((item) =>
    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
  );

  return (
    <div className="min-h-dvh flex text-[var(--arc-text)] relative">
      <LiquidBackground />

      {/* Desktop Frosted Glass Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r arc-glass-bar z-30">
        <div className="flex items-center justify-between px-5 pt-5 pb-4">
          <Link href="/" className="flex items-center gap-3 group">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3C4D3E] to-[#527553] text-[#FFF3E7] font-bold shadow-md shadow-[#3C4D3E]/25 ring-1 ring-[#EECAC1]/40 transition-transform duration-200 group-hover:scale-105">
              A
            </div>
            <div>
              <div className="text-base font-bold tracking-tight">ARC</div>
              <div className="text-[11px] text-[var(--arc-text-muted)]">
                Personal Command System
              </div>
            </div>
          </Link>
        </div>

        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#3C4D3E] to-[#527553] text-[#FFF3E7] text-sm font-medium shadow-md shadow-[#3C4D3E]/25 hover:shadow-lg hover:-translate-y-[1px] active:scale-[0.98] transition-all cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Quick Capture
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5" aria-label="Main navigation">
          {DESKTOP_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-[var(--arc-text-muted)]">
                {group.title}
              </div>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.href === '/'
                      ? pathname === '/'
                      : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        'relative flex items-center gap-3 rounded-full px-3.5 py-2.5 text-sm font-medium transition-all duration-200',
                        active
                          ? 'bg-[#3C4D3E] text-[#FFF3E7] dark:bg-[#527553] shadow-sm shadow-[#3C4D3E]/25 ring-1 ring-[#EECAC1]/30'
                          : 'text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] hover:text-[var(--arc-text)] hover:translate-x-0.5'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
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
              className="w-full min-h-[40px] flex items-center justify-center gap-2 rounded-full border border-[#527553]/30 bg-[#527553]/12 text-xs font-medium text-[#3C4D3E] dark:text-[#FFF3E7] cursor-pointer hover:bg-[#527553]/20 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Install ARC App
            </button>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 rounded-full border border-[var(--arc-border)] text-xs font-medium hover:bg-[var(--arc-surface-muted)] cursor-pointer transition-colors"
              aria-label="Toggle theme"
            >
              {resolvedTheme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-[#EECAC1]" /> Light
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-[#3C4D3E]" /> Dark
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 rounded-full border border-[var(--arc-border)] text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Glass Utility Header */}
        <header className="sticky top-0 z-30 pt-safe border-b arc-glass-bar">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
            <div className="flex items-center gap-2.5 min-w-0">
              <Link href="/" className="flex lg:hidden items-center gap-2 shrink-0">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#3C4D3E] to-[#527553] text-[#FFF3E7] text-sm font-bold shadow-sm ring-1 ring-[#EECAC1]/40">
                  A
                </div>
                <span className="font-bold tracking-tight text-sm">ARC</span>
              </Link>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#EECAC1]/40 border border-[#EECAC1] px-2.5 py-0.5 text-[11px] font-medium text-[#3C4D3E] dark:text-[#FFF3E7]">
                  <CloudOff className="h-3 w-3" />
                  Offline {queuedCount > 0 ? `(${queuedCount} queued)` : ''}
                </span>
              )}
              {isOnline && queuedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void syncOfflineQueue()}
                  className="rounded-full bg-[#527553]/20 border border-[#527553]/30 px-2.5 py-0.5 text-[11px] font-medium text-[#3C4D3E] dark:text-[#FFF3E7] cursor-pointer"
                >
                  Sync {queuedCount} queued
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Link
                href="/search"
                aria-label="Universal Search"
                className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] transition-colors"
              >
                <Search className="h-5 w-5" />
              </Link>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Notifications"
                  className="relative flex h-11 w-11 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] cursor-pointer transition-colors"
                >
                  <Bell className="h-5 w-5" />
                  {unreadCount > 0 && (
                    <span className="absolute top-2 right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#527553] px-1 text-[10px] font-bold text-[#FFF3E7] shadow-xs">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="arc-notif-enter absolute right-0 mt-2 w-72 sm:w-80 rounded-3xl border border-[var(--arc-border)] bg-[#FFF8F1]/95 dark:bg-[#19221B]/95 backdrop-blur-2xl p-4 shadow-2xl z-50">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold">Reminders & Alerts</span>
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
                            className="block rounded-2xl bg-[var(--arc-surface-muted)] p-3 hover:ring-1 hover:ring-[#527553]/40 transition-all"
                          >
                            <div className="text-xs font-semibold">{r.title}</div>
                            {r.body && (
                              <div className="mt-0.5 text-[11px] text-[var(--arc-text-muted)] line-clamp-2">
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
                className="flex lg:hidden h-11 w-11 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-muted)] cursor-pointer transition-colors"
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="h-5 w-5 text-[#EECAC1]" />
                ) : (
                  <Moon className="h-5 w-5 text-[#3C4D3E]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setMoreOpen(true)}
                aria-label="More modules"
                className="flex lg:hidden h-10 px-3.5 items-center gap-1.5 rounded-full bg-[var(--arc-surface-muted)] border border-[var(--arc-border)] text-xs font-medium cursor-pointer active:scale-95 transition-transform"
              >
                <Menu className="h-4 w-4" />
                <span>More</span>
              </button>
            </div>
          </div>
        </header>

        {/* Fluid Page Transition Container */}
        <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 pt-5 pb-32 lg:pb-12">
          <PageTransition routeKey={pathname}>{children}</PageTransition>
        </main>
      </div>

      {/* Global Floating Quick Capture Glass Orb (Mobile + Tablet) */}
      <button
        type="button"
        onClick={() => setQuickOpen(true)}
        aria-label="Quick Capture"
        className="lg:hidden fixed right-4 bottom-[calc(5.65rem+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#3C4D3E] to-[#527553] text-[#FFF3E7] shadow-xl shadow-[#3C4D3E]/40 ring-1 ring-[#EECAC1]/45 active:scale-90 transition-transform cursor-pointer"
      >
        <Plus className="h-6 w-6" />
      </button>

      {/* Image 2 Floating Pill Dock with Refractive Sliding Liquid-Glass Lens */}
      <nav
        aria-label="Mobile primary navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] pointer-events-none"
      >
        <div className="arc-dock pointer-events-auto relative mx-auto max-w-md rounded-full p-1.5">
          <div className="relative grid grid-cols-5 h-14 items-center">
            {activeMobileIndex >= 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ transform: `translateX(${activeMobileIndex * 100}%)` }}
              >
                <div className="arc-dock-lens h-full w-full rounded-full" />
              </div>
            )}

            {MOBILE_PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === '/'
                  ? pathname === '/'
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'relative z-10 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-all duration-200',
                    active
                      ? 'text-[#FFF3E7] drop-shadow-[0_0_8px_rgba(255,243,231,0.65)] scale-[1.03]'
                      : 'text-[#D6C3BA]/60 hover:text-[#FFF3E7]/85'
                  )}
                >
                  <Icon className={cn('h-5 w-5', active && 'stroke-[2.25]')} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Mobile More Glass Sheet */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-[#121813]/60 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="More modules"
        >
          <div className="arc-sheet-enter w-full rounded-t-3xl border-t border-[var(--arc-border)] bg-[#FFF8F1]/95 dark:bg-[#19221B]/95 backdrop-blur-2xl p-5 pb-safe max-h-[85dvh] overflow-y-auto shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">ARC Modules</h2>
                <p className="text-xs text-[var(--arc-text-muted)]">
                  Your Personal Command System
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--arc-surface-muted)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {MORE_MODULES.map((item) => {
                const Icon = item.icon;
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      'flex items-center gap-3 rounded-2xl border p-3.5 min-h-[52px] text-sm font-medium transition-all active:scale-[0.98]',
                      active
                        ? 'border-[#527553] bg-[#527553]/15 text-[#3C4D3E] dark:text-[#FFF3E7]'
                        : 'border-[var(--arc-border)] bg-[var(--arc-surface-muted)]/60'
                    )}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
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
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#3C4D3E] to-[#527553] text-[#FFF3E7] text-sm font-medium cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  Install ARC PWA
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-sm font-medium cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <QuickCaptureModal open={quickOpen} onClose={() => setQuickOpen(false)} />
    </div>
  );
}
