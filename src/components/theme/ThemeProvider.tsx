'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import type { ThemePreference } from '@/lib/types';

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setTheme: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  resolvedTheme: 'dark',
  setTheme: () => {},
});

function applyThemeClass(pref: ThemePreference): 'light' | 'dark' {
  // ARC 2.0 defaults to Matte Obsidian dark mode across devices unless explicitly switched to light.
  const resolved: 'light' | 'dark' = pref === 'light' ? 'light' : 'dark';
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.classList.toggle('light-mode', resolved === 'light');
  }
  return resolved;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>('dark');
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');

  useEffect(() => {
    queueMicrotask(() => {
      const saved = (localStorage.getItem('arc-theme') as ThemePreference | null) || 'dark';
      setThemeState(saved);
      setResolvedTheme(applyThemeClass(saved));
    });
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
