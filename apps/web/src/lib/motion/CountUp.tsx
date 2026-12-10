'use client';

import { useEffect, useRef, useState } from 'react';
import { useEffectsBudget, useInView } from '@/lib/effects';
import { cn } from '@/lib/utils';

export interface CountUpProps {
  value: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

export function CountUp({ value, durationMs = 700, prefix = '', suffix = '', className }: CountUpProps) {
  const budget = useEffectsBudget();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref);
  const [display, setDisplay] = useState(budget === 'static' ? value : 0);

  useEffect(() => {
    if (budget === 'static') {
      setDisplay(value);
      return;
    }
    if (!inView) return;

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - progress) ** 3;
      setDisplay(Math.round(value * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, inView, budget]);

  return (
    <span ref={ref} className={cn('tabular-nums', className)}>
      {prefix}
      {display.toLocaleString('en-IN')}
      {suffix}
    </span>
  );
}
