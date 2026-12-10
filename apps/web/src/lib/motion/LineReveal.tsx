'use client';

import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';
import { durations, stageEase } from './presets';

export interface LineRevealProps {
  children: ReactNode;
  delay?: number;
  className?: string;
}

export function LineReveal({ children, delay = 0, className }: LineRevealProps) {
  const budget = useEffectsBudget();
  const isStatic = budget === 'static';

  return (
    <span className={cn('block overflow-hidden', className)}>
      <motion.span
        className="block"
        initial={isStatic ? false : { y: '35%' }}
        animate={{ y: '0%' }}
        transition={
          isStatic
            ? { duration: 0 }
            : { duration: durations.slow, delay, ease: stageEase }
        }
      >
        {children}
      </motion.span>
    </span>
  );
}
