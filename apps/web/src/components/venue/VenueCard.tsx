'use client';

import type { VenueSummary } from '@sjbit/shared';
import { motion, useMotionTemplate, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { VenueImage, type VenueAspect } from '@/components/assets';
import { Badge, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui';
import { useEffectsBudget } from '@/lib/effects';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { formatPaise, VENUE_TYPE_LABEL } from './format';

export interface VenueCardProps {
  venue: VenueSummary;
  href?: string;
  onSelect?: (slug: string) => void;
  /** Live availability for signed-in visitors. Undefined/null hides the pill. */
  isAvailableNow?: boolean | null;
  aspect?: VenueAspect;
  layoutId?: string;
  className?: string;
}

/**
 * S6 - VenueCard with cursor tilt (<= 8 deg, perspective 1000), +/-12px inner image parallax,
 * cursor glare gradient, CSS-keyframe live availability pill (hidden when unknown/signed-out),
 * touch press-scale fallback, and keyboard gold focus ring.
 */
export function VenueCard({
  venue,
  href,
  onSelect,
  isAvailableNow = null,
  aspect = '16/9',
  layoutId,
  className,
}: VenueCardProps) {
  const budget = useEffectsBudget();
  const [finePointer, setFinePointer] = useState(false);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: fine)');
    const sync = () => setFinePointer(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const canTilt = budget !== 'static' && finePointer;
  const target = href ?? `/venues/${venue.slug}`;
  const priceLabel = venue.basePricePaise === 0 ? 'Free / Tariff [CONFIRM]' : formatPaise(venue.basePricePaise);

  const normX = useMotionValue(0);
  const normY = useMotionValue(0);
  const glareX = useMotionValue(50);
  const glareY = useMotionValue(50);

  const rotateX = useSpring(useTransform(normY, [-1, 1], [8, -8]), springs.snappy);
  const rotateY = useSpring(useTransform(normX, [-1, 1], [-8, 8]), springs.snappy);
  const imgX = useSpring(useTransform(normX, [-1, 1], [-12, 12]), springs.gentle);
  const imgY = useSpring(useTransform(normY, [-1, 1], [-12, 12]), springs.gentle);
  const glareBg = useMotionTemplate`radial-gradient(240px circle at ${glareX}% ${glareY}%, color-mix(in srgb, var(--gold) 20%, transparent), transparent 70%)`;

  const handleMove = (e: MouseEvent<HTMLElement>) => {
    if (!canTilt || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    normX.set(Math.max(-1, Math.min(1, px * 2 - 1)));
    normY.set(Math.max(-1, Math.min(1, py * 2 - 1)));
    glareX.set(Math.round(px * 100));
    glareY.set(Math.round(py * 100));
  };

  const handleLeave = () => {
    normX.set(0);
    normY.set(0);
  };

  return (
    <motion.article
      ref={cardRef}
      layoutId={layoutId}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      whileTap={budget === 'static' ? undefined : { scale: 0.985 }}
      style={
        canTilt
          ? {
              transformPerspective: 1000,
              rotateX,
              rotateY,
            }
          : undefined
      }
      className={cn(
        'group stage-surface relative flex flex-col overflow-hidden rounded-[16px] border border-[var(--line)] p-0 transition-shadow duration-300',
        'hover:border-[color-mix(in_srgb,var(--gold)_55%,var(--line))] hover:shadow-[0_14px_40px_-14px_color-mix(in_srgb,var(--gold)_32%,transparent)]',
        'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--gold-ink)]',
        className,
      )}
    >
      {canTilt && (
        <motion.div
          aria-hidden="true"
          style={{ background: glareBg }}
          className="pointer-events-none absolute inset-0 z-20 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        />
      )}

      <div className="relative overflow-hidden">
        <motion.div style={canTilt ? { x: imgX, y: imgY, scale: 1.04 } : undefined}>
          <VenueImage
            src={venue.coverUrl}
            type={venue.type}
            alt={venue.coverAlt ?? venue.name}
            aspect={aspect}
            className="rounded-b-none"
          />
        </motion.div>

        {typeof isAvailableNow === 'boolean' && (
          <div
            data-testid="venue-availability-pill"
            className={cn(
              'absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md',
              isAvailableNow
                ? 'border-[color-mix(in_srgb,var(--emerald)_55%,transparent)] bg-[color-mix(in_srgb,var(--bg)_80%,transparent)] text-[var(--emerald)]'
                : 'border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_80%,transparent)] text-[var(--muted)]',
            )}
          >
            {isAvailableNow && (
              <span className="relative flex h-2 w-2" aria-hidden="true">
                {budget !== 'static' && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#2FBF8F] opacity-75" />
                )}
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#2FBF8F]" />
              </span>
            )}
            <span>{isAvailableNow ? 'Available now' : 'In use now'}</span>
          </div>
        )}
      </div>

      <CardHeader className="p-5 pb-2">
        <div className="flex items-center justify-between gap-2">
          <Badge variant="gold">{VENUE_TYPE_LABEL[venue.type] ?? venue.type}</Badge>
          <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)] tabular-nums">
            <Users className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            {venue.capacity}
          </span>
        </div>
        <CardTitle className="mt-2">{venue.name}</CardTitle>
      </CardHeader>

      <CardContent className="flex flex-wrap gap-1.5 px-5 pb-3">
        {venue.amenities.slice(0, 4).map((item) => (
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
            className="rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--ink)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
          >
            View stage →
          </button>
        ) : (
          <Link
            href={target}
            className="rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--ink)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
          >
            View stage →
          </Link>
        )}
      </CardFooter>
    </motion.article>
  );
}
