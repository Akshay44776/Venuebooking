'use client';

import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSiteAsset } from '@/components/assets';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';

export interface HoldTimerProps {
  expiresAt: string;
  /** Server Date timestamp in ms at hold creation to compensate for client clock skew. */
  serverTimeMs?: number;
  onExpire?: () => void;
  className?: string;
}

const TOTAL_HOLD_SECONDS = 600;
const RADIUS = 36;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const ANNOUNCE_THRESHOLDS = [300, 60, 30, 10] as const;

function formatMmSs(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = String(Math.floor(clamped / 60)).padStart(2, '0');
  const s = String(clamped % 60).padStart(2, '0');
  return `${m}:${s}`;
}

/**
 * S9 - HoldTimer (the dimmer).
 * 10-minute SVG ring driven strictly from server-calibrated expiresAt, fading the F2 stage lamp
 * proportionally, pulsing crimson in the final 60s (unless reduced motion), and announcing at
 * 5:00, 1:00, 0:30, 0:10, and expiry.
 */
export function HoldTimer({ expiresAt, serverTimeMs, onExpire, className }: HoldTimerProps) {
  const budget = useEffectsBudget();
  const lampOn = useSiteAsset('F2-on');
  const lampOff = useSiteAsset('F2-off');

  const clockOffsetRef = useRef<number>(
    serverTimeMs !== undefined && Number.isFinite(serverTimeMs) ? serverTimeMs - Date.now() : 0,
  );
  useEffect(() => {
    if (serverTimeMs !== undefined && Number.isFinite(serverTimeMs)) {
      clockOffsetRef.current = serverTimeMs - Date.now();
    }
  }, [serverTimeMs]);

  const expiresMs = useMemo(() => Date.parse(expiresAt), [expiresAt]);

  const [remainingMs, setRemainingMs] = useState<number>(() =>
    Math.max(0, expiresMs - (Date.now() + clockOffsetRef.current)),
  );
  const [liveText, setLiveText] = useState<string>('');
  const announcedRef = useRef<Set<number>>(new Set());
  const expiredFiredRef = useRef<boolean>(false);

  useEffect(() => {
    const computeRemainingMs = () => Math.max(0, expiresMs - (Date.now() + clockOffsetRef.current));
    announcedRef.current.clear();
    expiredFiredRef.current = false;
    setRemainingMs(computeRemainingMs());

    let rafId = 0;
    let intervalId: ReturnType<typeof setInterval> | undefined;

    const tick = () => {
      const remMs = computeRemainingMs();
      setRemainingMs(remMs);
      const sec = Math.ceil(remMs / 1000);

      for (const mark of ANNOUNCE_THRESHOLDS) {
        if (sec <= mark && sec > mark - 2 && !announcedRef.current.has(mark)) {
          announcedRef.current.add(mark);
          setLiveText(`Slot hold time remaining: ${formatMmSs(mark)}`);
        }
      }

      if (remMs <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        setLiveText('Hold expired - slot released');
        onExpire?.();
      }
    };

    if (budget === 'static' || typeof requestAnimationFrame === 'undefined') {
      intervalId = setInterval(tick, 1000);
    } else {
      const loop = () => {
        tick();
        if (computeRemainingMs() > 0) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [expiresMs, budget, onExpire]);

  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const ratio = Math.max(0, Math.min(1, remainingMs / (TOTAL_HOLD_SECONDS * 1000)));
  const dashOffset = CIRCUMFERENCE * (1 - ratio);
  const expired = remainingMs <= 0;
  const finalMinute = !expired && remainingSeconds <= 60;
  const shouldPulse = finalMinute && budget !== 'static';

  return (
    <div
      role="timer"
      aria-label="Slot hold countdown timer"
      className={cn(
        'flex items-center justify-between gap-4 rounded-[var(--radius-card)] border px-4 py-3 transition-colors',
        finalMinute || expired
          ? 'border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_12%,var(--surface))]'
          : 'border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[var(--surface)]',
        shouldPulse && 'animate-pulse',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <div className="relative flex h-20 w-20 items-center justify-center">
          <svg viewBox="0 0 88 88" className="h-20 w-20 -rotate-90" aria-hidden="true">
            <defs>
              <linearGradient id="holdRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={finalMinute || expired ? '#C8453B' : '#D4A64A'} />
                <stop offset="100%" stopColor={finalMinute || expired ? '#e86f66' : '#F2D58A'} />
              </linearGradient>
            </defs>
            <circle cx="44" cy="44" r={RADIUS} fill="none" stroke="var(--line)" strokeWidth="6" />
            <circle
              cx="44"
              cy="44"
              r={RADIUS}
              fill="none"
              stroke="url(#holdRingGrad)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span
            className={cn(
              'absolute font-sans text-sm font-semibold tabular-nums',
              finalMinute || expired ? 'text-[#ff9c95]' : 'text-[var(--ink)]',
            )}
          >
            {formatMmSs(remainingSeconds)}
          </span>
        </div>

        <div className="space-y-1">
          <p className="font-display text-sm font-semibold text-[var(--ink)]">
            {expired ? 'Hold expired - slot released' : 'Slot held for you'}
          </p>
          <p className="text-xs text-[var(--muted)]">
            {expired
              ? 'Your temporary 10-minute reservation elapsed. Select another available slot.'
              : finalMinute
                ? 'Less than 1 minute remaining — submit now before release.'
                : 'Complete details and submit before the stage lamp dims out.'}
          </p>
        </div>
      </div>

      {/* Dimmer lamp (F2-on/F2-off slots or fallback SVG) fading brightness from 100% to 0 */}
      <div className="relative h-10 w-10 shrink-0" aria-hidden="true">
        {lampOff.entry?.url ? (
          <Image src={lampOff.entry.url} alt="" fill sizes="40px" className="object-contain opacity-45" />
        ) : null}
        {lampOn.entry?.url ? (
          <Image src={lampOn.entry.url} alt="" fill sizes="40px" className="object-contain" style={{ opacity: ratio }} />
        ) : (
          <svg viewBox="0 0 36 36" aria-hidden="true" className="h-10 w-10">
            <circle
              cx="18"
              cy="16"
              r="11"
              fill={finalMinute || expired ? '#C8453B' : '#F2D58A'}
              fillOpacity={0.12 + ratio * 0.78}
              stroke={finalMinute || expired ? '#C8453B' : '#D4A64A'}
              strokeWidth="1.5"
            />
            <rect x="14" y="27" width="8" height="4" rx="1.5" fill="var(--muted)" />
          </svg>
        )}
      </div>

      <span className="sr-only" aria-live="polite">
        {liveText}
      </span>
    </div>
  );
}
