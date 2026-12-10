import type { VenueSummary } from '@sjbit/shared';
import { Badge } from '@/components/ui';
import { VenueCard } from '@/components/venue/VenueCard';

const PLACEHOLDER_VENUES: VenueSummary[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    slug: 'main-auditorium',
    name: 'Main Auditorium [PLACEHOLDER]',
    type: 'AUDITORIUM',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Stage Lighting', 'Sound System'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    slug: 'computer-lab-1',
    name: 'Computer Lab 1 [PLACEHOLDER]',
    type: 'LAB',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Workstations', 'Projector'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000103',
    slug: 'open-grounds',
    name: 'Open Grounds [PLACEHOLDER]',
    type: 'OUTDOOR',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Power Hookup', 'Floodlights'],
    basePricePaise: 0,
  },
];

export default function VenuesPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <div className="space-y-2">
        <Badge variant="gold">Phase 1 · Venues Catalog</Badge>
        <h1 className="font-display text-3xl font-semibold">Campus Venues [PLACEHOLDER]</h1>
        <p className="text-sm text-[var(--muted)]">
          Phase 1 wires this catalog to GET /api/v1/venues with search, capacity, and amenity filters.
        </p>
      </div>
      <div className="grid gap-6 md:grid-cols-3">
        {PLACEHOLDER_VENUES.map((v) => (
          <VenueCard key={v.id} venue={v} />
        ))}
      </div>
    </section>
  );
}
