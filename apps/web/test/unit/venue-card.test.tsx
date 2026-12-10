import type { VenueSummary } from '@sjbit/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SiteAssetProvider } from '@/components/assets';
import { VenueCard } from '@/components/venue/VenueCard';

const SAMPLE_VENUE: VenueSummary = {
  id: '00000000-0000-4000-8000-000000000101',
  slug: 'main-auditorium',
  name: 'Main Auditorium',
  type: 'AUDITORIUM',
  capacity: 600,
  coverUrl: null,
  coverAlt: null,
  amenities: ['Stage Lighting', 'Acoustic PA', 'Projector', 'Green Room'],
  basePricePaise: 150000,
};

describe('VenueCard (S6)', () => {
  it('renders venue details, capacity, price, and hides availability pill when isAvailableNow is null', () => {
    render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueCard venue={SAMPLE_VENUE} isAvailableNow={null} />
      </SiteAssetProvider>,
    );

    expect(screen.getAllByText('Main Auditorium').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Auditorium')).toBeTruthy();
    expect(screen.getByText('600')).toBeTruthy();
    expect(screen.getByText('Stage Lighting')).toBeTruthy();
    expect(screen.queryByText('Available now')).toBeNull();
    expect(screen.queryByText('In use now')).toBeNull();
    const link = screen.getByRole('link', { name: /View stage/i });
    expect(link.getAttribute('href')).toBe('/venues/main-auditorium');
  });

  it('displays live availability pill when signed-in isAvailableNow boolean is provided', () => {
    const { rerender } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueCard venue={SAMPLE_VENUE} isAvailableNow />
      </SiteAssetProvider>,
    );
    expect(screen.getByText('Available now')).toBeTruthy();

    rerender(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueCard venue={SAMPLE_VENUE} isAvailableNow={false} />
      </SiteAssetProvider>,
    );
    expect(screen.getByText('In use now')).toBeTruthy();
  });

  it('invokes onSelect button callback when provided', () => {
    const onSelect = vi.fn();
    render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueCard venue={SAMPLE_VENUE} onSelect={onSelect} />
      </SiteAssetProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /View stage/i }));
    expect(onSelect).toHaveBeenCalledWith('main-auditorium');
  });
});
