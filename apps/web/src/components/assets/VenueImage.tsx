'use client';

import { VENUE_TYPE_PLACEHOLDER_SLOT, type SlotId, type VenueType } from '@sjbit/shared';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import { useSiteAsset } from './SiteAssetProvider';
import { ASPECT_CLASS, VenuePlaceholder, type VenueAspect } from './VenuePlaceholder';

export interface VenueImageProps {
  src?: string | null;
  type: VenueType;
  alt: string;
  aspect?: VenueAspect;
  sizes?: string;
  priority?: boolean;
  className?: string;
}

export function VenueImage({
  src,
  type,
  alt,
  aspect = '16/9',
  sizes = '(max-width: 768px) 100vw, 33vw',
  priority = false,
  className,
}: VenueImageProps) {
  const placeholderSlot = VENUE_TYPE_PLACEHOLDER_SLOT[type] as SlotId;
  const { entry } = useSiteAsset(placeholderSlot);

  // 1. Real venue photo
  if (src) {
    return (
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-[var(--radius-card)] bg-[var(--surface)]',
          ASPECT_CLASS[aspect],
          className,
        )}
      >
        <Image src={src} alt={alt} fill sizes={sizes} priority={priority} className="object-cover" />
      </div>
    );
  }

  // 2. Uploaded J5 diorama slot from manifest
  if (entry?.url) {
    return (
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-[var(--radius-card)] bg-[var(--surface)]',
          ASPECT_CLASS[aspect],
          className,
        )}
      >
        <Image src={entry.url} alt={alt} fill sizes={sizes} priority={priority} className="object-cover" />
        <span className="absolute bottom-3 left-3 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-0.5 text-[11px] font-medium text-[var(--muted)]">
          Photo coming soon
        </span>
      </div>
    );
  }

  // 3. Pure CSS frame fallback
  return <VenuePlaceholder type={type} aspect={aspect} alt={alt} className={className} />;
}
