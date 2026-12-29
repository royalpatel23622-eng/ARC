'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { sanitizePostLoginRedirect } from '@/lib/auth/redirect';
import {
  ArrowRight,
  Moon,
  ShieldCheck,
  Eye,
  EyeOff,
  Sun,
} from 'lucide-react';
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
  const [showPassword, setShowPassword] = useState(false);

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
    <div className="arc-living-shell arc-login-scene min-h-dvh flex flex-col bg-[var(--arc-bg)] text-[var(--arc-text)]">
      {/* Top Minimal Onboarding Header */}
      <header className="arc-entry-top mx-auto flex w-full items-center justify-between px-4 sm:px-6 pt-4 pb-2">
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

      <main className="arc-entry-main">
        <div className="arc-entry-frame">
          <section className="arc-entry-brand" aria-label="About ARC">
            <div className="arc-entry-art" aria-hidden="true">
              <div className="arc-entry-mascot">
                <ArcCompanion state={loading ? 'thinking' : error ? 'error' : 'idle'} className="h-full w-full" />
              </div>
            </div>
            <div className="arc-entry-copy">
              <h1 className="font-editorial">Your day, in focus.</h1>
              <p>Study, build and plan with ARC — your private personal operating system.</p>
            </div>
          </section>

          <section aria-labelledby="arc-signin-title" className="arc-entry-auth">
            <Card className="arc-entry-card space-y-5">
              <div className="arc-entry-heading">
                <div className="flex items-center justify-between gap-2">
                  <ArcLogo variant="mark" markClassName="h-9 w-9" />
                  {!statusLoading && sessionInfo && (
                    <Badge withStatusIcon tone={supabaseError ? 'red' : isLocal ? 'amber' : 'green'}>
                      {supabaseError ? 'Config Error' : isLocal ? 'Local Private' : 'Private Workspace'}
                    </Badge>
                  )}
                </div>
                <h2 id="arc-signin-title" className="font-editorial">
                  {needsInit ? 'Set up private access' : 'Welcome back.'}
                </h2>
                <p>{needsInit ? 'Create your private passphrase to get started.' : 'Sign in to your ARC workspace.'}</p>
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
                  <label htmlFor="arc-login-email" className="mb-1.5 block text-xs font-medium text-[var(--arc-text-secondary)]">
                    Private Email {isLocal ? '(optional in local mode)' : ''}
                  </label>
                  <Input
                    id="arc-login-email"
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
                  <label htmlFor="arc-login-password" className="mb-1.5 block text-xs font-medium text-[var(--arc-text-secondary)]">
                    {needsInit ? 'Create Private Passphrase' : 'Password / Passphrase'}
                  </label>
                  <div className="relative">
                  <Input
                    id="arc-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={needsInit ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={isLocal ? 12 : 6}
                    className="rounded-xl pr-12"
                  />
                  <button type="button" className="arc-entry-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
                    {showPassword ? <EyeOff className="h-4 w-4"/> : <Eye className="h-4 w-4"/>}
                  </button>
                  </div>
                </div>

                {error && (
                  <p role="alert" className="rounded-xl border border-[var(--arc-danger)]/35 bg-[var(--arc-danger-soft)] px-3 py-2 text-xs text-[var(--arc-danger)]">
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
                  Private workspace · access is restricted to approved accounts.
                </span>
              </div>
            </Card>
          </section>
        </div>
      </main>
    </div>
  );
}
