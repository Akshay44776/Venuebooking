import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)] font-semibold shadow-sm hover:brightness-105',
        secondary:
          'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] hover:border-[var(--gold)]',
        outline:
          'border border-[var(--line)] bg-transparent text-[var(--ink)] hover:border-[var(--gold)] hover:bg-[var(--surface-glass)]',
        ghost: 'bg-transparent text-[var(--ink)] hover:bg-[var(--surface-glass)]',
        destructive: 'bg-[var(--crimson)] text-white hover:brightness-110',
      },
      size: {
        sm: 'h-9 px-4 text-xs',
        md: 'h-10 px-5 text-sm',
        lg: 'h-12 px-7 text-base',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
