'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { useGSAP } from '@gsap/react';
import {
  Bell,
  ChartNoAxesCombined,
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
  FolderKanban,
  Grid2x2,
  History,
  Home,
  Library,
  Lightbulb,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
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
import { performSignOutRequest } from '@/lib/auth/logout-client';
import { StudyMiniTimer } from '@/components/study/StudyMiniTimer';
import { ArcLogo } from '@/components/brand/ArcLogo';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { usePwa } from '@/components/pwa/PwaProvider';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge, Input, cn } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

gsap.registerPlugin(useGSAP, Flip);

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefixes?: string[];
}

/**
 * High-frequency destinations stay in the primary floating glass menu.
 */
const PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Today', icon: Home },
  { href: '/study', label: 'Study', icon: BookOpen },
  { href: '/calendar', label: 'Calendar', icon: CalendarDays },
  { href: '/plan', label: 'Tasks', icon: CheckSquare },
  { href: '/insights', label: 'Insights', icon: ChartNoAxesCombined },
  { href: '/arc', label: 'ARC AI', shortLabel: 'ARC', icon: Command },
];

/**
 * All remaining modules live neatly grouped inside the frosted-glass App Switcher ("More").
 */
const MORE_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Command & OS',
    items: [
      { href: '/chief-of-staff', label: 'Chief of Staff', shortcut: 'Ctrl+Alt+J', icon: Brain },
      { href: '/agent', label: 'Live Agent OS', icon: Bot },
      { href: '/briefings', label: 'Daily Briefings', icon: FileText },
      { href: '/tasks', label: 'Task History', icon: History },
      { href: '/approvals', label: 'Approval Center', icon: ShieldCheck },
      { href: '/memory', label: 'Memory Manager', icon: Brain },
      { href: '/messaging', label: 'Communication Hub', icon: MessageSquare },
    ],
  },
  {
    title: 'Workspaces',
    items: [
      { href: '/projects', label: 'Projects', shortcut: 'Ctrl+Alt+P', icon: FolderKanban },
      { href: '/business', label: 'Business · Desk', icon: Briefcase },
      { href: '/ideas', label: 'Idea Incubator', shortcut: 'Ctrl+Alt+I', icon: Lightbulb },
      { href: '/progress', label: 'Progress · Ledger', icon: TrendingUp },
      { href: '/finance', label: 'Finance · Capital', icon: Wallet },
      { href: '/network', label: 'Network CRM', icon: Users },
      { href: '/content', label: 'Startup Diaries', shortcut: 'Ctrl+Alt+Y', icon: Film },
      { href: '/vault', label: 'Knowledge Vault', icon: Library },
    ],
  },
  {
    title: 'System & Personal',
    items: [
      { href: '/personal', label: 'Personal Dev', icon: Compass },
      { href: '/quotes', label: 'Quote Library', icon: QuoteIcon },
      { href: '/search', label: 'Search Page', icon: Search },
      { href: '/settings/models', label: 'Model Providers', icon: Cpu },
      { href: '/settings/agent', label: 'Wake, Orb & Guard', icon: Sliders },
      { href: '/settings', label: 'Settings & Backup', icon: Settings },
    ],
  },
];

const MORE_ITEMS_FLAT = MORE_GROUPS.flatMap((g) => g.items);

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
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const signOutInFlightRef = useRef(false);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const navPillRef = useRef<HTMLDivElement | null>(null);
  const hoverLensRef = useRef<HTMLSpanElement | null>(null);
  const moreWrapRef = useRef<HTMLDivElement | null>(null);
  const mobileMoreSheetRef = useRef<HTMLDivElement | null>(null);
  const notifWrapRef = useRef<HTMLDivElement | null>(null);
  const pillFlipRef = useRef<Flip.FlipState | null>(null);
  const prevPathRef = useRef<string>(pathname);

  const isFullViewportChat = pathname === '/arc' || pathname.startsWith('/arc/');
  const useWorkspaceRail = !isFullViewportChat && pathname !== '/study' && pathname !== '/insights' && !pathname.startsWith('/projects/');
  const workspaceGroup = MORE_GROUPS.find((group) => group.items.some((item) => isNavItemActive(pathname, item)));
  const railItems = workspaceGroup?.items ?? PRIMARY_NAV;
  const isMoreRouteActive =
    !PRIMARY_NAV.some((item) => isNavItemActive(pathname, item)) &&
    MORE_ITEMS_FLAT.some((item) => pathname.startsWith(item.href));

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

  // Guarantee overlays close cleanly after route transitions complete
  useEffect(() => {
    queueMicrotask(() => {
      setMoreOpen(false);
      setNotifOpen(false);
    });
  }, [pathname]);

  // Outside click closing for desktop More & Notifications frosted glass popovers
  useEffect(() => {
    if (!moreOpen && !notifOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreOpen) {
        const el = target instanceof Element ? target : null;
        const insideDesktopMore = moreWrapRef.current?.contains(target) ?? false;
        const insideMobileMore =
          (mobileMoreSheetRef.current?.contains(target) ?? false) ||
          Boolean(el?.closest('[data-arc-more-sheet], [data-arc-mobile-more-trigger]'));
        if (!insideDesktopMore && !insideMobileMore) {
          setMoreOpen(false);
        }
      }
      if (notifOpen && notifWrapRef.current && !notifWrapRef.current.contains(target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [moreOpen, notifOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        Boolean(target) &&
        (target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          target?.tagName === 'SELECT' ||
          target?.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'y'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        setSearchOpen(false);
        setMoreOpen(false);
        setNotifOpen(false);
        if (pathname !== '/content') {
          router.push('/content');
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'i'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        router.push('/ideas');
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'f'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        setSearchOpen(false);
        setMoreOpen(false);
        setNotifOpen(false);
        if (pathname === '/') {
          window.dispatchEvent(new CustomEvent('arc:start-focus'));
        } else {
          router.push('/?focus=1');
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'p'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        setSearchOpen(false);
        setMoreOpen(false);
        setNotifOpen(false);
        if (pathname !== '/projects') {
          router.push('/projects');
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'j'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        router.push('/chief-of-staff');
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'b'
      ) {
        if (isEditingText || e.repeat) return;
        e.preventDefault();
        router.push('/briefings');
      } else if (e.altKey && e.key.toLowerCase() === 'n') {
        if (isEditingText || e.repeat) return;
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
  }, [pathname, router]);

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

  // GSAP entrance for floating liquid-glass top bar on initial mount
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-arc-topnav]', {
          y: -12,
          opacity: 0,
          duration: 0.18,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      });
      return () => mm.revert();
    },
    { scope: shellRef }
  );

  // GSAP Flip springy sliding active glass pill + icon pop when switching primary routes
  useGSAP(
    () => {
      if (prevPathRef.current !== pathname && pillFlipRef.current) {
        const mm = gsap.matchMedia();
        mm.add('(prefers-reduced-motion: no-preference)', () => {
          Flip.from(pillFlipRef.current!, {
            duration: 0.22,
            ease: 'power3.out',
            absolute: false,
            scale: true,
          });
          gsap.fromTo(
            '[data-arc-nav-icon-active]',
            { scale: 0.78, rotate: -6 },
            { scale: 1, rotate: 0, duration: 0.19, ease: 'power3.out', clearProps: 'transform' }
          );
        });
      }
      pillFlipRef.current = null;
      prevPathRef.current = pathname;
    },
    { scope: navPillRef, dependencies: [pathname] }
  );

  // Magnetic sliding hover lens inside the floating glass capsule
  const moveHoverLens = (target: HTMLElement | null) => {
    const nav = navPillRef.current;
    const lens = hoverLensRef.current;
    if (!nav || !lens) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!target) {
      gsap.to(lens, { opacity: 0, scale: 0.96, duration: 0.10, ease: 'power2.out', overwrite: 'auto' });
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const x = targetRect.left - navRect.left;
    const y = targetRect.top - navRect.top;
    const currentOpacity = Number(gsap.getProperty(lens, 'opacity'));
    if (currentOpacity < 0.05) {
      gsap.set(lens, {
        x,
        y,
        width: targetRect.width,
        height: targetRect.height,
        scale: 0.94,
      });
      gsap.to(lens, {
        opacity: 1,
        scale: 1,
        duration: 0.14,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    } else {
      gsap.set(lens, { width: targetRect.width, height: targetRect.height });
      gsap.to(lens, {
        x,
        y,
        opacity: 1,
        scale: 1,
        duration: 0.16,
        ease: 'power3.out',
        overwrite: 'auto',
      });
    }
  };

  // GSAP pop-in animation for More App Switcher popover
  useGSAP(
    () => {
      if (!moreOpen) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-arc-more-panel]', {
          y: -8,
          scale: 0.96,
          opacity: 0,
          duration: 0.15,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
        gsap.from('[data-arc-more-item]', {
          y: 6,
          opacity: 0,
          duration: 0.12,
          stagger: 0.005,
          delay: 0,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      });
      return () => mm.revert();
    },
    { scope: shellRef, dependencies: [moreOpen] }
  );

  const captureNavPillFlip = () => {
    if (
      typeof window !== 'undefined' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      navPillRef.current?.querySelector('[data-flip-id="arc-nav-active-pill"]')
    ) {
      pillFlipRef.current = Flip.getState('[data-flip-id="arc-nav-active-pill"]');
    }
  };

  const handleSignOut = async () => {
    if (signOutInFlightRef.current) return;
    signOutInFlightRef.current = true;
    setSigningOut(true);
    setSignOutError(null);

    try {
      const result = await performSignOutRequest();
      if (!result.ok) {
        const msg =
          result.error || 'Could not terminate your session right now. Please retry.';
        setSignOutError(msg);
        showToast({
          title: 'Could not lock session',
          description: msg,
          tone: 'red',
          durationMs: 6000,
        });
        return;
      }

      setMoreOpen(false);
      showToast({ title: 'Session locked', tone: 'neutral' });
      router.push('/login');
      router.refresh();
    } finally {
      signOutInFlightRef.current = false;
      setSigningOut(false);
    }
  };

  const navigateFromMenu = (href: string) => {
    if (pathname !== href) {
      router.push(href);
    }
    // Defer sheet unmount slightly so mobile browsers finish dispatching navigation
    window.setTimeout(() => setMoreOpen(false), 120);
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

  const activeMobileIndex = PRIMARY_NAV.findIndex((item) => isNavItemActive(pathname, item));

  const quickCommands = [
    {
      id: 'cmd-focus',
      label: 'Start Focus Mode',
      hint: 'Ctrl+Alt+F',
      icon: BookOpen,
      run: () => {
        setSearchOpen(false);
        if (pathname === '/') {
          window.dispatchEvent(new CustomEvent('arc:start-focus'));
        } else {
          router.push('/?focus=1');
        }
      },
    },
    {
      id: 'cmd-capture',
      label: 'Quick Capture',
      hint: 'Alt + N',
      icon: Plus,
      run: () => {
        setSearchOpen(false);
        setQuickOpen(true);
      },
    },
    {
      id: 'cmd-briefings',
      label: 'Open Daily Briefings',
      hint: 'Voice + Gmail',
      icon: FileText,
      run: () => {
        setSearchOpen(false);
        router.push('/briefings');
      },
    },
    {
      id: 'cmd-today',
      label: 'Go to Today',
      hint: 'Command center',
      icon: Home,
      run: () => {
        setSearchOpen(false);
        router.push('/');
      },
    },
    {
      id: 'cmd-study',
      label: 'Go to Study',
      hint: 'JEE & Timer',
      icon: BookOpen,
      run: () => {
        setSearchOpen(false);
        router.push('/study');
      },
    },
    {
      id: 'cmd-calendar',
      label: 'Go to Calendar',
      hint: 'Schedule',
      icon: CalendarDays,
      run: () => {
        setSearchOpen(false);
        router.push('/calendar');
      },
    },
    {
      id: 'cmd-tasks',
      label: 'Go to Tasks',
      hint: 'Planner',
      icon: CheckSquare,
      run: () => {
        setSearchOpen(false);
        router.push('/plan');
      },
    },
    {
      id: 'cmd-projects',
      label: 'Open Projects',
      hint: 'Ctrl+Alt+P',
      icon: FolderKanban,
      run: () => {
        setSearchOpen(false);
        router.push('/projects');
      },
    },
    {
      id: 'cmd-content-studio',
      label: 'Open Content Studio',
      hint: 'Ctrl+Alt+Y',
      icon: Film,
      run: () => {
        setSearchOpen(false);
        router.push('/content');
      },
    },
    {
      id: 'cmd-chief-of-staff',
      label: 'Open Chief of Staff',
      hint: 'Ctrl+Alt+J',
      icon: Brain,
      run: () => {
        setSearchOpen(false);
        router.push('/chief-of-staff');
      },
    },
    {
      id: 'cmd-daily-briefing',
      label: 'Open Daily Briefing',
      hint: 'Ctrl+Alt+B',
      icon: FileText,
      run: () => {
        setSearchOpen(false);
        router.push('/briefings');
      },
    },
    {
      id: 'cmd-idea-incubator',
      label: 'Open Idea Incubator',
      hint: 'Ctrl+Alt+I',
      icon: Lightbulb,
      run: () => {
        setSearchOpen(false);
        router.push('/ideas');
      },
    },
    {
      id: 'cmd-arc',
      label: 'Ask ARC AI',
      hint: 'Chat & voice',
      icon: Command,
      run: () => {
        setSearchOpen(false);
        router.push('/arc');
      },
    },
    {
      id: 'cmd-theme',
      label: resolvedTheme === 'dark' ? 'Switch to Warm Ivory Theme' : 'Switch to Charcoal Theme',
      hint: 'Appearance',
      icon: resolvedTheme === 'dark' ? Sun : Moon,
      run: () => {
        setSearchOpen(false);
        toggleTheme();
      },
    },
    {
      id: 'cmd-settings',
      label: 'Settings & Notifications',
      hint: 'Push & Google',
      icon: Settings,
      run: () => {
        setSearchOpen(false);
        router.push('/settings');
      },
    },
  ];

  const qLower = searchQuery.trim().toLowerCase();
  const filteredCommands = qLower
    ? quickCommands.filter(
        (c) =>
          c.label.toLowerCase().includes(qLower) ||
          c.hint.toLowerCase().includes(qLower)
      )
    : quickCommands;

  const groupedResults = searchResults.reduce<Record<string, SearchResultItem[]>>((acc, item) => {
    if (!acc[item.module]) acc[item.module] = [];
    acc[item.module].push(item);
    return acc;
  }, {});

  return (
    <div
      ref={shellRef}
      data-arc-workspace={pathname.split('/')[1] || 'today'}
      className={cn(
        'arc-living-shell flex flex-col text-[var(--arc-text)] relative',
        isFullViewportChat ? 'h-dvh overflow-hidden' : 'min-h-dvh'
      )}
    >
      {/* Subtle warm ambient washes derived strictly from ARC Orange & Soft Sand so glass blurs beautifully */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div
          className="absolute -top-32 left-[18%] h-80 w-96 rounded-full opacity-[0.11]"
          style={{
            background: 'radial-gradient(circle, var(--arc-accent) 0%, transparent 72%)',
          }}
        />
        <div
          className="absolute -top-24 right-[14%] h-72 w-80 rounded-full opacity-[0.09]"
          style={{
            background: 'radial-gradient(circle, var(--arc-sand) 0%, transparent 72%)',
          }}
        />
      </div>

      {/* Pinned Liquid-Glass Overlay: Brand Pill + Centered Navigation ONLY */}
      <div
        data-arc-topnav
        className={cn(
          'z-50 w-full shrink-0 pt-safe px-3 sm:px-6 pointer-events-none',
          isFullViewportChat
            ? 'fixed top-0 inset-x-0 pt-3'
            : 'fixed top-0 inset-x-0 pt-3 sm:pt-4'
        )}
      >
        <div className="mx-auto flex md:grid md:grid-cols-[1fr_auto_1fr] h-14 max-w-[1440px] items-center justify-between gap-2 sm:gap-3 pointer-events-none">
          {/* Left: Always-Visible Brand Mark Pill Overlay */}
          <div className="flex items-center gap-2 shrink-0 md:justify-self-start pointer-events-auto">
            <Link
              href="/"
              onClick={captureNavPillFlip}
              className="group arc-liquid-glass-pill flex h-11 items-center gap-2 rounded-full px-3 sm:px-3.5 hover:border-[var(--arc-border-strong)] transition-all duration-200 hover:-translate-y-[1px] active:scale-[0.96]"
            >
              <ArcLogo variant="mark" markClassName="h-7 w-7 transition-transform duration-300 group-hover:scale-110" />
              <span className="font-editorial text-[15px] font-medium tracking-tight text-[var(--arc-text)]">
                ARC
              </span>
            </Link>

            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--arc-warning)]/40 bg-[var(--arc-warning-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-warning)]">
                <CloudOff className="h-3 w-3" />
                Offline{queuedCount > 0 ? ` (${queuedCount})` : ''}
              </span>
            )}
            {isOnline && queuedCount > 0 && (
              <button
                type="button"
                onClick={() => void syncOfflineQueue()}
                className="rounded-full border border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--arc-accent-text)] cursor-pointer"
              >
                Sync {queuedCount}
              </button>
            )}
          </div>

          {/* Center: Mathematically Centered Floating Liquid Glass Pill Navigation */}
          <nav
            ref={navPillRef}
            aria-label="Primary navigation"
            onMouseLeave={() => moveHoverLens(null)}
            className="hidden md:flex relative items-center gap-1 rounded-full p-1.5 arc-liquid-glass md:justify-self-center pointer-events-auto"
          >
            {/* Magnetic sliding glass hover lens */}
            <span
              ref={hoverLensRef}
              aria-hidden="true"
              className="arc-liquid-glass-hover-lens pointer-events-none absolute top-0 left-0 rounded-full opacity-0 z-0"
              style={{ width: 0, height: 0 }}
            />

            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  onClick={captureNavPillFlip}
                  onMouseEnter={(e) => moveHoverLens(active ? null : e.currentTarget)}
                  onFocus={(e) => moveHoverLens(active ? null : e.currentTarget)}
                  onBlur={() => moveHoverLens(null)}
                  className={cn(
                    'group relative isolate flex h-9 items-center gap-1.5 rounded-full px-2.5 xl:px-3 text-[13px] font-medium transition-all duration-200 whitespace-nowrap active:scale-[0.95]',
                    active
                      ? 'text-[var(--arc-accent-ink)] font-semibold'
                      : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                  )}
                >
                  {active && (
                    <span
                      data-flip-id="arc-nav-active-pill"
                      aria-hidden="true"
                      className="arc-liquid-glass-active absolute inset-0 rounded-full z-0"
                    />
                  )}
                  <Icon
                    data-arc-nav-icon-active={active ? 'true' : undefined}
                    className={cn(
                      'relative z-10 h-4 w-4 shrink-0 transition-transform duration-200',
                      active ? 'stroke-[2.2]' : 'group-hover:scale-110 group-hover:-translate-y-[0.5px]'
                    )}
                  />
                  <span className="relative z-10 hidden xl:inline">{item.label}</span>
                </Link>
              );
            })}

            {/* More / App Switcher Popover Trigger */}
            <div ref={moreWrapRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  setMoreOpen((v) => !v);
                }}
                onMouseEnter={(e) => moveHoverLens(moreOpen || isMoreRouteActive ? null : e.currentTarget)}
                onFocus={(e) => moveHoverLens(moreOpen || isMoreRouteActive ? null : e.currentTarget)}
                onBlur={() => moveHoverLens(null)}
                aria-expanded={moreOpen}
                aria-label="More ARC modules"
                className={cn(
                  'group relative z-10 flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-all duration-200 whitespace-nowrap cursor-pointer active:scale-[0.95]',
                  moreOpen || isMoreRouteActive
                    ? 'bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)] border border-[var(--arc-accent)]/35'
                    : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] border border-transparent'
                )}
              >
                <Grid2x2
                  className={cn(
                    'h-4 w-4 shrink-0 transition-transform duration-300',
                    moreOpen ? 'rotate-90 scale-105' : 'group-hover:rotate-12 group-hover:scale-110'
                  )}
                />
                <span>More</span>
              </button>

              {moreOpen && (
                <div
                  data-arc-more-panel
                  role="dialog"
                  aria-label="All ARC modules"
                  className="hidden md:block absolute left-1/2 -translate-x-1/2 mt-3 w-[min(44rem,calc(100vw-2rem))] rounded-[24px] arc-liquid-glass-panel p-4 z-50"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[var(--arc-border)]/70 pb-2.5">
                    <div>
                      <div className="font-editorial text-base font-medium text-[var(--arc-text)]">
                        More Workspaces &amp; Tools
                      </div>
                      <p className="text-[11px] text-[var(--arc-text-muted)]">
                        Keep primary navigation lean; jump anywhere here.
                      </p>
                    </div>
                    {canInstall && (
                      <button
                        type="button"
                        onClick={() => {
                          void triggerInstall();
                          setMoreOpen(false);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--arc-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--arc-accent-ink)] cursor-pointer hover:opacity-90"
                      >
                        <Download className="h-3.5 w-3.5" /> Install App
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-4">
                    {MORE_GROUPS.map((group) => (
                      <div key={group.title} className="space-y-1.5">
                        <div className="px-2 text-[10px] font-semibold uppercase tracking-widest text-[var(--arc-text-muted)]">
                          {group.title}
                        </div>
                        <div className="space-y-0.5">
                          {group.items.map((item) => {
                            const Icon = item.icon;
                            const active = pathname.startsWith(item.href);
                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                data-arc-more-item
                                title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
                                onClick={(e) => {
                                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                                    return;
                                  }
                                  e.preventDefault();
                                  navigateFromMenu(item.href);
                                }}
                                className={cn(
                                  'touch-manipulation flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors border',
                                  active
                                    ? 'border-[var(--arc-accent)]/40 bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                                    : 'border-transparent text-[var(--arc-text-secondary)] hover:bg-[var(--arc-surface-elevated)]/80 hover:border-[var(--arc-border)] hover:text-[var(--arc-text)]'
                                )}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <Icon
                                    className={cn(
                                      'h-3.5 w-3.5 shrink-0',
                                      active ? 'text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                                    )}
                                  />
                                  <span className="truncate">{item.label}</span>
                                </span>
                                {item.shortcut && (
                                  <kbd className="arc-mono hidden sm:inline-flex shrink-0 rounded border border-[var(--arc-border)] bg-[var(--arc-bg)] px-1 py-0.5 text-[9px] text-[var(--arc-text-muted)]">
                                    {item.shortcut}
                                  </kbd>
                                )}
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </nav>

          {/* Right spacer column in the fixed overlay grid so center nav stays mathematically dead-center */}
          <div className="hidden md:block" aria-hidden="true" />
        </div>
      </div>

      {/* Scrollable Top Utility Row (Capture, Search, Alerts, Theme, Lock) — does NOT overlay on scroll */}
      <header
        className={cn(
          'relative z-40 w-full shrink-0 pt-safe px-3 sm:px-6 pointer-events-none',
          isFullViewportChat ? 'pt-3' : 'pt-3 sm:pt-4'
        )}
      >
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-end gap-2 sm:gap-3">
          {/* Right: Compact Liquid Glass Utility Pills */}
          <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto">
            <button
              type="button"
              onClick={() => setQuickOpen(true)}
              aria-label="Quick Capture"
              title="Quick Capture (Alt+N)"
              className={cn(
                'arc-glass-btn-primary h-10 items-center justify-center gap-1.5 rounded-full text-xs font-semibold cursor-pointer',
                pathname.startsWith('/briefings') || pathname.startsWith('/insights')
                  ? 'flex w-10 sm:w-auto sm:px-3.5'
                  : 'hidden sm:flex px-3.5'
              )}
            >
              <Plus className="h-4 w-4 stroke-[2.3]" />
              <span className="hidden xl:inline">Capture</span>
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Open Universal Search"
              title="Command Search (Ctrl+K)"
              className="arc-liquid-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] hover:border-[var(--arc-border-strong)] transition-all active:scale-[0.95] cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>

            <div ref={notifWrapRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setNotifOpen((v) => !v);
                }}
                aria-label="Notifications"
                className="arc-liquid-glass-pill relative flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] hover:border-[var(--arc-border-strong)] transition-all active:scale-[0.95] cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="arc-mono absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--arc-accent)] px-1 text-[9px] font-bold text-[var(--arc-accent-ink)]">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="arc-notif-enter absolute right-0 mt-2.5 w-72 sm:w-80 rounded-2xl arc-liquid-glass-panel p-4 z-50">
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
                          className="block rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/85 p-3 hover:border-[var(--arc-accent)]/50 transition-colors"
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
              title={resolvedTheme === 'dark' ? 'Switch to Warm Ivory' : 'Switch to Charcoal'}
              className="arc-liquid-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)] hover:border-[var(--arc-border-strong)] transition-all active:scale-[0.95] cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4 text-[var(--arc-warning)]" />
              ) : (
                <Moon className="h-4 w-4 text-[var(--arc-accent-text)]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              aria-label={signingOut ? 'Locking ARC session' : 'Lock ARC'}
              aria-busy={signingOut}
              title={signingOut ? 'Locking session…' : 'Lock session'}
              className="arc-liquid-glass-pill hidden sm:flex h-10 w-10 items-center justify-center rounded-full text-[var(--arc-danger)] hover:bg-[var(--arc-danger-soft)] transition-all active:scale-[0.95] disabled:opacity-60 disabled:cursor-wait cursor-pointer"
            >
              {signingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
            </button>

            {/* Mobile More Button */}
            <button
              type="button"
              data-arc-mobile-more-trigger
              onClick={() => setMoreOpen((v) => !v)}
              aria-label="More modules"
              aria-expanded={moreOpen}
              className="touch-manipulation arc-liquid-glass-pill flex md:hidden h-10 w-10 items-center justify-center rounded-full text-[var(--arc-text)] active:scale-[0.95] cursor-pointer"
            >
              <Grid2x2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area (Full Width!) */}
      <main
        className={cn(
          'relative z-10 flex-1 w-full arc-workspace-main',
          useWorkspaceRail && 'arc-with-workspace-rail',
          isFullViewportChat
            ? 'min-h-0 overflow-hidden px-2.5 sm:px-5 pt-2.5 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-3'
            : 'mx-auto max-w-[1440px] px-3 sm:px-5 pt-4 pb-28 md:pb-12'
        )}
      >
        {useWorkspaceRail && (
          <aside className="arc-workspace-rail" aria-label="Workspace navigation">
            <div className="arc-rail-brand"><ArcLogo variant="mark" markClassName="h-8 w-8" /><span>ARC</span></div>
            <nav aria-label={workspaceGroup?.title ?? 'Core workspaces'}>
              {railItems.map((item) => {
                const Icon = item.icon;
                const active = isNavItemActive(pathname, item) && !railItems.some((other) => other.href !== item.href && other.href.startsWith(item.href + '/') && isNavItemActive(pathname, other));
                return (
                  <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined} className={cn('arc-workspace-link', active && 'arc-workspace-link-current')}>
                    <Icon className="h-4 w-4 shrink-0" /><span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            {workspaceGroup && <Link className="arc-workspace-link arc-workspace-back" href="/"><Home className="h-4 w-4" /> Today</Link>}
          </aside>
        )}
        <PageTransition
          routeKey={pathname}
          className={isFullViewportChat ? 'h-full min-h-0 flex flex-col overflow-hidden' : 'arc-page-canvas min-w-0'}
        >
          {children}
        </PageTransition>
      </main>

      {/* Mobile Floating Quick Capture Button (<640px) — hidden on /arc, /briefings & /insights so composers/reading/controls stay clear */}
      <button
        type="button"
        onClick={() => setQuickOpen(true)}
        aria-label="Quick Capture"
        className={cn(
          'sm:hidden fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--arc-accent)] hover:bg-[var(--arc-accent-hover)] text-[var(--arc-accent-ink)] border border-[#222222]/25 shadow-lg active:scale-95 transition-transform cursor-pointer',
          (isFullViewportChat || pathname.startsWith('/briefings') || pathname.startsWith('/insights')) && 'hidden'
        )}
      >
        <Plus className="h-5 w-5 stroke-[2.4]" />
      </button>

      {/* Mobile Liquid Glass Floating Capsule Bottom Dock (<768px) */}
      <nav
        aria-label="Mobile primary navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 px-4 pb-[max(0.65rem,env(safe-area-inset-bottom))] pointer-events-none"
      >
        <div className="arc-liquid-glass pointer-events-auto relative mx-auto max-w-sm rounded-full p-1.5">
          <div className="relative grid grid-cols-6 h-12 items-center">
            {activeMobileIndex >= 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/6 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ transform: `translateX(${activeMobileIndex * 100}%)` }}
              >
                <div className="arc-liquid-glass-active h-full w-full rounded-full" />
              </div>
            )}

            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  className={cn(
                    'touch-manipulation relative z-10 flex h-full items-center justify-center transition-colors duration-150',
                    active
                      ? 'text-[var(--arc-accent-ink)]'
                      : 'text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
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

      {/* Full-Screen Frosted Glass Universal Search Overlay (Cmd/Ctrl + K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 backdrop-blur-xs p-4 pt-12 sm:pt-20"
          role="dialog"
          aria-modal="true"
          aria-label="Universal Search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="arc-modal-enter w-full max-w-2xl rounded-[24px] arc-liquid-glass-panel shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[var(--arc-border)] px-4 py-3">
              <Search className="h-4 w-4 text-[var(--arc-accent-text)] shrink-0" />
              <Input
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPaletteIndex(0);
                }}
                onKeyDown={(e) => {
                  if (filteredCommands.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteIndex((prev) => (prev + 1) % filteredCommands.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((prev) =>
                      (prev - 1 + filteredCommands.length) % filteredCommands.length
                    );
                  } else if (e.key === 'Enter' && filteredCommands[paletteIndex]) {
                    e.preventDefault();
                    filteredCommands[paletteIndex].run();
                  }
                }}
                placeholder="Type a command or search tasks, chapters, notes, contacts..."
                className="border-0 bg-transparent px-1 focus:ring-0"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60dvh] overflow-y-auto p-4 space-y-4">
              {filteredCommands.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="arc-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--arc-text-muted)]">
                      Quick Commands
                    </span>
                    <span className="arc-mono text-[10px] text-[var(--arc-text-muted)]">
                      ↑↓ · Enter · Esc
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {filteredCommands.map((cmd, idx) => {
                      const CmdIcon = cmd.icon;
                      const isSelected = idx === paletteIndex;
                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          onMouseEnter={() => setPaletteIndex(idx)}
                          onClick={cmd.run}
                          className={cn(
                            'arc-spring-btn flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium cursor-pointer transition-colors',
                            isSelected
                              ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                              : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/80 text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)]'
                          )}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <CmdIcon className="h-3.5 w-3.5 shrink-0 text-[var(--arc-accent-text)]" />
                            <span className="truncate">{cmd.label}</span>
                          </span>
                          <span className="arc-mono text-[10px] text-[var(--arc-text-muted)] shrink-0">
                            {cmd.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {!searchQuery.trim() ? (
                <p className="text-center text-[11px] text-[var(--arc-text-muted)] pt-1">
                  Start typing to search all tasks, study chapters, notes &amp; contacts — or open the{' '}
                  <Link
                    href="/search"
                    onClick={() => setSearchOpen(false)}
                    className="text-[var(--arc-accent-text)] underline"
                  >
                    full search page
                  </Link>
                  .
                </p>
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
                        className="flex items-center justify-between gap-3 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/85 px-3 py-2.5 hover:border-[var(--arc-accent)] transition-colors"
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

      {/* Mobile Overflow Modules Sheet (< md) */}
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 z-[80] flex items-end bg-black/55 backdrop-blur-xs pointer-events-auto"
          role="dialog"
          aria-modal="true"
          aria-label="More modules"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div
            ref={mobileMoreSheetRef}
            data-arc-more-sheet
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="arc-sheet-enter w-full rounded-t-[28px] arc-liquid-glass-panel p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-h-[85dvh] overflow-y-auto shadow-2xl pointer-events-auto"
          >
            <div className="mb-4 flex items-center justify-between border-b border-[var(--arc-border)] pb-3">
              <div>
                <h2 className="font-editorial text-lg font-medium">ARC Modules</h2>
                <p className="text-xs text-[var(--arc-text-muted)]">
                  All workspaces &amp; system tools
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--arc-surface-elevated)] border border-[var(--arc-border)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              {MORE_GROUPS.map((group) => (
                <div key={group.title} className="space-y-2">
                  <div className="px-1 text-[10px] font-semibold uppercase tracking-widest text-[var(--arc-text-muted)]">
                    {group.title}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = pathname.startsWith(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                              return;
                            }
                            e.preventDefault();
                            navigateFromMenu(item.href);
                          }}
                          className={cn(
                            'touch-manipulation flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 min-h-[46px] text-sm font-medium transition-colors active:scale-[0.99]',
                            active
                              ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-text)]'
                              : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)]/80 text-[var(--arc-text-secondary)] hover:text-[var(--arc-text)]'
                          )}
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <Icon
                              className={cn(
                                'h-4 w-4 shrink-0',
                                active ? 'text-[var(--arc-accent-text)]' : 'text-[var(--arc-text-muted)]'
                              )}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.shortcut && (
                            <span className="arc-mono text-[9.5px] text-[var(--arc-text-muted)] shrink-0">
                              {item.shortcut}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {canInstall && (
                <button
                  type="button"
                  onClick={() => {
                    void triggerInstall();
                    setMoreOpen(false);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] text-sm font-semibold cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  Install ARC PWA
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                aria-busy={signingOut}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] text-sm font-semibold text-[var(--arc-danger)] disabled:opacity-60 disabled:cursor-wait cursor-pointer"
              >
                {signingOut ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Locking Session…
                  </>
                ) : (
                  <>
                    <LogOut className="h-4 w-4" />
                    Lock Session
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-blocking Retry Banner when logout fails (keeps user on current page until session actually ends) */}
      {signOutError && (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-5 sm:right-5 z-[65] sm:max-w-sm rounded-2xl border border-[var(--arc-danger)]/40 bg-[var(--arc-surface-elevated)] p-3.5 shadow-xl"
        >
          <p className="text-xs font-semibold text-[var(--arc-danger)]">Logout did not complete</p>
          <p className="mt-0.5 text-[11px] text-[var(--arc-text-secondary)]">{signOutError}</p>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setSignOutError(null)}
              className="rounded-full px-3 py-1 text-[11px] font-medium text-[var(--arc-text-muted)] hover:text-[var(--arc-text)] cursor-pointer"
            >
              Dismiss
            </button>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="rounded-full bg-[var(--arc-danger)] px-3.5 py-1 text-[11px] font-semibold text-white disabled:opacity-60 cursor-pointer"
            >
              {signingOut ? 'Retrying…' : 'Retry Logout'}
            </button>
          </div>
        </div>
      )}

      {/* Quick Capture Modal (Alt+N / Capture button) */}
      <QuickCaptureModal open={quickOpen} onClose={() => setQuickOpen(false)} />

      {/* Optional floating mini timer on non-Study pages during an active session */}
      <StudyMiniTimer />
    </div>
  );
}
