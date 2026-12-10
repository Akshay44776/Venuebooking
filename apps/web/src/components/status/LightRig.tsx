'use client';

import type { BookingStatus } from '@sjbit/shared';
import { motion } from 'framer-motion';
import { RotateCcw } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import { useSiteAsset } from '@/components/assets';
import { useEffectsBudget } from '@/lib/effects';
import { stageEase } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface LightRigProps {
  status: BookingStatus;
  /** Free bookings omit the Paid lamp (4 lamps instead of 5). */
  isFreeBooking?: boolean;
  className?: string;
}

type LampState = 'lit' | 'half' | 'crimson' | 'dim';

interface LampItem {
  key: 'submitted' | 'review' | 'approved' | 'paid' | 'confirmed';
  label: string;
}

const FIVE_LAMPS: LampItem[] = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'review', label: 'Review' },
  { key: 'approved', label: 'Approved' },
  { key: 'paid', label: 'Paid' },
  { key: 'confirmed', label: 'Confirmed' },
];

const FOUR_LAMPS: LampItem[] = FIVE_LAMPS.filter((l) => l.key !== 'paid');

const STATUS_LABEL: Record<BookingStatus, string> = {
  DRAFT: 'Draft',
  HELD: 'Held',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Review',
  CHANGES_REQUESTED: 'Changes requested',
  APPROVED: 'Approved',
  PAYMENT_PENDING: 'Payment pending',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No show',
};

function resolveStage(status: BookingStatus, isFreeBooking: boolean): {
  litCount: number;
  currentStep: number;
  special: 'none' | 'rejected' | 'changes' | 'dimmed';
} {
  const maxSteps = isFreeBooking ? 4 : 5;
  switch (status) {
    case 'DRAFT':
    case 'HELD':
      return { litCount: 0, currentStep: 0, special: 'none' };
    case 'SUBMITTED':
      return { litCount: 1, currentStep: 1, special: 'none' };
    case 'UNDER_REVIEW':
      return { litCount: 2, currentStep: 2, special: 'none' };
    case 'CHANGES_REQUESTED':
      return { litCount: 1, currentStep: 2, special: 'changes' };
    case 'REJECTED':
      return { litCount: 1, currentStep: 2, special: 'rejected' };
    case 'APPROVED':
      return { litCount: 3, currentStep: 3, special: 'none' };
    case 'PAYMENT_PENDING':
      return isFreeBooking
        ? { litCount: 3, currentStep: 3, special: 'none' }
        : { litCount: 4, currentStep: 4, special: 'none' };
    case 'CONFIRMED':
    case 'COMPLETED':
      return { litCount: maxSteps, currentStep: maxSteps, special: 'none' };
    case 'EXPIRED':
    case 'CANCELLED':
    case 'NO_SHOW':
      return { litCount: 0, currentStep: 0, special: 'dimmed' };
  }
}

function LampGlyph({ state, onUrl, offUrl }: { state: LampState; onUrl?: string; offUrl?: string }) {
  const imgUrl = state === 'lit' || state === 'half' ? onUrl : offUrl;
  if (imgUrl) {
    return (
      <Image
        src={imgUrl}
        alt=""
        width={32}
        height={32}
        aria-hidden="true"
        className={cn(
          'h-8 w-8 object-contain',
          state === 'half' && 'opacity-65',
          state === 'crimson' && 'hue-rotate-[315deg] saturate-150',
          state === 'dim' && 'opacity-40 grayscale',
        )}
      />
    );
  }

  const fill =
    state === 'lit'
      ? 'var(--gold)'
      : state === 'half'
        ? 'color-mix(in srgb, var(--gold) 55%, transparent)'
        : state === 'crimson'
          ? 'var(--crimson)'
          : 'color-mix(in srgb, var(--muted) 25%, transparent)';

  const stroke =
    state === 'lit' || state === 'half'
      ? 'var(--gold-2)'
      : state === 'crimson'
        ? 'var(--crimson)'
        : 'var(--muted)';

  return (
    <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden="true">
      <path
        d="M11 6h10l2 8H9l2-8Z"
        fill="var(--surface)"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="18" r="6" fill={fill} stroke={stroke} strokeWidth="1.5" />
      {state === 'lit' && (
        <path
          d="M8 28h16"
          stroke="var(--gold-2)"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.7"
        />
      )}
    </svg>
  );
}

export function LightRig({ status, isFreeBooking = false, className }: LightRigProps) {
  const budget = useEffectsBudget();
  const isStatic = budget === 'static';
  const lamps = isFreeBooking ? FOUR_LAMPS : FIVE_LAMPS;
  const { litCount, currentStep, special } = resolveStage(status, isFreeBooking);

  const { entry: lampOn } = useSiteAsset('F2-on');
  const { entry: lampOff } = useSiteAsset('F2-off');

  const [announcement, setAnnouncement] = useState('');
  const label = STATUS_LABEL[status];
  const ariaLabel = `Booking progress: ${label}, step ${currentStep} of ${lamps.length}`;

  useEffect(() => {
    setAnnouncement(ariaLabel);
  }, [ariaLabel]);

  return (
    <div className={cn('w-full', className)}>
      <ol
        aria-label={ariaLabel}
        className="m-0 grid list-none gap-2 p-0 sm:gap-3"
        style={{ gridTemplateColumns: `repeat(${lamps.length}, minmax(0, 1fr))` }}
      >
        {lamps.map((lamp, idx) => {
          const stepNumber = idx + 1;
          let state: LampState = 'dim';
          if (special === 'dimmed') {
            state = 'dim';
          } else if (special === 'rejected' && stepNumber === currentStep) {
            state = 'crimson';
          } else if (special === 'changes' && stepNumber === currentStep) {
            state = 'half';
          } else if (stepNumber <= litCount) {
            state = 'lit';
          }

          return (
            <li
              key={lamp.key}
              aria-current={stepNumber === currentStep ? 'step' : undefined}
              className={cn(
                'relative flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition-colors',
                state === 'lit' &&
                  'border-[color-mix(in_srgb,var(--gold)_55%,transparent)] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface-glass))]',
                state === 'half' &&
                  'border-[color-mix(in_srgb,var(--gold)_40%,transparent)] bg-[var(--surface-glass)]',
                state === 'crimson' &&
                  'border-[color-mix(in_srgb,var(--crimson)_60%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_10%,var(--surface-glass))]',
                state === 'crimson' && !isStatic && 'lamp-shake',
                state === 'dim' && 'border-[var(--line)] bg-[var(--surface-glass)]',
              )}
            >
              <motion.div
                initial={isStatic ? false : { opacity: 0.45, scale: 0.92 }}
                animate={{ opacity: state === 'dim' ? 0.55 : 1, scale: 1 }}
                transition={
                  isStatic
                    ? { duration: 0 }
                    : { duration: 0.28, delay: idx * 0.12, ease: stageEase }
                }
                className="relative flex items-center justify-center"
              >
                <LampGlyph state={state} onUrl={lampOn?.url} offUrl={lampOff?.url} />
                {state === 'half' && (
                  <RotateCcw
                    className="absolute -right-2 -top-1 h-3.5 w-3.5 text-[var(--gold-ink)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
              </motion.div>
              <span
                className={cn(
                  'text-xs font-medium leading-tight',
                  state === 'lit' && 'text-[var(--gold-ink)]',
                  state === 'crimson' && 'text-[var(--crimson)]',
                  state === 'half' && 'text-[var(--ink)]',
                  state === 'dim' && 'text-[var(--muted)]',
                )}
              >
                {lamp.label}
              </span>
            </li>
          );
        })}
      </ol>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}
