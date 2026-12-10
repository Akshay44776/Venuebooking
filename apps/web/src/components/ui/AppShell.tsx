'use client';

import { Menu, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/venues', label: 'Venues' },
  { href: '/book', label: 'Book' },
  { href: '/my-bookings', label: 'My Bookings' },
  { href: '/approver', label: 'Approvals' },
  { href: '/admin', label: 'Admin' },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg)] text-[var(--ink)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[var(--gold)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--on-gold)]"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--surface-glass)] backdrop-blur-xl">
        <div className="stage-container flex h-16 items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
          >
            <Sparkles className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <span>SJBIT Stage</span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-[color-mix(in_srgb,var(--gold)_16%,transparent)] text-[var(--gold-ink)]'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]',
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <NotificationBell />
            <ThemeToggle />
            <Link
              href="/login"
              className="hidden rounded-full border border-[var(--line)] px-4 py-1.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--gold)] sm:inline-flex"
            >
              Sign in
            </Link>
            <button
              type="button"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((v) => !v)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line)] text-[var(--ink)] md:hidden"
            >
              {mobileOpen ? <X className="h-4 w-4" strokeWidth={1.5} /> : <Menu className="h-4 w-4" strokeWidth={1.5} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-[var(--line)] bg-[var(--surface)] px-4 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-xl px-3 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-glass)]"
                >
                  {item.label}
                </Link>
              ))}
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-3 py-2 text-sm font-semibold text-[var(--gold-ink)]"
              >
                Sign in
              </Link>
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-[var(--line)] py-8 text-xs text-[var(--muted)]">
        <div className="stage-container flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <p>
            SJBIT Venue Booking Platform · Stage Lights Shell · Placeholder data marked{' '}
            <span className="font-semibold text-[var(--gold-ink)]">[CONFIRM]</span>
          </p>
          <div className="flex items-center gap-4">
            <Link href="/feedback" className="hover:text-[var(--ink)]">
              Feedback
            </Link>
            <Link href="/checkin" className="hover:text-[var(--ink)]">
              Check-in
            </Link>
            <Link href="/venues" className="hover:text-[var(--ink)]">
              Venues
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
