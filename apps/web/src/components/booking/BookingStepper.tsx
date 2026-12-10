'use client';

import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const BOOKING_STEPS = [
  { id: 1, title: 'Slot', subtitle: 'Pick date & time' },
  { id: 2, title: 'Details', subtitle: 'Event & permission letter' },
  { id: 3, title: 'Review', subtitle: 'Price & rules check' },
  { id: 4, title: 'Pay', subtitle: 'Approval & settlement' },
] as const;

export function BookingStepper({ currentStep }: { currentStep: number }) {
  return (
    <nav aria-label="Booking steps">
      <ol className="grid gap-3 sm:grid-cols-4">
        {BOOKING_STEPS.map((step) => {
          const done = currentStep > step.id;
          const active = currentStep === step.id;
          return (
            <li
              key={step.id}
              aria-current={active ? 'step' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-[var(--radius-card)] border px-3.5 py-3 transition-colors',
                active
                  ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,var(--surface))]'
                  : done
                    ? 'border-emerald-500/45 bg-[color-mix(in_srgb,#2FBF8F_10%,var(--surface))]'
                    : 'border-[var(--line)] bg-[var(--surface)] opacity-75',
              )}
            >
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums',
                  active
                    ? 'border-[var(--gold)] bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)]'
                    : done
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                      : 'border-[var(--line)] text-[var(--muted)]',
                )}
              >
                {done ? <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" /> : step.id}
              </span>
              <div className="min-w-0">
                <p className="font-display text-sm font-semibold leading-tight text-[var(--ink)]">{step.title}</p>
                <p className="truncate text-[11px] text-[var(--muted)]">{step.subtitle}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
