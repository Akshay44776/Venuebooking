import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-xs font-medium tracking-wide',
  {
    variants: {
      variant: {
        default: 'border-[var(--line)] bg-[var(--surface-glass)] text-[var(--ink)]',
        gold: 'border-[color-mix(in_srgb,var(--gold)_45%,transparent)] bg-[color-mix(in_srgb,var(--gold)_15%,transparent)] text-[var(--gold-ink)]',
        emerald: 'border-[color-mix(in_srgb,var(--emerald)_45%,transparent)] bg-[color-mix(in_srgb,var(--emerald)_15%,transparent)] text-[var(--emerald)]',
        crimson: 'border-[color-mix(in_srgb,var(--crimson)_45%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_15%,transparent)] text-[var(--crimson)]',
        muted: 'border-[var(--line)] bg-transparent text-[var(--muted)]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
