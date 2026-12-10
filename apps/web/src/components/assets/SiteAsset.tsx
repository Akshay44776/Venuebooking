'use client';

import type { SlotFallback, SlotId } from '@sjbit/shared';
import { Sparkles } from 'lucide-react';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';
import { useSiteAsset } from './SiteAssetProvider';

export interface SiteAssetProps {
  slot: SlotId;
  alt?: string;
  className?: string;
  priority?: boolean;
  sizes?: string;
  decorative?: boolean;
  children?: ReactNode;
}

const FALLBACK_STYLES: Record<SlotFallback, string> = {
  gradient:
    'bg-[radial-gradient(120%_80%_at_50%_0%,color-mix(in_srgb,var(--gold)_18%,transparent),transparent_65%),linear-gradient(160deg,var(--surface),var(--bg))]',
  frame:
    'bg-[var(--surface-glass)] border border-dashed border-[color-mix(in_srgb,var(--gold)_42%,transparent)]',
  beam:
    'bg-[conic-gradient(from_180deg_at_50%_0%,transparent_150deg,color-mix(in_srgb,var(--gold)_22%,transparent)_180deg,transparent_210deg)]',
  texture:
    'bg-[radial-gradient(circle_at_1px_1px,color-mix(in_srgb,var(--gold)_18%,transparent)_1px,transparent_0)] [background-size:16px_16px]',
  icon: 'bg-[var(--surface-glass)] border border-[var(--line)]',
  none: 'bg-transparent',
};

export function SiteAsset({
  slot,
  alt,
  className,
  priority = false,
  sizes = '100vw',
  decorative = false,
  children,
}: SiteAssetProps) {
  const { def, entry } = useSiteAsset(slot);
  const budget = useEffectsBudget();
  const label = alt ?? def.label;

  return (
    <div
      data-slot={slot}
      aria-hidden={decorative || undefined}
      style={{ aspectRatio: def.aspect }}
      className={cn(
        'relative w-full overflow-hidden rounded-[var(--radius-card)]',
        !entry && FALLBACK_STYLES[def.fallback],
        className,
      )}
    >
      {entry ? (
        def.type === 'video' && budget === 'full' ? (
          <video
            src={entry.url}
            autoPlay
            loop
            muted
            playsInline
            aria-label={decorative ? undefined : label}
            className="h-full w-full object-cover"
          />
        ) : def.type === 'image' ? (
          <Image
            src={entry.url}
            alt={decorative ? '' : label}
            fill
            priority={priority}
            sizes={sizes}
            className="object-cover"
          />
        ) : decorative ? (
          <div aria-hidden="true" className={cn('h-full w-full', FALLBACK_STYLES[def.fallback])} />
        ) : (
          <div
            role="img"
            aria-label={label}
            className={cn('h-full w-full', FALLBACK_STYLES[def.fallback])}
          />
        )
      ) : (
        def.fallback !== 'none' && (
          <div className="flex h-full w-full items-center justify-center p-4 text-center">
            {def.fallback === 'icon' || def.fallback === 'frame' ? (
              <div className="flex flex-col items-center gap-2 text-[var(--muted)]">
                <Sparkles className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                {!decorative && <span className="text-xs font-medium">{label}</span>}
              </div>
            ) : null}
          </div>
        )
      )}
      {children}
    </div>
  );
}
