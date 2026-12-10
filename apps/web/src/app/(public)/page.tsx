'use client';

import type { VenueSummary } from '@sjbit/shared';
import Link from 'next/link';
import { SiteAsset } from '@/components/assets';
import { LightRig, StatusChip } from '@/components/status';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';
import { VenueCard } from '@/components/venue/VenueCard';
import { LineReveal, MagneticButton } from '@/lib/motion';

const SAMPLE_VENUES: VenueSummary[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    slug: 'main-auditorium',
    name: 'Main Auditorium [PLACEHOLDER]',
    type: 'AUDITORIUM',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Stage Lighting', 'Acoustic PA', 'Projector'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    slug: 'cse-seminar-hall',
    name: 'CSE Seminar Hall [PLACEHOLDER]',
    type: 'SEMINAR_HALL',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Dual Screens', 'Podium Mic'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000103',
    slug: 'indoor-sports-hall',
    name: 'Indoor Sports Hall [PLACEHOLDER]',
    type: 'SPORTS_HALL',
    capacity: 100,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Court Lighting', 'Scoreboard'],
    basePricePaise: 0,
  },
];

export default function HomePage() {
  return (
    <div className="space-y-16 py-12">
      <section className="stage-container grid items-center gap-8 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-6">
          <Badge variant="gold">Phase 0 Foundations · Stage Lights</Badge>
          <h1 className="font-display text-4xl font-semibold leading-tight sm:text-5xl">
            <LineReveal>Book SJBIT venues</LineReveal>
            <LineReveal delay={0.08}>with theatrical clarity.</LineReveal>
          </h1>
          <p className="max-w-xl text-base text-[var(--muted)]">
            Discover campus auditoriums, seminar halls, labs, and grounds. Hold slots without double-booking, route faculty and HOD approvals, and confirm with QR tickets.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/venues">
              <MagneticButton type="button">Explore venues</MagneticButton>
            </Link>
            <Button variant="outline" asChild>
              <Link href="/book">Hold a slot</Link>
            </Button>
          </div>
        </div>
        <div className="lg:col-span-6">
          <SiteAsset slot="B1" alt="SJBIT main stage hero poster" priority />
        </div>
      </section>

      <section className="stage-container space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-semibold">Lifecycle LightRig</h2>
            <p className="text-sm text-[var(--muted)]">
              Live stage-lamp progress with 4-lamp free-booking and 5-lamp paid modes.
            </p>
          </div>
          <StatusChip status="APPROVED" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Approval Stage Preview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <LightRig status="APPROVED" />
            <LightRig status="CONFIRMED" isFreeBooking />
          </CardContent>
        </Card>
      </section>

      <section className="stage-container space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl font-semibold">Featured Campus Stages [PLACEHOLDER]</h2>
          <Link href="/venues" className="text-sm font-medium text-[var(--gold-ink)] hover:underline">
            View all venues →
          </Link>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {SAMPLE_VENUES.map((venue) => (
            <VenueCard key={venue.id} venue={venue} />
          ))}
        </div>
      </section>
    </div>
  );
}
