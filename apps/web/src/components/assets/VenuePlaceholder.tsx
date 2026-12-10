'use client';

import type { VenueType } from '@sjbit/shared';
import {
  Building2,
  Dumbbell,
  Monitor,
  Presentation,
  Theater,
  Trees,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';

export type VenueAspect = '4/5' | '16/9' | '2/1';

export const ASPECT_CLASS: Record<VenueAspect, string> = {
  '4/5': 'aspect-[4/5]',
  '16/9': 'aspect-video',
  '2/1': 'aspect-[2/1]',
};

const VENUE_ICON: Record<VenueType, LucideIcon> = {
  AUDITORIUM: Theater,
  SEMINAR_HALL: Presentation,
  SPORTS_HALL: Dumbbell,
  MEETING_ROOM: Users,
  LAB: Monitor,
  OUTDOOR: Trees,
  OTHER: Building2,
};

export interface VenuePlaceholderProps {
  type: VenueType;
  aspect?: VenueAspect;
  alt?: string;
  className?: string;
}

export function VenuePlaceholder({
  type,
  aspect = '16/9',
  alt,
  className,
}: VenuePlaceholderProps) {
  const budget = useEffectsBudget();
  const Icon = VENUE_ICON[type] ?? Building2;

  return (
    <div
      role="img"
      aria-label={alt ?? `${type.toLowerCase().replace('_', ' ')} placeholder`}
      className={cn(
        'relative flex w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] bg-[var(--surface-glass)] p-3 backdrop-blur-md',
        ASPECT_CLASS[aspect],
        className,
      )}
    >
      <div className="relative flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--gold)_48%,transparent)] p-4">
        {budget !== 'static' && (
          <div
            aria-hidden="true"
            className="venue-placeholder-shimmer pointer-events-none absolute inset-0 bg-[linear-gradient(110deg,transparent_25%,color-mix(in_srgb,var(--gold)_14%,transparent)_50%,transparent_75%)]"
          />
        )}
        <Icon className="relative z-10 h-9 w-9 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
        <span className="relative z-10 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-0.5 text-[11px] font-medium text-[var(--muted)]">
          Photo coming soon
        </span>
      </div>
    </div>
  );
}
