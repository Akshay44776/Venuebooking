import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'animate-pulse rounded-xl bg-[color-mix(in_srgb,var(--muted)_18%,transparent)]',
        className,
      )}
      {...props}
    />
  );
}
