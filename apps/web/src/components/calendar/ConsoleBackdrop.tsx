'use client';

import Image from 'next/image';
import { useSiteAsset } from '@/components/assets';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';

export interface ConsoleBackdropProps {
  selectedMinutes: number;
  className?: string;
}

/**
 * S8 - Decorative lighting console backdrop (slot F1 + stage beams brightening with selection duration).
 * Strictly aria-hidden decoration; SlotGrid remains the real interactive control.
 */
export function ConsoleBackdrop({ selectedMinutes, className }: ConsoleBackdropProps) {
  const slotF1 = useSiteAsset('F1');
  const budget = useEffectsBudget();

  // Beam intensity climbs smoothly from idle 0.16 up to 0.92 at 4+ hours
  const intensity = Math.min(0.92, 0.16 + (Math.max(0, selectedMinutes) / 240) * 0.76);
  const animated = budget !== 'static';

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)] bg-[#070B1F]',
        className,
      )}
    >
      {slotF1.entry?.url ? (
        <Image src={slotF1.entry.url} alt="" fill sizes="(max-width: 768px) 100vw, 480px" className="object-cover opacity-25" />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,166,74,0.12),transparent_65%),linear-gradient(180deg,#070B1F_0%,#0F1633_100%)]" />
      )}

      <svg
        viewBox="0 0 320 96"
        aria-hidden="true"
        className={cn('relative z-10 h-20 w-full', animated && 'transition-opacity duration-500')}
        style={{ opacity: intensity }}
      >
        <defs>
          <linearGradient id="stageBeamLeft" x1="0" y1="0" x2="0.4" y2="1">
            <stop offset="0%" stopColor="#F2D58A" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#D4A64A" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="stageBeamRight" x1="1" y1="0" x2="0.6" y2="1">
            <stop offset="0%" stopColor="#2FBF8F" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#2FBF8F" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points="48,4 16,96 140,96" fill="url(#stageBeamLeft)" />
        <polygon points="160,4 90,96 230,96" fill="url(#stageBeamLeft)" />
        <polygon points="272,4 180,96 304,96" fill="url(#stageBeamRight)" />
        <rect x="24" y="84" width="272" height="4" rx="2" fill="#D4A64A" fillOpacity="0.45" />
      </svg>
    </div>
  );
}
