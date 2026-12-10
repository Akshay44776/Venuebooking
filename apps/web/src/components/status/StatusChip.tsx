'use client';

import type { BookingStatus } from '@sjbit/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffectsBudget } from '@/lib/effects';
import { stageEase } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface StatusChipProps {
  status: BookingStatus;
  className?: string;
}

const META: Record<
  BookingStatus,
  { label: string; tone: 'muted' | 'gold' | 'emerald' | 'crimson'; icon: 'dot' | 'clock' | 'plane' | 'eye' | 'loop' | 'seal' | 'check' | 'x' }
> = {
  DRAFT: { label: 'Draft', tone: 'muted', icon: 'dot' },
  HELD: { label: 'Held', tone: 'gold', icon: 'clock' },
  SUBMITTED: { label: 'Submitted', tone: 'gold', icon: 'plane' },
  UNDER_REVIEW: { label: 'Under Review', tone: 'gold', icon: 'eye' },
  CHANGES_REQUESTED: { label: 'Changes Requested', tone: 'gold', icon: 'loop' },
  APPROVED: { label: 'Approved', tone: 'emerald', icon: 'seal' },
  PAYMENT_PENDING: { label: 'Payment Pending', tone: 'gold', icon: 'clock' },
  CONFIRMED: { label: 'Confirmed', tone: 'emerald', icon: 'check' },
  COMPLETED: { label: 'Completed', tone: 'emerald', icon: 'check' },
  REJECTED: { label: 'Rejected', tone: 'crimson', icon: 'x' },
  EXPIRED: { label: 'Expired', tone: 'muted', icon: 'x' },
  CANCELLED: { label: 'Cancelled', tone: 'muted', icon: 'x' },
  NO_SHOW: { label: 'No Show', tone: 'crimson', icon: 'x' },
};

const TONE_CLASSES: Record<'muted' | 'gold' | 'emerald' | 'crimson', string> = {
  muted: 'border-[var(--line)] bg-[var(--surface-glass)] text-[var(--muted)]',
  gold: 'border-[color-mix(in_srgb,var(--gold)_45%,transparent)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-[var(--gold-ink)]',
  emerald: 'border-[color-mix(in_srgb,var(--emerald)_45%,transparent)] bg-[color-mix(in_srgb,var(--emerald)_14%,transparent)] text-[var(--emerald)]',
  crimson: 'border-[color-mix(in_srgb,var(--crimson)_45%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_14%,transparent)] text-[var(--crimson)]',
};

function StatusIcon({
  icon,
  isStatic,
}: {
  icon: (typeof META)[BookingStatus]['icon'];
  isStatic: boolean;
}) {
  switch (icon) {
    case 'check':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <motion.path
            d="M5 12.5 9.5 17 19 7.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={isStatic ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={isStatic ? { duration: 0 } : { duration: 0.4, ease: stageEase }}
          />
        </svg>
      );
    case 'plane':
      return (
        <motion.svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          fill="none"
          aria-hidden="true"
          initial={isStatic ? false : { x: -5, y: 4, opacity: 0 }}
          animate={{ x: 0, y: 0, opacity: 1 }}
          transition={isStatic ? { duration: 0 } : { duration: 0.35, ease: stageEase }}
        >
          <path
            d="M21 3 10 14M21 3l-6.5 18-3.5-7-7-3.5L21 3Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </motion.svg>
      );
    case 'seal':
      return (
        <motion.svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          fill="none"
          aria-hidden="true"
          initial={isStatic ? false : { scale: 1.35, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={isStatic ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 20 }}
        >
          <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </motion.svg>
      );
    case 'loop':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M4 12a8 8 0 0 1 13.7-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.7L4 15.5M4 20v-4.5h4.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'eye':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'clock':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.5" />
          <path d="M12 8v4l2.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'x':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <path d="M7 7l10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
        </svg>
      );
  }
}

export function StatusChip({ status, className }: StatusChipProps) {
  const budget = useEffectsBudget();
  const isStatic = budget === 'static';
  const meta = META[status];

  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.span
        key={status}
        initial={isStatic ? false : { opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={isStatic ? undefined : { opacity: 0, scale: 0.94 }}
        transition={isStatic ? { duration: 0 } : { duration: 0.2, ease: stageEase }}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
          TONE_CLASSES[meta.tone],
          className,
        )}
      >
        <StatusIcon icon={meta.icon} isStatic={isStatic} />
        <span>{meta.label}</span>
      </motion.span>
    </AnimatePresence>
  );
}
