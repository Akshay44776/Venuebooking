import { BOOKING_STATUSES, THEME_COOKIE, type VenueSummary } from '@sjbit/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SiteAsset, SiteAssetProvider, VenueImage, VenuePlaceholder } from '@/components/assets';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { LightRig, StatusChip } from '@/components/status';
import { ThemeProvider, ThemeToggle } from '@/components/ui';
import { VenueCard } from '@/components/venue/VenueCard';

describe('ThemeToggle (S20)', () => {
  it('toggles dark/light theme, updates data-theme, persists cookie, and announces change', () => {
    render(
      <ThemeProvider initialTheme="dark">
        <ThemeToggle />
      </ThemeProvider>,
    );
    const btn = screen.getByRole('switch');
    expect(btn.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.cookie).toContain(`${THEME_COOKIE}=light`);
    expect(screen.getByText(/House lights up: light theme enabled/i)).toBeTruthy();
  });
});

describe('Asset system & VenueImage / VenuePlaceholder (S7)', () => {
  it('renders CSS fallback with aspect ratio when SiteAsset manifest is empty', () => {
    const { container } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <SiteAsset slot="B1" alt="Hero fallback" />
      </SiteAssetProvider>,
    );
    const box = container.querySelector('[data-slot="B1"]') as HTMLElement;
    expect(box.style.aspectRatio).toBe('16 / 9');
  });

  it('renders uploaded asset when SiteAsset manifest contains the slot', () => {
    render(
      <SiteAssetProvider
        initialManifest={{
          assets: {
            B1: { url: 'http://localhost:9000/venue-public/B1.webp?v=1', mime: 'image/webp', width: 1600, height: 900 },
          },
        }}
      >
        <SiteAsset slot="B1" alt="Uploaded stage hero" />
      </SiteAssetProvider>,
    );
    const img = screen.getByAltText('Uploaded stage hero') as HTMLImageElement;
    expect(img.src).toContain('B1.webp?v=1');
  });

  it('shows Photo coming soon badge when VenueImage src is missing and hides it when src exists', () => {
    const { rerender } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueImage type="AUDITORIUM" alt="Main Auditorium" aspect="4/5" />
      </SiteAssetProvider>,
    );
    expect(screen.getByText('Photo coming soon')).toBeTruthy();

    rerender(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <VenueImage src="http://localhost:9000/venue-public/aud.webp" type="AUDITORIUM" alt="Main Auditorium" aspect="4/5" />
      </SiteAssetProvider>,
    );
    expect(screen.queryByText('Photo coming soon')).toBeNull();
    expect(screen.getByAltText('Main Auditorium')).toBeTruthy();
  });

  it('renders VenuePlaceholder across aspect ratios', () => {
    const { container } = render(<VenuePlaceholder type="LAB" aspect="2/1" />);
    expect(container.firstElementChild?.className).toContain('aspect-[2/1]');
    expect(screen.getByText('Photo coming soon')).toBeTruthy();
  });
});

describe('LightRig & StatusChip (S10)', () => {
  it('renders 5 lamps for paid bookings and 4 lamps for free bookings with role=list and aria-live', () => {
    const { rerender } = render(
      <SiteAssetProvider>
        <LightRig status="APPROVED" />
      </SiteAssetProvider>,
    );
    const list = screen.getByRole('list', { name: 'Booking progress: Approved, step 3 of 5' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('Paid')).toBeTruthy();

    rerender(
      <SiteAssetProvider>
        <LightRig status="CONFIRMED" isFreeBooking />
      </SiteAssetProvider>,
    );
    const freeList = screen.getByRole('list', { name: 'Booking progress: Confirmed, step 4 of 4' });
    expect(within(freeList).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByText('Paid')).toBeNull();
  });

  it('handles REJECTED and CHANGES_REQUESTED states cleanly', () => {
    const { rerender } = render(
      <SiteAssetProvider>
        <LightRig status="REJECTED" />
      </SiteAssetProvider>,
    );
    expect(screen.getByRole('list', { name: 'Booking progress: Rejected, step 2 of 5' })).toBeTruthy();

    rerender(
      <SiteAssetProvider>
        <LightRig status="CHANGES_REQUESTED" />
      </SiteAssetProvider>,
    );
    expect(screen.getByRole('list', { name: 'Booking progress: Changes requested, step 2 of 5' })).toBeTruthy();
  });

  it('renders StatusChip for all 13 BookingStatus values', () => {
    render(
      <div>
        {BOOKING_STATUSES.map((s) => (
          <StatusChip key={s} status={s} />
        ))}
      </div>,
    );
    expect(screen.getByText('Changes Requested')).toBeTruthy();
    expect(screen.getByText('Confirmed')).toBeTruthy();
    expect(screen.getByText('No Show')).toBeTruthy();
  });
});

describe('VenueCard and AvailabilityCalendar placeholders', () => {
  it('renders VenueCard and AvailabilityCalendar with final prop types', () => {
    const venue: VenueSummary = {
      id: '00000000-0000-4000-8000-000000000101',
      slug: 'main-auditorium',
      name: 'Main Auditorium [PLACEHOLDER]',
      type: 'AUDITORIUM',
      capacity: 100,
      coverUrl: null,
      coverAlt: null,
      amenities: ['Projector'],
      basePricePaise: 0,
    };
    render(
      <SiteAssetProvider>
        <VenueCard venue={venue} />
        <AvailabilityCalendar />
      </SiteAssetProvider>,
    );
    expect(screen.getByText('Main Auditorium [PLACEHOLDER]')).toBeTruthy();
    expect(screen.getByText('Availability Calendar')).toBeTruthy();
  });
});
