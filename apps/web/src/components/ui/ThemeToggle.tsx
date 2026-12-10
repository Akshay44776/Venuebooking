'use client';

import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useStageTheme } from './ThemeProvider';

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useStageTheme();
  const isLight = theme === 'light';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isLight}
      aria-label={isLight ? 'House lights up — switch to show time (dark theme)' : 'Show time — switch to house lights up (light theme)'}
      onClick={toggleTheme}
      className={cn(
        'inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-glass)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)]',
        'transition-colors hover:border-[var(--gold)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]',
        className,
      )}
    >
      <span className="hidden sm:inline text-[var(--muted)]">
        {isLight ? 'House lights up' : 'Show time'}
      </span>
      <span
        aria-hidden="true"
        className="relative inline-flex h-5 w-10 shrink-0 items-center rounded-full border border-[var(--line)] bg-[var(--bg)] p-0.5"
      >
        <span
          className={cn(
            'flex h-4 w-4 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)] shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
            isLight ? 'translate-x-5' : 'translate-x-0',
          )}
        >
          {isLight ? <Sun className="h-2.5 w-2.5" strokeWidth={1.5} /> : <Moon className="h-2.5 w-2.5" strokeWidth={1.5} />}
        </span>
      </span>
    </button>
  );
}
