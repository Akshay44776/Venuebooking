'use client';

import type { PriceEstimate } from '@sjbit/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Clock, Lock, ShieldAlert, Users } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { SiteAsset } from '@/components/assets';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui';
import { RulesAccordion } from '@/components/venue/RulesAccordion';
import { VenueConstellation } from '@/components/venue/VenueConstellation';
import { VenueGallery } from '@/components/venue/VenueGallery';
import { addDays, istDayWindow, todayIst } from '@/components/venue/availability';
import { formatMinutes, formatPaise, formatWallClock, VENUE_TYPE_LABEL } from '@/components/venue/format';
import { ApiClientError, apiClient } from '@/lib/api';

export function VenueDetailClient({ slug }: { slug: string }) {
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; end: string } | null>(null);

  const venueQuery = useQuery({
    queryKey: ['venue', slug],
    queryFn: () => apiClient.call('venues.get', { params: { slug } }),
    retry: false,
  });

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await apiClient.call('me.get');
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) return null;
        return null;
      }
    },
    retry: false,
  });

  const isSignedIn = Boolean(meQuery.data);
  const venue = venueQuery.data;
  const today = useMemo(() => todayIst(), []);
  const weekWindow = useMemo(() => {
    const startWin = istDayWindow(today, '00:00', '23:59');
    const endWin = istDayWindow(addDays(today, 7), '23:59', '23:59');
    return {
      from: startWin?.from ?? new Date().toISOString(),
      to: endWin?.from ?? new Date(Date.now() + 7 * 86_400_000).toISOString(),
    };
  }, [today]);

  const availabilityQuery = useQuery({
    queryKey: ['availability', venue?.id, weekWindow.from, weekWindow.to],
    enabled: isSignedIn && Boolean(venue?.id),
    retry: false,
    queryFn: async () => {
      if (!venue) return null;
      try {
        return await apiClient.call('availability.get', {
          params: { id: venue.id },
          query: weekWindow,
        });
      } catch {
        return null;
      }
    },
  });

  const pricingQuery = useQuery({
    queryKey: ['pricing-estimate', venue?.id, selectedSlot?.start, selectedSlot?.end],
    enabled: isSignedIn && Boolean(venue?.id) && Boolean(selectedSlot),
    retry: false,
    queryFn: async (): Promise<PriceEstimate | null> => {
      if (!venue || !selectedSlot) return null;
      try {
        return await apiClient.call('pricing.estimate', {
          query: { venueId: venue.id, start: selectedSlot.start, end: selectedSlot.end },
        });
      } catch {
        return null;
      }
    },
  });

  if (venueQuery.isLoading) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="aspect-video w-full rounded-[16px]" />
      </section>
    );
  }

  if (venueQuery.isError || !venue) {
    return (
      <section className="stage-container py-16">
        <Card className="mx-auto max-w-lg space-y-4 text-center">
          <SiteAsset slot="J1" alt="Venue not found" className="mx-auto max-w-xs" />
          <h1 className="font-display text-2xl font-semibold">Venue not found</h1>
          <p className="text-sm text-[var(--muted)]">
            This stage may be inactive or moved. Browse all active SJBIT venues instead.
          </p>
          <Button asChild>
            <Link href="/venues">Back to venues</Link>
          </Button>
        </Card>
      </section>
    );
  }

  const zones = (venue.floorPlan ?? []).map((z, idx) => ({
    id: `${idx}-${z.name}`,
    name: z.name,
    capacity: z.capacity,
    path: z.path,
  }));

  const estimateTotal = pricingQuery.data?.totalPaise ?? venue.basePricePaise;
  const estimateDeposit = pricingQuery.data?.depositPaise ?? venue.depositPaise;

  return (
    <section className="stage-container space-y-8 py-10">
      <div className="space-y-3">
        <Link
          href="/venues"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          Back to all venues
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="gold">{VENUE_TYPE_LABEL[venue.type] ?? venue.type}</Badge>
          <Badge variant="muted" className="tabular-nums">
            <Users className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            Capacity {venue.capacity.toLocaleString('en-IN')}
          </Badge>
          {venue.owningInstitutions.map((inst) => (
            <Badge key={inst} variant="muted">
              {inst}
            </Badge>
          ))}
        </div>

        <h1 className="font-display text-3xl font-semibold sm:text-4xl">{venue.name}</h1>
        {venue.description && (
          <p className="max-w-3xl text-base leading-relaxed text-[var(--muted)]">{venue.description}</p>
        )}
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-7">
          <VenueGallery venueName={venue.name} venueType={venue.type} media={venue.media} />

          {venue.amenities.length > 0 && (
            <Card className="space-y-3">
              <CardHeader className="pb-0">
                <CardTitle>Amenities &amp; Equipment</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {venue.amenities.map((amenity) => (
                  <Badge key={amenity} variant="default">
                    {amenity}
                  </Badge>
                ))}
              </CardContent>
            </Card>
          )}

          <RulesAccordion rules={venue.rules} />

          {zones.length > 0 && <VenueConstellation zones={zones} />}
        </div>

        <aside className="lg:col-span-5">
          <div className="sticky top-24 space-y-5">
            <Card className="space-y-4">
              <CardHeader className="pb-0">
                <CardTitle>Tariff &amp; Schedule</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Base tariff</span>
                  <span className="font-semibold text-[var(--gold-ink)] tabular-nums">
                    {estimateTotal === 0 ? 'Free / Tariff [CONFIRM]' : formatPaise(estimateTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Security deposit</span>
                  <span className="font-medium tabular-nums">
                    {estimateDeposit === 0 ? 'None [CONFIRM]' : formatPaise(estimateDeposit)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Opening hours (IST)</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="h-3.5 w-3.5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                    {formatWallClock(venue.openTime)} – {formatWallClock(venue.closeTime)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Duration limits</span>
                  <span className="tabular-nums">
                    {formatMinutes(venue.minMinutes)} – {formatMinutes(venue.maxMinutes)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Turnover buffer</span>
                  <span className="tabular-nums">{formatMinutes(venue.bufferMinutes)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--muted)]">Advance window</span>
                  <span className="tabular-nums">{venue.advanceDays} days</span>
                </div>
                {venue.depositBeforeApproval && (
                  <p className="flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--muted)]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                    Deposit must be settled before approval review begins.
                  </p>
                )}
              </CardContent>
            </Card>

            {isSignedIn ? (
              <div className="space-y-4">
                <AvailabilityCalendar
                  availability={availabilityQuery.data ?? undefined}
                  selectedDate={today}
                  onSelectSlot={(slot) => setSelectedSlot(slot)}
                />
                <Button asChild size="lg" className="w-full">
                  <Link
                    href={
                      selectedSlot
                        ? `/book?venue=${encodeURIComponent(venue.slug)}&start=${encodeURIComponent(selectedSlot.start)}&end=${encodeURIComponent(selectedSlot.end)}`
                        : `/book?venue=${encodeURIComponent(venue.slug)}`
                    }
                  >
                    Hold slot &amp; continue to book
                  </Link>
                </Button>
              </div>
            ) : (
              <Card className="space-y-4">
                <CardHeader className="pb-0">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                    <CardTitle className="text-lg">Sign in to check availability</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 text-sm text-[var(--muted)]">
                  <p>
                    Live slot calendars, price estimates, and instant 10-minute slot holds are available to signed-in SJBIT students, faculty, and invited approvers.
                  </p>
                  <Button asChild size="lg" className="w-full">
                    <Link href={`/login?returnTo=${encodeURIComponent(`/venues/${venue.slug}`)}`}>
                      Sign in with SJBIT Google account
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
