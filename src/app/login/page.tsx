'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, ShieldCheck } from 'lucide-react';
import { LiquidBackground } from '@/components/motion/MotionPrimitives';
import { Badge, Button, Card, Input } from '@/components/ui/Primitives';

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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sessionInfo, setSessionInfo] = useState<SessionStatusResponse | null>(null);
  const [error, setError] = useState('');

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
        // ignore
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
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Authentication failed.');
        return;
      }
      router.replace('/');
      router.refresh();
    } catch {
      setError('Unable to connect to authentication service.');
    } finally {
      setLoading(false);
    }
  };

  const isLocal = sessionInfo?.status.mode === 'local' && !sessionInfo?.status.supabasePartial;
  const supabaseError = sessionInfo?.status.supabaseError;
  const needsInit = isLocal && !sessionInfo?.localInitialized;

  return (
    <div className="min-h-dvh flex items-center justify-center px-4 py-8 relative">
      <LiquidBackground />

      <div className="arc-modal-enter w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3C4D3E] to-[#527553] text-2xl font-bold text-[#FFF3E7] shadow-lg shadow-[#3C4D3E]/30 ring-1 ring-[#EECAC1]/40">
            A
          </div>
          <h1 className="text-2xl font-bold tracking-tight">ARC</h1>
          <p className="mt-1 text-sm text-[var(--arc-text-muted)]">
            Your Personal Command System.
          </p>
        </div>

        <Card className="p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Lock className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
              <span>{needsInit ? 'Initialize Private Access' : 'Private Sign In'}</span>
            </div>
            {!statusLoading && (
              <Badge tone={supabaseError ? 'red' : isLocal ? 'amber' : 'blue'}>
                {supabaseError
                  ? 'Supabase Config Error'
                  : isLocal
                  ? 'Local Private Mode'
                  : 'Supabase Auth'}
              </Badge>
            )}
          </div>

          {supabaseError && (
            <p className="rounded-2xl bg-rose-500/12 border border-rose-500/30 p-3 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              <strong>Configuration Error:</strong> {supabaseError}
            </p>
          )}

          {needsInit && (
            <p className="rounded-2xl bg-[#527553]/12 border border-[#527553]/25 p-3 text-xs text-[var(--arc-text)] leading-relaxed">
              Supabase environment variables are not configured, so ARC is running in{' '}
              <strong>Local Private Mode</strong>. Enter your email and choose a private
              passphrase (min 6 characters) to initialize local persistence.
            </p>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--arc-text-muted)]">
                Private Email {isLocal ? '(optional if single local account)' : ''}
              </label>
              <Input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required={!isLocal}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--arc-text-muted)]">
                {needsInit ? 'Create Private Passphrase' : 'Password / Passphrase'}
              </label>
              <Input
                type="password"
                autoComplete={needsInit ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                minLength={6}
              />
            </div>

            {error && (
              <p className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full" size="lg" loading={loading}>
              {needsInit ? 'Initialize & Enter ARC' : 'Unlock ARC'}
            </Button>
          </form>

          <div className="flex items-center gap-2 border-t border-[var(--arc-border)] pt-3 text-[11px] text-[var(--arc-text-muted)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#527553] dark:text-[#EECAC1]" />
            <span>
              Single-user private command system. Public registration is disabled.
            </span>
          </div>
        </Card>
      </div>
    </div>
  );
}
