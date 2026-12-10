'use client';

import {
  VENUE_TYPES,
  type AvailabilityResponse,
  type VenueSummary,
  type VenueType,
} from '@sjbit/shared';
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { CalendarDays, Filter, Lock, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { SiteAsset } from '@/components/assets';
import { Badge, Button, Card, Input, Label, Skeleton } from '@/components/ui';
import { ApiClientError, apiClient } from '@/lib/api';
import { useEffectsBudget } from '@/lib/effects';
import { stageEase } from '@/lib/motion';
import { cn } from '@/lib/utils';
import {
  BROWSE_DAY_CLOSE_IST,
  BROWSE_DAY_OPEN_IST,
  BROWSE_MIN_FREE_MINUTES,
  hasFreeWindow,
  isFreeAt,
  istDayWindow,
  nowWindow,
  todayIst,
} from './availability';
import {
  CAPACITY_STEPS,
  cardAspect,
  collectAmenities,
  countActiveFilters,
  EMPTY_FILTERS,
  filterByAmenities,
  parseVenueFilters,
  serverQueryKey,
  toSearchParams,
  toServerQuery,
  type VenueFilterState,
} from './filters';
import { VENUE_TYPE_LABEL } from './format';
import { VenueCard } from './VenueCard';

export interface VenuesBrowserProps {
  initialFilters?: VenueFilterState;
  initialVenues?: VenueSummary[];
}

export function VenuesBrowser({
  initialFilters = EMPTY_FILTERS,
  initialVenues,
}: VenuesBrowserProps) {
  const router = useRouter();
  const budget = useEffectsBudget();
  const [filters, setFilters] = useState<VenueFilterState>(initialFilters);
  const [searchDraft, setSearchDraft] = useState(initialFilters.q);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Sync URL query string whenever filters change.
  useEffect(() => {
    const next = toSearchParams(filters).toString();
    const current = typeof window !== 'undefined' ? window.location.search.replace(/^\?/, '') : '';
    if (next !== current) {
      router.replace(next ? `/venues?${next}` : '/venues', { scroll: false });
    }
  }, [filters, router]);

  // Debounce text search slightly so typing feels crisp without spamming the API.
  useEffect(() => {
    const id = setTimeout(() => {
      setFilters((prev) => (prev.q === searchDraft.trim() ? prev : { ...prev, q: searchDraft.trim() }));
    }, 200);
    return () => clearTimeout(id);
  }, [searchDraft]);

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

  const serverQuery = useMemo(() => toServerQuery(filters), [filters]);
  const venuesQuery = useInfiniteQuery({
    queryKey: ['venues', serverQueryKey(filters)],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.call('venues.list', {
        query: {
          ...serverQuery,
          limit: 24,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialData:
      initialVenues && serverQueryKey(filters) === '{}'
        ? { pages: [{ items: initialVenues, nextCursor: null }], pageParams: [undefined] }
        : undefined,
  });

  const allLoaded = useMemo(
    () => venuesQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [venuesQuery.data],
  );

  const availableAmenities = useMemo(() => collectAmenities(allLoaded), [allLoaded]);

  // Availability lookup only runs when signed in; 501 (Phase 2 not merged) yields null safely.
  const activeWindow = useMemo(() => {
    if (filters.date) {
      return istDayWindow(filters.date, BROWSE_DAY_OPEN_IST, BROWSE_DAY_CLOSE_IST) ?? nowWindow();
    }
    return nowWindow();
  }, [filters.date]);

  const availabilityQueries = useQueries({
    queries: allLoaded.map((venue) => ({
      queryKey: ['availability', venue.id, activeWindow.from, activeWindow.to],
      enabled: isSignedIn,
      retry: false,
      queryFn: async (): Promise<AvailabilityResponse | null> => {
        try {
          return await apiClient.call('availability.get', {
            params: { id: venue.id },
            query: { from: activeWindow.from, to: activeWindow.to },
          });
        } catch {
          return null;
        }
      },
    })),
  });

  const availabilityByVenueId = useMemo(() => {
    const map = new Map<string, AvailabilityResponse | null>();
    allLoaded.forEach((venue, idx) => {
      map.set(venue.id, availabilityQueries[idx]?.data ?? null);
    });
    return map;
  }, [allLoaded, availabilityQueries]);

  const visibleVenues = useMemo(() => {
    let list = filterByAmenities(allLoaded, filters.amenities);
    if (isSignedIn && filters.date) {
      const dayWin = istDayWindow(filters.date, BROWSE_DAY_OPEN_IST, BROWSE_DAY_CLOSE_IST);
      if (dayWin) {
        list = list.filter((venue) => {
          const avail = availabilityByVenueId.get(venue.id);
          if (!avail) return true; // Phase 2 stub active -> keep visible rather than hiding everything
          return hasFreeWindow(avail.busy, avail.bufferMinutes, dayWin.from, dayWin.to, BROWSE_MIN_FREE_MINUTES);
        });
      }
    }
    return list;
  }, [allLoaded, filters.amenities, filters.date, isSignedIn, availabilityByVenueId]);

  const activeCount = countActiveFilters(filters);

  const toggleAmenity = (amenity: string) => {
    setFilters((prev) => {
      const exists = prev.amenities.includes(amenity);
      return {
        ...prev,
        amenities: exists
          ? prev.amenities.filter((a) => a !== amenity)
          : [...prev.amenities, amenity],
      };
    });
  };

  const resetFilters = () => {
    setSearchDraft('');
    setFilters(EMPTY_FILTERS);
  };

  const filterControls = (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-12">
        <div className="relative md:col-span-5">
          <Label htmlFor="venue-search" className="sr-only">
            Search venues
          </Label>
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <Input
            id="venue-search"
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Search by hall name, amenities, or event use..."
            className="pl-10"
          />
        </div>

        <div className="md:col-span-3">
          <Label htmlFor="venue-min-capacity" className="sr-only">
            Minimum capacity
          </Label>
          <select
            id="venue-min-capacity"
            value={filters.minCapacity}
            onChange={(e) => setFilters((prev) => ({ ...prev, minCapacity: Number(e.target.value) }))}
            className="flex h-10 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--gold-ink)]"
          >
            {CAPACITY_STEPS.map((cap) => (
              <option key={cap} value={cap}>
                {cap === 0 ? 'Any capacity' : `${cap}+ seats`}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4">
          {isSignedIn ? (
            <div className="flex items-center gap-2">
              <Label htmlFor="venue-date" className="sr-only">
                Filter by date (Asia/Kolkata)
              </Label>
              <CalendarDays className="h-4 w-4 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
              <Input
                id="venue-date"
                type="date"
                min={todayIst()}
                value={filters.date ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, date: e.target.value || null }))
                }
              />
            </div>
          ) : (
            <div className="flex h-10 items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-glass)] px-3 text-xs text-[var(--muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                <span>Sign in for date filter &amp; live status</span>
              </span>
              <Link
                href="/login?returnTo=/venues"
                className="shrink-0 font-semibold text-[var(--gold-ink)] hover:underline"
              >
                Sign in
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Venue type pills */}
      <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
        <legend className="sr-only">Venue type</legend>
        <button
          type="button"
          onClick={() => setFilters((prev) => ({ ...prev, type: null }))}
          aria-pressed={filters.type === null}
          className={cn(
            'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
            filters.type === null
              ? 'border-[var(--gold)] bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)] font-semibold'
              : 'border-[var(--line)] bg-[var(--surface-glass)] text-[var(--ink)] hover:border-[var(--gold)]',
          )}
        >
          All types
        </button>
        {VENUE_TYPES.map((type: VenueType) => {
          const active = filters.type === type;
          return (
            <button
              key={type}
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, type: active ? null : type }))}
              aria-pressed={active}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                active
                  ? 'border-[var(--gold)] bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)] font-semibold'
                  : 'border-[var(--line)] bg-[var(--surface-glass)] text-[var(--ink)] hover:border-[var(--gold)]',
              )}
            >
              {VENUE_TYPE_LABEL[type]}
            </button>
          );
        })}
      </fieldset>

      {/* Amenity chips */}
      {availableAmenities.length > 0 && (
        <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
          <legend className="sr-only">Amenities</legend>
          {availableAmenities.map((amenity) => {
            const active = filters.amenities.includes(amenity);
            return (
              <button
                key={amenity}
                type="button"
                onClick={() => toggleAmenity(amenity)}
                aria-pressed={active}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  active
                    ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_18%,transparent)] text-[var(--gold-ink)]'
                    : 'border-[var(--line)] text-[var(--muted)] hover:border-[var(--gold)] hover:text-[var(--ink)]',
                )}
              >
                {amenity}
              </button>
            );
          })}
        </fieldset>
      )}

      {activeCount > 0 && (
        <div className="flex items-center justify-between text-xs text-[var(--muted)]">
          <span className="tabular-nums">{activeCount} active filter{activeCount === 1 ? '' : 's'}</span>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 font-medium text-[var(--gold-ink)] hover:underline"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            Clear all filters
          </button>
        </div>
      )}
    </div>
  );

  return (
    <section className="stage-container space-y-8 py-10">
      <header className="space-y-3">
        <Badge variant="gold">SJBIT Campus Stages</Badge>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-3xl font-semibold sm:text-4xl">Explore Venues</h1>
            <p className="max-w-2xl text-sm text-[var(--muted)]">
              Filter by stage type, seating capacity, or facilities. Capacities and placeholder tariffs marked [CONFIRM] await SJBIT verification.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={mobileFiltersOpen}
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className="md:hidden"
          >
            <Filter className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            Filters {activeCount > 0 ? `(${activeCount})` : ''}
          </Button>
        </div>
      </header>

      <Card className={cn('p-5', !mobileFiltersOpen && 'hidden md:block')}>
        <AnimatePresence initial={false}>
          <motion.div
            initial={budget === 'static' ? false : { opacity: 0.9 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2, ease: stageEase }}
          >
            {filterControls}
          </motion.div>
        </AnimatePresence>
      </Card>

      {venuesQuery.isLoading ? (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {['sk-1', 'sk-2', 'sk-3', 'sk-4', 'sk-5', 'sk-6'].map((id) => (
            <Skeleton key={id} className="h-80 w-full rounded-[16px]" />
          ))}
        </div>
      ) : venuesQuery.isError ? (
        <Card className="space-y-3 text-center">
          <p className="font-display text-lg font-semibold">Could not load venues right now</p>
          <p className="text-sm text-[var(--muted)]">Check that the API server is running and try again.</p>
          <Button type="button" onClick={() => venuesQuery.refetch()}>
            Retry
          </Button>
        </Card>
      ) : visibleVenues.length === 0 ? (
        <Card className="mx-auto max-w-lg space-y-4 text-center">
          <SiteAsset slot="J2" alt="No matching venues" className="mx-auto max-w-xs" />
          <h2 className="font-display text-xl font-semibold">No venues match these filters</h2>
          <p className="text-sm text-[var(--muted)]">
            Try loosening the capacity or amenity filters to see more SJBIT venues.
          </p>
          {activeCount > 0 && (
            <Button type="button" variant="outline" onClick={resetFilters}>
              Clear filters
            </Button>
          )}
        </Card>
      ) : (
        <>
          <LayoutGroup>
            <div className="columns-1 gap-6 space-y-6 md:columns-2 lg:columns-3">
              {visibleVenues.map((venue) => {
                const avail = isSignedIn ? availabilityByVenueId.get(venue.id) : null;
                const isAvailableNow =
                  isSignedIn && avail
                    ? isFreeAt(avail.busy, avail.bufferMinutes, new Date())
                    : null;

                return (
                  <div key={venue.id} className="break-inside-avoid">
                    <VenueCard
                      venue={venue}
                      aspect={cardAspect(venue.slug)}
                      isAvailableNow={isAvailableNow}
                      layoutId={`venue-card-${venue.slug}`}
                    />
                  </div>
                );
              })}
            </div>
          </LayoutGroup>

          {venuesQuery.hasNextPage && (
            <div className="flex justify-center pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => venuesQuery.fetchNextPage()}
                disabled={venuesQuery.isFetchingNextPage}
              >
                {venuesQuery.isFetchingNextPage ? 'Loading more...' : 'Load more venues'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export { parseVenueFilters };
