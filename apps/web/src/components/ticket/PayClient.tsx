'use client';

import type { PaymentKind } from '@sjbit/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, CreditCard, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatIstRangeLabel } from '@/components/calendar/calendar-slots';
import { StatusChip } from '@/components/status';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui';
import { formatPaise } from '@/components/venue/format';
import { ApiClientError, apiClient } from '@/lib/api';
import { GoldenTicket } from './GoldenTicket';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open(): void;
      on?(event: string, cb: (res: unknown) => void): void;
    };
  }
}

function ensureRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

const pendingStorageKey = (bookingId: string, kind: PaymentKind) => `sjbit_pay_pending:${bookingId}:${kind}`;

export function PayClient({ bookingId, kind = 'FEE' }: { bookingId: string | null; kind?: PaymentKind }) {
  const [phase, setPhase] = useState<'idle' | 'creating' | 'processing' | 'failed'>(() => {
    if (bookingId && typeof window !== 'undefined') {
      try {
        if (window.sessionStorage.getItem(pendingStorageKey(bookingId, kind))) return 'processing';
      } catch {
        // Ignore storage errors
      }
    }
    return 'idle';
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [orderInfo, setOrderInfo] = useState<{ orderId: string; amountPaise: number; keyId: string } | null>(null);

  const bookingQuery = useQuery({
    queryKey: ['booking', bookingId],
    queryFn: () => apiClient.call('bookings.get', { params: { id: bookingId! } }),
    enabled: Boolean(bookingId),
    refetchInterval: phase === 'processing' ? 2000 : false,
    retry: false,
  });

  useEffect(() => {
    const st = bookingQuery.data?.status;
    if (bookingId && (st === 'CONFIRMED' || st === 'CANCELLED' || st === 'EXPIRED')) {
      try {
        window.sessionStorage.removeItem(pendingStorageKey(bookingId, kind));
      } catch {
        // Ignore storage errors
      }
      if (phase === 'processing') setPhase('idle');
    }
  }, [bookingId, kind, bookingQuery.data?.status, phase]);

  if (!bookingId) {
    return (
      <section className="stage-container space-y-4 py-12">
        <Badge variant="gold">Checkout</Badge>
        <Card>
          <CardHeader>
            <CardTitle>No booking selected for payment</CardTitle>
            <CardDescription>Open My Bookings and choose a booking awaiting payment.</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/my-bookings">
              <Button>Go to My Bookings</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (bookingQuery.isLoading) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Razorpay Checkout</Badge>
        <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
      </section>
    );
  }

  if (bookingQuery.error instanceof ApiClientError && bookingQuery.error.status === 401) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Sign-In Required</Badge>
        <Card>
          <CardHeader>
            <CardTitle>Sign in to pay for your booking</CardTitle>
          </CardHeader>
          <CardContent>
            <Link href={`/login?returnTo=${encodeURIComponent(`/pay?bookingId=${bookingId}&kind=${kind}`)}`}>
              <Button>Sign in with SJBIT Google account</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  const booking = bookingQuery.data;
  if (!booking) {
    return (
      <section className="stage-container space-y-4 py-12">
        <Badge variant="gold">Payment Unavailable</Badge>
        <Card>
          <CardHeader>
            <CardTitle>Booking could not be loaded</CardTitle>
            <CardDescription>Confirm you signed in with the account that created this booking.</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/my-bookings">
              <Button variant="outline">Back to My Bookings</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (booking.status === 'CONFIRMED') {
    return (
      <section className="stage-container space-y-6 py-10">
        <div className="flex items-center gap-2 text-emerald-400">
          <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          <span className="font-display text-lg font-semibold">Payment confirmed &amp; stage pass issued</span>
        </div>
        <GoldenTicket booking={booking} />
      </section>
    );
  }

  const startRazorpayCheckout = async () => {
    setErrorMsg(null);
    setPhase('creating');
    try {
      const order = await apiClient.call('payments.order', {
        body: { bookingId: booking.id, kind },
      });
      setOrderInfo({ orderId: order.orderId, amountPaise: order.amountPaise, keyId: order.keyId });

      const loaded = await ensureRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setPhase('failed');
        setErrorMsg('Razorpay Checkout script failed to load. Check network/ad-blocker and try again.');
        return;
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'SJBIT Venue Stage',
        description: `${kind} · ${booking.reference}`,
        order_id: order.orderId,
        modal: {
          ondismiss: () => {
            setPhase('idle');
            setErrorMsg('Checkout closed before completing payment.');
          },
        },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          setPhase('processing');
          try {
            await apiClient.call('payments.verify', {
              body: {
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              },
            });
            try {
              window.sessionStorage.setItem(pendingStorageKey(booking.id, kind), resp.razorpay_order_id);
            } catch {
              // Ignore storage errors
            }
            await bookingQuery.refetch();
          } catch (err) {
            setPhase('failed');
            setErrorMsg(err instanceof Error ? err.message : 'Payment signature verification failed.');
          }
        },
      });
      rzp.open();
      setPhase('idle');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not initiate payment order.';
      if (/already authorized|already captured|already settled/i.test(msg)) {
        try {
          window.sessionStorage.setItem(pendingStorageKey(booking.id, kind), 'pending');
        } catch {
          // Ignore storage errors
        }
        setErrorMsg(null);
        setPhase('processing');
        void bookingQuery.refetch();
        return;
      }
      setPhase('failed');
      setErrorMsg(msg);
    }
  };

  return (
    <section className="stage-container space-y-6 py-10">
      <div className="space-y-1">
        <Badge variant="gold">Razorpay Secure Checkout</Badge>
        <h1 className="font-display text-3xl font-semibold">{booking.title}</h1>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Booking {booking.reference}</CardTitle>
            <StatusChip status={booking.status} />
          </div>
          <CardDescription>{formatIstRangeLabel(booking.time.start, booking.time.end)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs text-[var(--muted)]">Venue Fee</p>
              <p className="text-lg font-semibold text-[var(--gold-ink)] tabular-nums">
                {formatPaise(booking.pricePaise)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--muted)]">Security Deposit</p>
              <p className="text-lg font-semibold tabular-nums">{formatPaise(booking.depositPaise)}</p>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_12%,var(--surface))] px-4 py-2.5 text-sm"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-[var(--crimson)]" strokeWidth={1.5} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {phase === 'processing' && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface))] px-4 py-3 text-sm"
            >
              <Loader2 className="h-4 w-4 animate-spin text-[var(--gold-ink)]" aria-hidden="true" />
              <span>Payment received — waiting for server webhook confirmation before issuing your QR ticket...</span>
            </div>
          )}

          {orderInfo && phase !== 'processing' && (
            <p className="text-xs text-[var(--muted)] tabular-nums">
              Active order {orderInfo.orderId} · {formatPaise(orderInfo.amountPaise)}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {phase !== 'processing' && (
              <Button
                type="button"
                size="lg"
                disabled={phase === 'creating'}
                onClick={() => void startRazorpayCheckout()}
              >
                <CreditCard className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                {phase === 'creating' ? 'Preparing order...' : `Pay ${kind === 'DEPOSIT' ? 'Deposit' : 'Venue Fee'}`}
              </Button>
            )}
            <Link href="/my-bookings">
              <Button type="button" variant="outline">
                Back to My Bookings
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
