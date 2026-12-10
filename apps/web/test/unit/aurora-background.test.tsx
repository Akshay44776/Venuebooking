import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteAssetProvider } from '@/components/assets';
import { AuroraBackground } from '@/components/venue/AuroraBackground';

function mockEnv({
  reducedMotion = false,
  memory = 8,
  cores = 8,
  webgl = true,
}: {
  reducedMotion?: boolean;
  memory?: number;
  cores?: number;
  webgl?: boolean;
}) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: memory });
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: cores });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => (webgl ? ({} as RenderingContext) : null));
}

describe('AuroraBackground (S16)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders static radial gradient with no canvas when reduced motion is enabled', () => {
    mockEnv({ reducedMotion: true, webgl: true });
    const { container } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <AuroraBackground />
      </SiteAssetProvider>,
    );
    const root = container.querySelector('[data-aurora-tier]');
    expect(root?.getAttribute('data-aurora-tier')).toBe('static');
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('video')).toBeNull();
  });

  it('renders lite tier with CSS animation or slot I1 video on constrained devices', () => {
    mockEnv({ reducedMotion: false, memory: 2, cores: 2, webgl: true });
    const { container } = render(
      <SiteAssetProvider
        initialManifest={{
          assets: {
            I1: { url: 'http://localhost:9000/venue-public/aurora.mp4', mime: 'video/mp4', width: 1280, height: 720 },
          },
        }}
      >
        <AuroraBackground />
      </SiteAssetProvider>,
    );
    const root = container.querySelector('[data-aurora-tier]');
    expect(root?.getAttribute('data-aurora-tier')).toBe('lite');
    expect(container.querySelector('canvas')).toBeNull();
    const vid = container.querySelector('video');
    expect(vid?.getAttribute('src')).toContain('aurora.mp4');
  });

  it('renders canvas in full effects tier', () => {
    mockEnv({ reducedMotion: false, memory: 8, cores: 8, webgl: true });
    const { container } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <AuroraBackground />
      </SiteAssetProvider>,
    );
    const root = container.querySelector('[data-aurora-tier]');
    expect(root?.getAttribute('data-aurora-tier')).toBe('full');
    expect(container.querySelector('canvas')).toBeTruthy();
  });
});
