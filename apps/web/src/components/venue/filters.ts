import { VENUE_TYPES, type VenueSummary, type VenueType } from '@sjbit/shared';
import type { VenueAspect } from '@/components/assets/VenuePlaceholder';
import { istToUtcIso } from './availability';

/**
 * Listing filters. GET /venues accepts ONLY type, minCapacity and q (the query schema is strict),
 * so those three go to the server. Amenities filter the loaded venues in the browser (each venue
 * summary carries its amenities). The date filter needs sign-in and uses the availability interface.
 */
export interface VenueFilterState {
  q: string;
  type: VenueType | null;
  minCapacity: number;
  amenities: string[];
  /** YYYY-MM-DD in Asia/Kolkata, or null. */
  date: string | null;
}

export const EMPTY_FILTERS: VenueFilterState = { q: '', type: null, minCapacity: 0, amenities: [], date: null };

export const CAPACITY_STEPS = [0, 50, 100, 250, 500, 1000] as const;

const MAX_AMENITIES = 10;
const MAX_AMENITY_LENGTH = 80;
const MAX_QUERY_LENGTH = 100;

type RawParams = URLSearchParams | Record<string, string | string[] | undefined>;

const valuesOf = (params: RawParams, name: string): string[] => {
  if (params instanceof URLSearchParams) return params.getAll(name);
  const raw = params[name];
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
};

const isVenueType = (value: string): value is VenueType => (VENUE_TYPES as readonly string[]).includes(value);

/** Everything in the address bar is untrusted: unknown or malformed values fall back to "no filter". */
export function parseVenueFilters(params: RawParams): VenueFilterState {
  const q = (valuesOf(params, 'q')[0] ?? '').trim().slice(0, MAX_QUERY_LENGTH);

  const typeRaw = valuesOf(params, 'type')[0] ?? '';
  const type = isVenueType(typeRaw) ? typeRaw : null;

  const capacityRaw = Number(valuesOf(params, 'minCapacity')[0] ?? '');
  const minCapacity = Number.isInteger(capacityRaw) && capacityRaw > 0 && capacityRaw <= 100_000 ? capacityRaw : 0;

  const amenities = [
    ...new Set(
      valuesOf(params, 'amenity')
        .map((a) => a.trim())
        .filter((a) => a.length > 0 && a.length <= MAX_AMENITY_LENGTH),
    ),
  ].slice(0, MAX_AMENITIES);

  const dateRaw = valuesOf(params, 'date')[0] ?? '';
  const date = istToUtcIso(dateRaw, '00:00') ? dateRaw : null;

  return { q, type, minCapacity, amenities, date };
}

/** Only non-default values are written, so a clean list has a clean address. */
export function toSearchParams(filters: VenueFilterState): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.type) params.set('type', filters.type);
  if (filters.minCapacity > 0) params.set('minCapacity', String(filters.minCapacity));
  for (const amenity of filters.amenities) params.append('amenity', amenity);
  if (filters.date) params.set('date', filters.date);
  return params;
}

export interface VenueServerQuery {
  type?: VenueType;
  minCapacity?: number;
  q?: string;
}

/** The subset of filters the API understands. Keys with no value are left out. */
export function toServerQuery(filters: VenueFilterState): VenueServerQuery {
  const query: VenueServerQuery = {};
  if (filters.type) query.type = filters.type;
  if (filters.minCapacity > 0) query.minCapacity = filters.minCapacity;
  const q = filters.q.trim();
  if (q) query.q = q;
  return query;
}

export const serverQueryKey = (filters: VenueFilterState): string => JSON.stringify(toServerQuery(filters));

/** A venue must offer EVERY selected amenity (case-insensitive). */
export function filterByAmenities<T extends Pick<VenueSummary, 'amenities'>>(venues: readonly T[], selected: readonly string[]): T[] {
  if (selected.length === 0) return [...venues];
  const wanted = selected.map((a) => a.toLowerCase());
  return venues.filter((venue) => {
    const have = new Set(venue.amenities.map((a) => a.toLowerCase()));
    return wanted.every((a) => have.has(a));
  });
}

/** Amenity names across the loaded venues, most common first, for the filter chips. */
export function collectAmenities(venues: readonly Pick<VenueSummary, 'amenities'>[], limit = 14): string[] {
  const counts = new Map<string, { label: string; n: number }>();
  for (const venue of venues) {
    for (const amenity of venue.amenities) {
      const key = amenity.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.n += 1;
      else counts.set(key, { label: amenity, n: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((entry) => entry.label);
}

export function countActiveFilters(filters: VenueFilterState): number {
  return (
    (filters.q ? 1 : 0) +
    (filters.type ? 1 : 0) +
    (filters.minCapacity > 0 ? 1 : 0) +
    filters.amenities.length +
    (filters.date ? 1 : 0)
  );
}

const MASONRY_ASPECTS: readonly VenueAspect[] = ['16/9', '4/5', '16/9', '2/1'];

/** Stable per-venue photo shape for the masonry grid (same slug, same shape, however the list is filtered). */
export function cardAspect(slug: string): VenueAspect {
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) hash = (Math.imul(hash, 31) + slug.charCodeAt(i)) >>> 0;
  return MASONRY_ASPECTS[hash % MASONRY_ASPECTS.length] ?? '16/9';
}
