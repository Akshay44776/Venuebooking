import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeEffectsBudget, Effect } from '@/lib/effects';

const mockMatchMedia = (matcher: (query: string) => boolean) => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: matcher(query),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
};

describe('S0 EffectsBudget', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  it('respects ?fx= query override in non-production', () => {
    window.history.replaceState({}, '', '/?fx=static');
    expect(computeEffectsBudget()).toBe('static');
    window.history.replaceState({}, '', '/?fx=full');
    expect(computeEffectsBudget()).toBe('full');
    window.history.replaceState({}, '', '/?fx=lite');
    expect(computeEffectsBudget()).toBe('lite');
  });

  it('returns static when prefers-reduced-motion is reduce', () => {
    mockMatchMedia((query) => query.includes('prefers-reduced-motion'));
    expect(computeEffectsBudget()).toBe('static');
  });

  it('returns static when WebGL is unavailable', () => {
    mockMatchMedia(() => false);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(computeEffectsBudget()).toBe('static');
  });

  it('gates <Effect tier="full"> to fallback when budget is static', () => {
    window.history.replaceState({}, '', '/?fx=static');
    render(
      <Effect tier="full" fallback={<span>Poster fallback</span>}>
        <span>3D Canvas</span>
      </Effect>,
    );
    expect(screen.getByText('Poster fallback')).toBeTruthy();
    expect(screen.queryByText('3D Canvas')).toBeNull();
  });
});
