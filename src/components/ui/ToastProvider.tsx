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
}

interface ToastItem extends Required<Pick<ToastInput, 'title' | 'tone'>> {
  id: string;
  description?: string;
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
    ({ title, description, tone = 'neutral', durationMs = 3600 }: ToastInput) => {
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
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
                <div className="text-xs font-semibold text-[var(--arc-text)]">
                  {toast.title}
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
