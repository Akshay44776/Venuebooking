'use client';

import type { VenueSummary } from '@sjbit/shared';
import { Users } from 'lucide-react';
import Link from 'next/link';
import { VenueImage } from '@/components/assets';
import { Badge, Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';

export interface VenueCardProps {
  venue: VenueSummary;
  href?: string;
  onSelect?: (slug: string) => void;
  className?: string;
}

/** Phase 0 placeholder with final prop types; Phase 1 owns venue details & filtering. */
export function VenueCard({ venue, href, onSelect, className }: VenueCardProps) {
  const target = href ?? `/venues/${venue.slug}`;
  const priceLabel =
    venue.basePricePaise === 0
      ? 'Free / Tariff [CONFIRM]'
      : `₹${(venue.basePricePaise / 100).toLocaleString('en-IN')}`;

  return (
    <Card className={cn('flex flex-col overflow-hidden p-0', className)}>
      <VenueImage
        src={venue.coverUrl}
        type={venue.type}
        alt={venue.coverAlt ?? venue.name}
        aspect="16/9"
        className="rounded-b-none"
      />
      <CardHeader className="p-5 pb-2">
        <div className="flex items-center justify-between gap-2">
          <Badge variant="gold">{venue.type.replace('_', ' ')}</Badge>
          <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)] tabular-nums">
            <Users className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            {venue.capacity}
          </span>
        </div>
        <CardTitle className="mt-2">{venue.name}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-1.5 px-5 pb-3">
        {venue.amenities.slice(0, 3).map((item) => (
          <Badge key={item} variant="muted">
            {item}
          </Badge>
        ))}
      </CardContent>
      <CardFooter className="mt-auto border-t border-[var(--line)] px-5 py-3.5 text-sm">
        <span className="font-medium text-[var(--gold-ink)] tabular-nums">{priceLabel}</span>
        {onSelect ? (
          <button
            type="button"
            onClick={() => onSelect(venue.slug)}
            className="text-xs font-semibold text-[var(--ink)] underline-offset-4 hover:underline"
          >
            View stage →
          </button>
        ) : (
          <Link href={target} className="text-xs font-semibold text-[var(--ink)] underline-offset-4 hover:underline">
            View stage →
          </Link>
        )}
      </CardFooter>
    </Card>
  );
}
