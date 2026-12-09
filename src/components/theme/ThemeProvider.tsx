'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import type { ThemePreference } from '@/lib/types';

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setTheme: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => {},
});

function applyThemeClass(pref: ThemePreference): 'light' | 'dark' {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = pref === 'system' ? (prefersDark ? 'dark' : 'light') : pref;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  }
  return resolved;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>('system');
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    queueMicrotask(() => {
      const saved = (localStorage.getItem('arc-theme') as ThemePreference | null) || 'system';
      setThemeState(saved);
      setResolvedTheme(applyThemeClass(saved));
    });

    const onChange = () => {
      const current = (localStorage.getItem('arc-theme') as ThemePreference | null) || 'system';
      if (current === 'system') {
        setResolvedTheme(applyThemeClass('system'));
      }
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const setTheme = (next: ThemePreference) => {
    setThemeState(next);
    localStorage.setItem('arc-theme', next);
    setResolvedTheme(applyThemeClass(next));
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
