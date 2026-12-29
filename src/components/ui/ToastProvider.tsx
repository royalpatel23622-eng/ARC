'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/components/ui/Primitives';

export type ToastTone = 'neutral' | 'accent' | 'green' | 'amber' | 'red';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  /** Optional stable key to replace an active toast in-place instead of stacking duplicates. */
  dedupeKey?: string;
}

interface ToastItem extends Required<Pick<ToastInput, 'title' | 'tone'>> {
  id: string;
  description?: string;
  dedupeKey?: string;
  repeatCount?: number;
}

export function upsertToastList(
  prev: ToastItem[],
  incoming: { id: string; title: string; description?: string; tone: ToastTone; dedupeKey?: string },
  maxVisible = 4
): ToastItem[] {
  if (incoming.dedupeKey) {
    const existingIdx = prev.findIndex((t) => t.dedupeKey === incoming.dedupeKey);
    if (existingIdx !== -1) {
      const existing = prev[existingIdx];
      const updated: ToastItem = {
        ...existing,
        title: incoming.title,
        description: incoming.description,
        tone: incoming.tone,
        repeatCount: (existing.repeatCount || 1) + 1,
      };
      const next = [...prev];
      next[existingIdx] = updated;
      return next;
    }
  }
  return [
    ...prev.slice(-(maxVisible - 1)),
    {
      id: incoming.id,
      title: incoming.title,
      description: incoming.description,
      tone: incoming.tone,
      dedupeKey: incoming.dedupeKey,
      repeatCount: 1,
    },
  ];
}

interface ToastContextValue {
  showToast: (toast: ToastInput) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => '',
  dismissToast: () => {},
});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ title, description, tone = 'neutral', durationMs = 3600, dedupeKey }: ToastInput) => {
      const effectiveKey =
        dedupeKey || (tone === 'red' || tone === 'amber' ? `${tone}:${title}` : undefined);
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      let resolvedId = id;
      setToasts((prev) => {
        if (effectiveKey) {
          const existing = prev.find((t) => t.dedupeKey === effectiveKey);
          if (existing) resolvedId = existing.id;
        }
        return upsertToastList(prev, { id, title, description, tone, dedupeKey: effectiveKey }, 4);
      });

      const oldTimer = timersRef.current.get(resolvedId);
      if (oldTimer !== undefined) {
        window.clearTimeout(oldTimer);
        timersRef.current.delete(resolvedId);
      }

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          dismissToast(resolvedId);
        }, durationMs);
        timersRef.current.set(resolvedId, timer);
      }

      return resolvedId;
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-auto sm:top-20 sm:right-4 z-[60] flex flex-col gap-2 sm:w-88"
      >
        {toasts.map((toast) => {
          const Icon =
            toast.tone === 'green'
              ? CheckCircle2
              : toast.tone === 'amber'
              ? AlertTriangle
              : toast.tone === 'red'
              ? AlertCircle
              : Info;

          const accentBar =
            toast.tone === 'green'
              ? 'border-l-[var(--arc-success)]'
              : toast.tone === 'amber'
              ? 'border-l-[var(--arc-warning)]'
              : toast.tone === 'red'
              ? 'border-l-[var(--arc-danger)]'
              : toast.tone === 'accent'
              ? 'border-l-[var(--arc-accent)]'
              : 'border-l-[var(--arc-border-strong)]';

          const iconColor =
            toast.tone === 'green'
              ? 'text-[var(--arc-success)]'
              : toast.tone === 'amber'
              ? 'text-[var(--arc-warning)]'
              : toast.tone === 'red'
              ? 'text-[var(--arc-danger)]'
              : toast.tone === 'accent'
              ? 'text-[var(--arc-accent-text)]'
              : 'text-[var(--arc-text-secondary)]';

          return (
            <div
              key={toast.id}
              role={toast.tone === 'red' ? 'alert' : 'status'}
              className={cn(
                'arc-toast-enter pointer-events-auto flex items-start gap-3 rounded border border-[var(--arc-border-strong)] border-l-[3px] bg-[var(--arc-surface)] p-3 shadow-lg',
                accentBar
              )}
            >
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconColor)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--arc-text)]">
                  <span className="truncate">{toast.title}</span>
                  {toast.repeatCount && toast.repeatCount > 1 && (
                    <span className="shrink-0 rounded-full bg-[var(--arc-surface-elevated)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[var(--arc-text-muted)]">
                      ×{toast.repeatCount}
                    </span>
                  )}
                </div>
                {toast.description && (
                  <p className="mt-0.5 text-[11px] text-[var(--arc-text-secondary)] leading-snug">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] cursor-pointer transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
