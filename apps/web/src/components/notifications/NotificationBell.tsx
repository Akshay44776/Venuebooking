'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export interface NotificationBellProps {
  unreadCount?: number;
  className?: string;
}

/** Phase 0 placeholder; Phase 3 connects unread count & popover. */
export function NotificationBell({ unreadCount = 0, className }: NotificationBellProps) {
  return (
    <Link
      href="/my-bookings"
      aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
      className={cn(
        'relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface-glass)] text-[var(--ink)]',
        'transition-colors hover:border-[var(--gold)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]',
        className,
      )}
    >
      <Bell className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--gold)]" />
      )}
    </Link>
  );
}
