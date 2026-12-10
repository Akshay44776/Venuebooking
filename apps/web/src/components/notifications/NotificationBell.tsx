'use client';

import type { EndpointResponse } from '@sjbit/shared';
import { Bell, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui';
import { apiClient } from '@/lib/api';
import { cn } from '@/lib/utils';

type NotificationItem = EndpointResponse<'notifications.list'>['items'][number];

export interface NotificationBellProps {
  unreadCount?: number;
  initialItems?: NotificationItem[];
  className?: string;
}

const TEMPLATE_LABELS: Record<string, string> = {
  'booking.submitted': 'Booking request submitted',
  'booking.approval_needed': 'Approval requested',
  'approval.reminder_24h': '24h approval reminder',
  'approval.reminder_48h': '48h approval reminder',
  'approval.escalated': 'Approval escalated (72h SLA)',
  'booking.approved': 'Booking approved',
  'booking.rejected': 'Booking rejected',
  'booking.changes_requested': 'Changes requested',
  'booking.confirmed': 'Booking confirmed — QR ticket ready',
  'booking.cancelled': 'Booking cancelled',
  'booking.expired': 'Reservation expired',
  'waitlist.slot_released': 'Waitlisted slot opened',
};

/**
 * Header notification bell + popover drawer connected to GET/POST /api/v1/notifications.
 * Keeps prop overrides for isolated storybook/unit tests cleanly.
 */
export function NotificationBell({ unreadCount, initialItems, className }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>(initialItems ?? []);
  const [signedOut, setSignedOut] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (initialItems !== undefined || unreadCount !== undefined) return;
    try {
      const res = await apiClient.call('notifications.list', { query: { limit: 12 } });
      setItems(res.items);
      setSignedOut(false);
    } catch {
      setSignedOut(true);
    }
  }, [initialItems, unreadCount]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (process.env.NODE_ENV === 'test' && initialItems === undefined && unreadCount === undefined) {
      return;
    }
    void loadNotifications();
  }, [loadNotifications, initialItems, unreadCount]);

  const computedUnread = unreadCount ?? items.filter((n) => n.readAt === null).length;

  const handleMarkRead = async (id: string) => {
    try {
      await apiClient.call('notifications.read', { params: { id } });
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)));
    } catch {
      // Ignore transient mark-read failure in popover
    }
  };

  return (
    <div className={cn('relative', className)}>
      <button
        type="button"
        aria-label={computedUnread > 0 ? `Notifications (${computedUnread} unread)` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadNotifications();
        }}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface-glass)] text-[var(--ink)] transition-colors hover:border-[var(--gold)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
      >
        <Bell className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        {computedUnread > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -right-1 -top-1 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[10px] font-bold text-[var(--on-gold)] tabular-nums"
          >
            {computedUnread > 9 ? '9+' : computedUnread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="In-app notifications"
          className="absolute right-0 top-12 z-50 w-80 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-3 shadow-2xl"
        >
          <div className="mb-2 flex items-center justify-between border-b border-[var(--line)] pb-2">
            <span className="font-display text-sm font-semibold">Notifications</span>
            <Badge variant={computedUnread > 0 ? 'gold' : 'muted'}>{computedUnread} unread</Badge>
          </div>

          {signedOut ? (
            <p className="py-4 text-center text-xs text-[var(--muted)]">
              <Link href="/login" className="text-[var(--gold-ink)] underline" onClick={() => setOpen(false)}>
                Sign in
              </Link>{' '}
              to view live booking notifications.
            </p>
          ) : items.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--muted)]">No notifications yet.</p>
          ) : (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto">
              {items.map((n) => {
                const unread = n.readAt === null;
                return (
                  <li
                    key={n.id}
                    className={cn(
                      'flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
                      unread
                        ? 'border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold)_8%,var(--bg))]'
                        : 'border-[var(--line)] bg-[var(--bg)] opacity-75',
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-[var(--ink)]">{TEMPLATE_LABELS[n.template] ?? n.template}</p>
                      <p className="text-[11px] text-[var(--muted)] tabular-nums">
                        {new Date(n.createdAt).toLocaleString('en-IN')}
                      </p>
                    </div>
                    {unread && (
                      <button
                        type="button"
                        aria-label={`Mark notification ${n.id} as read`}
                        onClick={() => void handleMarkRead(n.id)}
                        className="shrink-0 rounded-full p-1 text-[var(--gold-ink)] hover:bg-[var(--surface-glass)] focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
                      >
                        <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-2 border-t border-[var(--line)] pt-2 text-right">
            <Link
              href="/my-bookings"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-[var(--gold-ink)] hover:underline"
            >
              Open My Bookings →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
