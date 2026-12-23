'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface OfflineCapturePayload {
  id: string;
  queuedAt: string;
  payload: Record<string, unknown>;
}

interface PwaContextValue {
  isOnline: boolean;
  canInstall: boolean;
  isInstalled: boolean;
  queuedCount: number;
  triggerInstall: () => Promise<void>;
  queueOfflineCapture: (payload: Record<string, unknown>) => void;
  syncOfflineQueue: () => Promise<number>;
}

const PwaContext = createContext<PwaContextValue>({
  isOnline: true,
  canInstall: false,
  isInstalled: false,
  queuedCount: 0,
  triggerInstall: async () => {},
  queueOfflineCapture: () => {},
  syncOfflineQueue: async () => 0,
});

const QUEUE_KEY = 'arc-offline-quick-capture-queue';

function readQueue(): OfflineCapturePayload[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineCapturePayload[]) : [];
  } catch {
    return [];
  }
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);

  const syncOfflineQueue = useCallback(async () => {
    const queue = readQueue();
    if (queue.length === 0 || !navigator.onLine) return 0;

    const remaining: OfflineCapturePayload[] = [];
    let synced = 0;

    for (const item of queue) {
      try {
        const res = await fetch('/api/quick-capture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload),
        });
        if (res.ok || res.status === 409) {
          synced += 1;
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }

    localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
    setQueuedCount(remaining.length);
    return synced;
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      setIsOnline(navigator.onLine);
      setQueuedCount(readQueue().length);
      setIsInstalled(window.matchMedia('(display-mode: standalone)').matches);
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    }

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; targetUrl?: unknown } | null;
      if (data?.type === 'ARC_NAVIGATE' && typeof data.targetUrl === 'string') {
        const safe = data.targetUrl.trim();
        if (safe.startsWith('/') && !safe.startsWith('//') && !safe.includes('\\')) {
          window.location.assign(safe);
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    const handleOnline = () => {
      setIsOnline(true);
      void syncOfflineQueue();
    };
    const handleOffline = () => setIsOnline(false);
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [syncOfflineQueue]);

  const triggerInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const queueOfflineCapture = (payload: Record<string, unknown>) => {
    const current = readQueue();
    const updated: OfflineCapturePayload[] = [
      ...current,
      { id: crypto.randomUUID(), queuedAt: new Date().toISOString(), payload },
    ];
    localStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
    setQueuedCount(updated.length);
  };

  return (
    <PwaContext.Provider
      value={{
        isOnline,
        canInstall: Boolean(installPrompt) && !isInstalled,
        isInstalled,
        queuedCount,
        triggerInstall,
        queueOfflineCapture,
        syncOfflineQueue,
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}

export function usePwa() {
  return useContext(PwaContext);
}
