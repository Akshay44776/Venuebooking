'use client';

import { THEME_COOKIE } from '@sjbit/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useEffectsBudget } from '@/lib/effects';

export type StageTheme = 'dark' | 'light';

interface ThemeContextValue {
  theme: StageTheme;
  setTheme: (next: StageTheme) => void;
  toggleTheme: () => void;
  announcement: string;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const resolveInitialTheme = (initial?: StageTheme): StageTheme => {
  if (initial === 'dark' || initial === 'light') return initial;
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    if (window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
  }
  return 'dark';
};

const persistThemeCookie = (theme: StageTheme) => {
  if (typeof document === 'undefined') return;
  document.cookie = `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
};

export function ThemeProvider({
  initialTheme,
  children,
}: {
  initialTheme?: StageTheme;
  children: ReactNode;
}) {
  const budget = useEffectsBudget();
  const [theme, setThemeState] = useState<StageTheme>(() => resolveInitialTheme(initialTheme));
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (!initialTheme && typeof window !== 'undefined') {
      const preferred = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      setThemeState(preferred);
      document.documentElement.setAttribute('data-theme', preferred);
    }
  }, [initialTheme]);

  const applyTheme = useCallback(
    (next: StageTheme) => {
      const commit = () => {
        document.documentElement.setAttribute('data-theme', next);
        persistThemeCookie(next);
        setThemeState(next);
        setAnnouncement(next === 'dark' ? 'Show time: dark theme enabled' : 'House lights up: light theme enabled');
      };

      if (typeof document === 'undefined') return;
      const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
      if (budget !== 'static' && typeof doc.startViewTransition === 'function') {
        doc.startViewTransition(commit);
      } else {
        commit();
      }
    },
    [budget],
  );

  const toggleTheme = useCallback(() => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  }, [applyTheme, theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme: applyTheme, toggleTheme, announcement }}>
      {children}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </ThemeContext.Provider>
  );
}

export function useStageTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useStageTheme must be used inside ThemeProvider');
  }
  return ctx;
}
