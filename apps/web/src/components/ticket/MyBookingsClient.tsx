'use client';

import type { Booking, EndpointResponse } from '@sjbit/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CalendarClock, Download, FileText, Ticket, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { SiteAsset } from '@/components/assets';
import { formatIstRangeLabel } from '@/components/calendar/calendar-slots';
import { LightRig, StatusChip } from '@/components/status';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Skeleton,
} from '@/components/ui';
import { formatPaise } from '@/components/venue/format';
import { ApiClientError, apiClient, buildEndpointUrl } from '@/lib/api';
import { GoldenTicket } from './GoldenTicket';

export function MyBookingsClient() {
  const queryClient = useQueryClient();
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [accumulated, setAccumulated] = useState<Booking[]>([]);
  const [ticketBooking, setTicketBooking] = useState<Booking | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    booking: Booking;
    preview: EndpointResponse<'bookings.cancelPreview'>;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['bookings', 'mine', cursor ?? 'head'],
    queryFn: () => apiClient.call('bookings.list', { query: { limit: 20, ...(cursor ? { cursor } : {}) } }),
    retry: false,
  });

  const openCancelDialog = async (booking: Booking) => {
    setActionError(null);
    setBusyId(booking.id);
    try {
      const preview = await apiClient.call('bookings.cancelPreview', { params: { id: booking.id } });
      setCancelTarget({ booking, preview });
      setCancelReason('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load cancellation refund policy preview.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget || !cancelReason.trim()) return;
    setActionError(null);
    setBusyId(cancelTarget.booking.id);
    try {
      await apiClient.call('bookings.cancel', {
        params: { id: cancelTarget.booking.id },
        body: { reason: cancelReason.trim() },
      });
      setCancelTarget(null);
      setAccumulated([]);
      await queryClient.invalidateQueries({ queryKey: ['bookings'] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cancellation failed.');
    } finally {
      setBusyId(null);
    }
  };

  if (listQuery.isLoading) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">My Bookings</Badge>
        <h1 className="font-display text-3xl font-semibold">My Bookings &amp; Tickets</h1>
        <Skeleton className="h-56 w-full rounded-[var(--radius-card)]" />
      </section>
    );
  }

  if (listQuery.error instanceof ApiClientError && listQuery.error.status === 401) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Sign-In Required</Badge>
        <Card>
          <CardHeader>
            <CardTitle>Sign in to view your bookings and QR tickets</CardTitle>
          </CardHeader>
          <CardContent>
            <Link href="/login?returnTo=/my-bookings">
              <Button>Sign in with SJBIT Google account</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  const allItems = Array.from(
    new Map([...accumulated, ...(listQuery.data?.items ?? [])].map((b) => [b.id, b])).values(),
  );

  return (
    <section className="stage-container space-y-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Badge variant="gold">Stage History &amp; Passes</Badge>
          <h1 className="font-display text-3xl font-semibold">My Bookings</h1>
        </div>
        <Link href="/book">
          <Button>New Reservation</Button>
        </Link>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_12%,var(--surface))] px-4 py-3 text-sm"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-[var(--crimson)]" strokeWidth={1.5} aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {ticketBooking && (
        <Card className="border-[var(--gold)]">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Stage Pass · {ticketBooking.reference}</CardTitle>
              <CardDescription>{ticketBooking.title}</CardDescription>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setTicketBooking(null)}>
              Close ticket
            </Button>
          </CardHeader>
          <CardContent>
            <GoldenTicket booking={ticketBooking} skipEnvelope />
          </CardContent>
        </Card>
      )}

      {cancelTarget && (
        <Card className="border-[var(--crimson)]">
          <CardHeader>
            <CardTitle>Cancel {cancelTarget.booking.reference}?</CardTitle>
            <CardDescription>{cancelTarget.preview.policyNote}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 sm:grid-cols-2">
              <div>
                <p className="text-xs text-[var(--muted)]">Fee Refund</p>
                <p className="font-semibold text-[var(--gold-ink)] tabular-nums">
                  {formatPaise(cancelTarget.preview.refundPaise)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Deposit Refund</p>
                <p className="font-semibold tabular-nums">{formatPaise(cancelTarget.preview.depositRefundPaise)}</p>
              </div>
            </div>

            {cancelTarget.preview.allowed && (
              <div className="space-y-2">
                <Label htmlFor="cancel-reason-box">Cancellation Reason *</Label>
                <textarea
                  id="cancel-reason-box"
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Why are you cancelling this booking?"
                  className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5 text-sm text-[var(--ink)]"
                />
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
                Keep booking
              </Button>
              {cancelTarget.preview.allowed && (
                <Button
                  type="button"
                  disabled={!cancelReason.trim() || busyId === cancelTarget.booking.id}
                  onClick={() => void confirmCancel()}
                  className="bg-[var(--crimson)] text-white hover:opacity-90"
                >
                  Confirm Cancellation
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {allItems.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No reservations yet</CardTitle>
            <CardDescription>Book your first campus venue to see approval progress and QR passes here.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SiteAsset slot="J6" alt="No bookings yet" className="mx-auto max-w-sm" />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {allItems.map((b) => {
            const isFree = b.pricePaise === 0 && b.depositPaise === 0;
            const canPay = b.status === 'PAYMENT_PENDING';
            const canReschedule =
              b.pricePaise === 0 && (b.status === 'SUBMITTED' || b.status === 'UNDER_REVIEW' || b.status === 'APPROVED');
            const canCancel =
              b.status === 'SUBMITTED' ||
              b.status === 'UNDER_REVIEW' ||
              b.status === 'CHANGES_REQUESTED' ||
              b.status === 'APPROVED' ||
              b.status === 'PAYMENT_PENDING' ||
              b.status === 'CONFIRMED';
            const hasTicket = b.status === 'CONFIRMED' || b.status === 'COMPLETED';

            return (
              <Card key={b.id} className="space-y-4">
                <CardHeader className="pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="gold" className="font-mono">
                        {b.reference}
                      </Badge>
                      <StatusChip status={b.status} />
                    </div>
                    <span className="text-xs font-medium text-[var(--gold-ink)] tabular-nums">
                      {b.pricePaise > 0 ? formatPaise(b.pricePaise) : 'Zero tariff'}
                    </span>
                  </div>
                  <CardTitle className="pt-2 text-xl">{b.title}</CardTitle>
                  <CardDescription className="flex items-center gap-1.5 tabular-nums">
                    <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    {formatIstRangeLabel(b.time.start, b.time.end)}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4">
                  <LightRig status={b.status} isFreeBooking={isFree} />

                  <div className="flex flex-wrap items-center gap-2">
                    {canPay && (
                      <Link href={`/pay?bookingId=${b.id}`}>
                        <Button size="sm">Pay Now</Button>
                      </Link>
                    )}

                    {canReschedule && (
                      <Link href={`/book?reschedule=${b.id}`}>
                        <Button variant="outline" size="sm">
                          Reschedule
                        </Button>
                      </Link>
                    )}

                    {hasTicket && (
                      <>
                        <Button type="button" size="sm" onClick={() => setTicketBooking(b)}>
                          <Ticket className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                          View QR Ticket
                        </Button>
                        <a
                          href={buildEndpointUrl('tickets.pdf', { params: { id: b.id } })}
                          download
                          className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] px-3 text-xs font-medium hover:border-[var(--gold)]"
                        >
                          <Download className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                          Ticket PDF
                        </a>
                        <a
                          href={buildEndpointUrl('tickets.invoice', { params: { id: b.id } })}
                          download
                          className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line)] px-3 text-xs font-medium hover:border-[var(--gold)]"
                        >
                          <FileText className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                          Invoice PDF
                        </a>
                      </>
                    )}

                    {canCancel && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busyId === b.id}
                        onClick={() => void openCancelDialog(b)}
                      >
                        <XCircle className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                        Cancel
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {listQuery.data?.nextCursor && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAccumulated(allItems);
              setCursor(listQuery.data?.nextCursor ?? undefined);
            }}
          >
            Load more bookings
          </Button>
        </div>
      )}
    </section>
  );
}
