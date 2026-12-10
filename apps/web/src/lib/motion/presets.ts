import { stageEase as tokenStageEase } from '@sjbit/ui-tokens';
import type { Variants } from 'framer-motion';

export const stageEase = tokenStageEase;
export const stageEaseCss = 'cubic-bezier(0.22, 1, 0.36, 1)' as const;

export const durations = {
  fast: 0.18,
  base: 0.36,
  slow: 0.65,
  curtain: 0.85,
} as const;

export const springs = {
  gentle: { type: 'spring' as const, stiffness: 180, damping: 24 },
  snappy: { type: 'spring' as const, stiffness: 360, damping: 28 },
  magnetic: { type: 'spring' as const, stiffness: 260, damping: 20, mass: 0.6 },
};

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: durations.base, ease: stageEase },
  },
};

export const staticFade: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.15 } },
};

export const stagger: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.08, delayChildren: 0.04 },
  },
};

export const curtainWipe: Variants = {
  hidden: { clipPath: 'inset(0 100% 0 0)', opacity: 0.85 },
  visible: {
    clipPath: 'inset(0 0% 0 0)',
    opacity: 1,
    transition: { duration: durations.curtain, ease: stageEase },
  },
};

export const magnetic: Variants = {
  rest: { scale: 1 },
  hover: { scale: 1.02, transition: springs.snappy },
  tap: { scale: 0.98, transition: springs.snappy },
};
