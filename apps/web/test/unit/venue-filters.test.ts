import { VENUE_TYPES, type VenueSummary } from '@sjbit/shared';
import { describe, expect, it } from 'vitest';
import {
  CAPACITY_STEPS,
  EMPTY_FILTERS,
  cardAspect,
  collectAmenities,
  countActiveFilters,
  filterByAmenities,
  parseVenueFilters,
  serverQueryKey,
  toSearchParams,
  toServerQuery,
  type VenueFilterState,
} from '@/components/venue/filters';

const venue = (slug: string, amenities: string[]): VenueSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug,
  name: slug,
  type: 'AUDITORIUM',
  capacity: 100,
  coverUrl: null,
  coverAlt: null,
  amenities,
  basePricePaise: 0,
});

describe('parseVenueFilters (the address bar is untrusted)', () => {
  it('returns the empty state for no parameters', () => {
    expect(parseVenueFilters({})).toEqual(EMPTY_FILTERS);
    expect(parseVenueFilters(new URLSearchParams(''))).toEqual(EMPTY_FILTERS);
  });

  it('reads valid values from an object and from URLSearchParams', () => {
    const expected: VenueFilterState = {
      q: 'hall',
      type: 'SEMINAR_HALL',
      minCapacity: 100,
      amenities: ['Projector', 'Wi-Fi'],
      date: '2026-12-12',
    };
    expect(
      parseVenueFilters({ q: 'hall', type: 'SEMINAR_HALL', minCapacity: '100', amenity: ['Projector', 'Wi-Fi'], date: '2026-12-12' }),
    ).toEqual(expected);
    expect(
      parseVenueFilters(new URLSearchParams('q=hall&type=SEMINAR_HALL&minCapacity=100&amenity=Projector&amenity=Wi-Fi&date=2026-12-12')),
    ).toEqual(expected);
  });

  it('drops anything invalid instead of passing it on', () => {
    const parsed = parseVenueFilters({
      type: 'CASTLE',
      minCapacity: '-5',
      date: '2026-02-31',
    });
    expect(parsed.type).toBeNull();
    expect(parsed.minCapacity).toBe(0);
    expect(parsed.date).toBeNull();
    expect(parseVenueFilters({ minCapacity: '12.5' }).minCapacity).toBe(0);
    expect(parseVenueFilters({ minCapacity: 'abc' }).minCapacity).toBe(0);
    expect(parseVenueFilters({ minCapacity: '999999999' }).minCapacity).toBe(0);
  });

  it('trims and truncates the search text, de-duplicates and caps amenities', () => {
    expect(parseVenueFilters({ q: '  stage  ' }).q).toBe('stage');
    expect(parseVenueFilters({ q: 'x'.repeat(500) }).q).toHaveLength(100);
    const many = Array.from({ length: 25 }, (_, i) => `a${i}`);
    expect(parseVenueFilters({ amenity: many }).amenities).toHaveLength(10);
    expect(parseVenueFilters({ amenity: ['Projector', 'Projector', ' ', 'x'.repeat(81)] }).amenities).toEqual(['Projector']);
  });

  it('accepts every venue type the API knows', () => {
    for (const type of VENUE_TYPES) expect(parseVenueFilters({ type }).type).toBe(type);
  });
});

describe('toSearchParams / toServerQuery', () => {
  it('writes only non-default values and round-trips', () => {
    expect(toSearchParams(EMPTY_FILTERS).toString()).toBe('');
    const filters: VenueFilterState = { q: 'a b', type: 'LAB', minCapacity: 50, amenities: ['Projector', 'AC'], date: '2026-12-12' };
    expect(parseVenueFilters(toSearchParams(filters))).toEqual(filters);
  });

  it('sends the server only type, minCapacity and q (the list query schema is strict)', () => {
    const filters: VenueFilterState = { q: ' hall ', type: 'LAB', minCapacity: 50, amenities: ['AC'], date: '2026-12-12' };
    expect(toServerQuery(filters)).toEqual({ type: 'LAB', minCapacity: 50, q: 'hall' });
    expect(Object.keys(toServerQuery(filters)).sort()).toEqual(['minCapacity', 'q', 'type']);
    expect(toServerQuery(EMPTY_FILTERS)).toEqual({});
  });

  it('has a stable cache key that ignores client-only filters', () => {
    const a: VenueFilterState = { ...EMPTY_FILTERS, type: 'LAB', amenities: ['AC'], date: '2026-12-12' };
    const b: VenueFilterState = { ...EMPTY_FILTERS, type: 'LAB' };
    expect(serverQueryKey(a)).toBe(serverQueryKey(b));
    expect(serverQueryKey({ ...b, minCapacity: 100 })).not.toBe(serverQueryKey(b));
  });
});

describe('amenities', () => {
  const venues = [venue('a', ['Projector', 'Wi-Fi']), venue('b', ['projector']), venue('c', [])];

  it('requires every selected amenity, ignoring case', () => {
    expect(filterByAmenities(venues, []).map((v) => v.slug)).toEqual(['a', 'b', 'c']);
    expect(filterByAmenities(venues, ['PROJECTOR']).map((v) => v.slug)).toEqual(['a', 'b']);
    expect(filterByAmenities(venues, ['Projector', 'wi-fi']).map((v) => v.slug)).toEqual(['a']);
    expect(filterByAmenities(venues, ['Stage'])).toEqual([]);
  });

  it('lists the most common amenities first, merging different capitalisation', () => {
    expect(collectAmenities(venues)).toEqual(['Projector', 'Wi-Fi']);
    expect(collectAmenities(venues, 1)).toEqual(['Projector']);
    expect(collectAmenities([])).toEqual([]);
  });
});

describe('misc', () => {
  it('counts active filters', () => {
    expect(countActiveFilters(EMPTY_FILTERS)).toBe(0);
    expect(countActiveFilters({ q: 'x', type: 'LAB', minCapacity: 50, amenities: ['a', 'b'], date: '2026-12-12' })).toBe(6);
  });

  it('gives each venue a stable photo shape', () => {
    const shapes = new Set(['main-auditorium', 'computer-lab-1', 'open-grounds', 'seminar-hall', 'board-room'].map(cardAspect));
    for (const shape of shapes) expect(['16/9', '4/5', '2/1']).toContain(shape);
    expect(cardAspect('main-auditorium')).toBe(cardAspect('main-auditorium'));
  });

  it('offers capacity steps that start at "any"', () => {
    expect(CAPACITY_STEPS[0]).toBe(0);
    expect([...CAPACITY_STEPS]).toEqual([...CAPACITY_STEPS].sort((a, b) => a - b));
  });
});
