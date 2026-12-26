'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { sanitizePostLoginRedirect } from '@/lib/auth/redirect';
import {
  ArrowRight,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import {
  OnboardingCharmIllustration,
} from '@/components/brand/ArcCharacters';
import { ArcLogo } from '@/components/brand/ArcLogo';
import { ArcCompanion } from '@/components/brand/ArcCompanion';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge, Button, Card, Input } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

interface SessionStatusResponse {
  authenticated: boolean;
  localInitialized: boolean;
  status: {
    mode: 'supabase' | 'local';
    supabaseConfigured: boolean;
    supabasePartial?: boolean;
    supabaseError?: string | null;
    allowlistedEmailConfigured: boolean;
  };
}

export default function LoginPage() {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sessionInfo, setSessionInfo] = useState<SessionStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [slide, setSlide] = useState<'keyring' | 'focus'>('keyring');
  const [mobileAuthVisible, setMobileAuthVisible] = useState(false);

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch('/api/auth/session');
        const json = (await res.json()) as SessionStatusResponse;
        setSessionInfo(json);
        if (json.authenticated) {
          router.replace('/');
        }
      } catch {
        // ignore network hiccup on check
      } finally {
        setStatusLoading(false);
      }
    };
    void check();
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      };
      if (process.env.NODE_ENV === 'development' && needsInit) {
        const setup = await fetch('/api/auth/setup', options);
        if (!setup.ok) {
          setError((await setup.json()).error || 'Local setup failed.');
          return;
        }
      }
      const res = await fetch('/api/auth/login', options);
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Authentication failed.');
        showToast({
          title: 'Sign-in rejected',
          description: json.error || 'Verify credentials and try again.',
          tone: 'red',
        });
        return;
      }
      showToast({
        title: 'Command access unlocked',
        description: 'Entering ARC Mission Control.',
        tone: 'green',
      });
      const rawNext =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('next')
          : null;
      const nextDestination = sanitizePostLoginRedirect(rawNext);
      router.replace(nextDestination);
      router.refresh();
    } catch {
      setError('Unable to connect to authentication service.');
    } finally {
      setLoading(false);
    }
  };

  const isLocal =
    sessionInfo?.status.mode === 'local' && !sessionInfo?.status.supabasePartial;
  const supabaseError = sessionInfo?.status.supabaseError;
  const needsInit = isLocal && !sessionInfo?.localInitialized;

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--arc-bg)] text-[var(--arc-text)]">
      {/* Top Minimal Onboarding Header */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 sm:px-6 pt-5 pb-2">
        <div className="arc-liquid-glass-pill inline-flex h-11 items-center gap-2 rounded-full px-3.5">
          <ArcLogo variant="mark" markClassName="h-7 w-7" />
          <span className="font-editorial text-[15px] font-medium tracking-tight text-[var(--arc-text)]">
            ARC
          </span>
        </div>
        <button
          type="button"
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          className="arc-glass-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium cursor-pointer"
          aria-label="Toggle theme"
        >
          {resolvedTheme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-[var(--arc-warning)]" />
              <span>Warm Ivory</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
              <span>Charcoal</span>
            </>
          )}
        </button>
      </header>

      {/* Main Split / Mobile Onboarding -> Auth Experience (Reference 8) */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-4 sm:px-6 py-4 sm:py-8">
        <div className="grid w-full grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Onboarding Showcase (always visible on Desktop; Slide Hero first on Mobile) */}
          <section
            className={`lg:col-span-6 flex flex-col items-center lg:items-start text-center lg:text-left space-y-5 ${
              mobileAuthVisible ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {/* Interactive 2-Slide Onboarding Visual Canvas */}
            <div className="relative flex w-full max-w-sm flex-col items-center justify-center overflow-hidden rounded-[28px] border border-[var(--arc-border)] bg-[var(--arc-surface)] px-5 pt-4 pb-6 shadow-[0_24px_60px_-30px_rgba(34,34,34,0.22)]">
              {slide === 'keyring' ? (
                <OnboardingCharmIllustration className="h-60 sm:h-64" />
              ) : (
                <div className="flex h-60 sm:h-64 w-full flex-col items-center justify-center gap-4">
                  <div className="relative flex h-40 w-40 items-center justify-center rounded-full bg-[#F5E7C6] shadow-inner">
                    <ArcCompanion state={loading ? 'thinking' : error ? 'error' : 'wink'} className="h-28 w-28" />
                    <span className="arc-float-alt -right-2 -top-1 absolute rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-2.5 py-1 font-mono text-[10px] font-semibold text-[#FF6D1F] shadow-sm">
                      4-SEAT OS
                    </span>
                  </div>
                  <p className="max-w-[240px] text-xs font-medium text-[var(--arc-text-secondary)]">
                    Calm morning briefings, streak-free habits, and zero noise.
                  </p>
                </div>
              )}

              {/* Slide Pager Dots */}
              <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] px-2.5 py-1">
                <button
                  type="button"
                  onClick={() => setSlide('keyring')}
                  aria-label="Command Keyring slide"
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    slide === 'keyring' ? 'w-6 bg-[#FF6D1F]' : 'w-2 bg-[var(--arc-border-strong)]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setSlide('focus')}
                  aria-label="Deep Focus slide"
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    slide === 'focus' ? 'w-6 bg-[#FF6D1F]' : 'w-2 bg-[var(--arc-border-strong)]'
                  }`}
                />
              </div>
            </div>

            <div className="space-y-2.5 max-w-md">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3 py-1 text-[11px] font-medium text-[var(--arc-text-secondary)]">
                <Sparkles className="h-3 w-3 text-[#FF6D1F]" />
                Private Personal Operating System
              </div>
              <h1 className="font-editorial text-3xl sm:text-[42px] font-medium leading-[1.12] tracking-tight text-[var(--arc-text)]">
                {slide === 'keyring'
                  ? 'All your command in one place.'
                  : 'Bring your focus to where you want to be.'}
              </h1>
              <p className="text-sm text-[var(--arc-text-secondary)] leading-relaxed">
                Study schedules, venture pipelines, founder relationships, capital ledgers, and grounded ARC intelligence.
              </p>
            </div>

            {/* Mobile Reference-8 Rounded Pill CTAs */}
            <div className="flex w-full max-w-sm flex-col gap-2.5 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileAuthVisible(true)}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--arc-text)] text-sm font-semibold text-[var(--arc-bg)] shadow-sm transition-transform active:scale-[0.98] cursor-pointer"
              >
                <span>{needsInit ? 'Get started' : 'Unlock ARC'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setMobileAuthVisible(true)}
                className="flex min-h-[48px] w-full items-center justify-center rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] text-sm font-medium text-[var(--arc-text)] cursor-pointer"
              >
                Already have an account? Sign in
              </button>
            </div>
          </section>

          {/* Right Auth Panel (Always visible on Desktop; revealed smoothly on Mobile) */}
          <section
            className={`lg:col-span-6 w-full max-w-md mx-auto ${
              mobileAuthVisible || error ? 'block arc-page-enter' : 'hidden lg:block'
            }`}
          >
            <div className="mb-3 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileAuthVisible(false)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--arc-border)] bg-[var(--arc-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--arc-text-secondary)]"
              >
                ← Back to overview
              </button>
            </div>

            <Card className="arc-liquid-glass-panel rounded-[26px] p-5 sm:p-7 space-y-5">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--arc-border)] pb-3.5">
                <div className="flex items-center gap-2.5 text-sm font-semibold">
                  <ArcCompanion
                    state={loading ? 'thinking' : error ? 'error' : 'idle'}
                    className="h-7 w-7"
                  />
                  <span>{needsInit ? 'Initialize Private Access' : 'Authenticate Session'}</span>
                </div>
                {!statusLoading && (
                  <Badge
                    withStatusIcon
                    tone={supabaseError ? 'red' : isLocal ? 'amber' : 'green'}
                  >
                    {supabaseError
                      ? 'Config Error'
                      : isLocal
                      ? 'Local Private'
                      : 'Supabase RLS'}
                  </Badge>
                )}
              </div>

              {supabaseError && (
                <p className="rounded-xl border border-[var(--arc-danger)]/40 bg-[var(--arc-danger-soft)] p-3 text-xs text-[var(--arc-danger)] leading-relaxed">
                  <strong>Configuration Error:</strong> {supabaseError}
                </p>
              )}

              {needsInit && (
                <p className="rounded-xl border border-[var(--arc-accent)]/35 bg-[var(--arc-accent-soft)] p-3 text-xs text-[var(--arc-text)] leading-relaxed">
                  ARC is running in <strong>Local Private Mode</strong>. Enter your email
                  and choose a passphrase (min 12 characters) to initialize storage.
                </p>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--arc-text-secondary)]">
                    Private Email {isLocal ? '(optional in local mode)' : ''}
                  </label>
                  <Input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required={!isLocal}
                    className="rounded-xl"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--arc-text-secondary)]">
                    {needsInit ? 'Create Private Passphrase' : 'Password / Passphrase'}
                  </label>
                  <Input
                    type="password"
                    autoComplete={needsInit ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={isLocal ? 12 : 6}
                    className="rounded-xl"
                  />
                </div>

                {error && (
                  <p className="rounded-xl border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
                    {error}
                  </p>
                )}

                <Button type="submit" className="w-full rounded-full min-h-[48px]" size="lg" loading={loading}>
                  <span>{needsInit ? 'Initialize & Enter ARC' : 'Unlock ARC'}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>

              <div className="flex items-center gap-2 border-t border-[var(--arc-border)] pt-3.5 text-[11px] text-[var(--arc-text-muted)]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--arc-success)]" />
                <span>
                  Private 4-seat allowlisted workspace. Public sign-ups are permanently disabled.
                </span>
              </div>
            </Card>
          </section>
        </div>
      </main>
    </div>
  );
}
