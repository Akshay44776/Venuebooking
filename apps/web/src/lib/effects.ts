'use client';

/**
 * S0 - EffectsBudget contract:
 *   - 'full'   = 3D, video, and shaders
 *   - 'lite'   = CSS and 2D canvas only (also the server-safe default to prevent hydration mismatch)
 *   - 'static' = poster images only, no motion
 *
 * Precedence:
 *   1. Dev-only query override `?fx=full|lite|static` (ignored in production).
 *   2. 'static' if prefers-reduced-motion, navigator.connection.saveData, or WebGL is unavailable.
 *   3. 'lite' if deviceMemory <= 4, hardwareConcurrency <= 4, or viewport < 768px wide.
 *   4. 'full' otherwise.
 */
import { useEffect, useState, type ReactNode, type RefObject } from 'react';

export type EffectsBudget = 'full' | 'lite' | 'static';

const TIER_RANK: Record<EffectsBudget, number> = {
  static: 0,
  lite: 1,
  full: 2,
};

interface NavigatorWithHints extends Navigator {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
}

const isEffectsBudget = (v: string | null): v is EffectsBudget =>
  v === 'full' || v === 'lite' || v === 'static';

export const hasWebGL = (): boolean => {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
};

export const computeEffectsBudget = (): EffectsBudget => {
  if (typeof window === 'undefined') return 'lite';

  if (process.env.NODE_ENV !== 'production') {
    const fx = new URLSearchParams(window.location.search).get('fx');
    if (isEffectsBudget(fx)) return fx;
  }

  const nav = navigator as NavigatorWithHints;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const saveData = Boolean(nav.connection?.saveData);

  if (reducedMotion || saveData || !hasWebGL()) {
    return 'static';
  }

  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const lowCores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
  const narrowViewport =
    window.matchMedia?.('(max-width: 767px)').matches ?? window.innerWidth < 768;

  if (lowMemory || lowCores || narrowViewport) {
    return 'lite';
  }

  return 'full';
};

export function useEffectsBudget(): EffectsBudget {
  // Server-safe default of 'lite' so SSR and first client render never mismatch.
  const [budget, setBudget] = useState<EffectsBudget>('lite');

  useEffect(() => {
    const update = () => setBudget(computeEffectsBudget());
    update();

    const motionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const viewportMq = window.matchMedia?.('(max-width: 767px)');

    motionMq?.addEventListener('change', update);
    viewportMq?.addEventListener('change', update);
    window.addEventListener('resize', update, { passive: true });

    return () => {
      motionMq?.removeEventListener('change', update);
      viewportMq?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return budget;
}

export interface EffectProps {
  tier?: EffectsBudget;
  fallback?: ReactNode;
  children: ReactNode;
}

/** Renders `children` only when the active effects budget is >= `tier`, otherwise `fallback`. */
export function Effect({ tier = 'full', fallback = null, children }: EffectProps) {
  const budget = useEffectsBudget();
  return TIER_RANK[budget] >= TIER_RANK[tier] ? children : fallback;
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState !== 'hidden');
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  return visible;
}

export function useInView(ref: RefObject<Element | null>, rootMargin = '0px'): boolean {
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setInView(entry.isIntersecting);
      },
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, rootMargin]);

  return inView;
}
