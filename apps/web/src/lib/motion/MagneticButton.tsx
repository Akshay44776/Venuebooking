'use client';

import { motion, useMotionValue, useSpring } from 'framer-motion';
import { useRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';
import { springs } from './presets';

export interface MagneticButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  strength?: number;
}

export function MagneticButton({
  children,
  className,
  strength = 8,
  disabled,
  onMouseMove,
  onMouseLeave,
  ...rest
}: MagneticButtonProps) {
  const budget = useEffectsBudget();
  const isStatic = budget === 'static' || Boolean(disabled);
  const ref = useRef<HTMLButtonElement>(null);

  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, springs.magnetic);
  const y = useSpring(rawY, springs.magnetic);

  const handleMove = (e: MouseEvent<HTMLButtonElement>) => {
    onMouseMove?.(e);
    if (isStatic || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const dx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const dy = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    rawX.set(dx * strength);
    rawY.set(dy * strength);
  };

  const handleLeave = (e: MouseEvent<HTMLButtonElement>) => {
    onMouseLeave?.(e);
    rawX.set(0);
    rawY.set(0);
  };

  return (
    <motion.button
      ref={ref}
      style={isStatic ? undefined : { x, y }}
      whileHover={isStatic ? undefined : { scale: 1.02 }}
      whileTap={isStatic ? undefined : { scale: 0.98 }}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      disabled={disabled}
      className={cn(
        'group relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-full px-6 py-3 text-sm font-semibold',
        'bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] text-[var(--on-gold)] shadow-lg',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...(rest as Record<string, unknown>)}
    >
      {!isStatic && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -translate-x-full bg-[linear-gradient(110deg,transparent_25%,rgba(255,255,255,0.45)_50%,transparent_75%)] transition-transform duration-700 ease-out group-hover:translate-x-full"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </motion.button>
  );
}
