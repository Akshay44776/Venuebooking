import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteAssetProvider } from '@/components/assets';
import { BookingStepper } from '@/components/booking/BookingStepper';
import { HoldTimer } from '@/components/booking/HoldTimer';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { ConsoleBackdrop } from '@/components/calendar/ConsoleBackdrop';
import { SlotGrid } from '@/components/calendar/SlotGrid';
import { buildDayHalfHourSlots, istDayMidnightUtcMs } from '@/components/calendar/calendar-slots';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SiteAssetProvider initialManifest={{ assets: {} }}>{ui}</SiteAssetProvider>
    </QueryClientProvider>,
  );
}

describe('Phase 2 Booking Engine components', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('SlotGrid (S8) supports keyboard range selection, conflict crimson flash, and waitlist button', () => {
    const dayStart = istDayMidnightUtcMs('2030-02-10');
    const slots = buildDayHalfHourSlots({
      dateIst: '2030-02-10',
      openTime: '08:00',
      closeTime: '11:00',
      availability: {
        venueId: 'v1',
        from: new Date(dayStart).toISOString(),
        to: new Date(dayStart + 24 * 3600_000).toISOString(),
        bufferMinutes: 0,
        busy: [
          {
            start: new Date(dayStart + 10 * 3600_000).toISOString(),
            end: new Date(dayStart + 10.5 * 3600_000).toISOString(),
            kind: 'booked',
          },
        ],
      },
    });

    const onSelect = vi.fn();
    const onWaitlist = vi.fn();

    const { container, rerender } = renderWithProviders(
      <SlotGrid slots={slots} minMinutes={30} onSelectRange={onSelect} onJoinWaitlist={onWaitlist} conflictSignal={0} />,
    );

    const firstSlotBtn = screen.getByRole('button', { name: /08:00 – 08:30/i });
    fireEvent.keyDown(firstSlotBtn, { key: 'Enter' });
    fireEvent.keyDown(firstSlotBtn, { key: 'ArrowDown' });
    const secondSlotBtn = screen.getByRole('button', { name: /08:30 – 09:00/i });
    fireEvent.keyDown(secondSlotBtn, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);

    const waitlistBtn = screen.getByRole('button', { name: /Join waitlist for 10:00 – 10:30/i });
    fireEvent.click(waitlistBtn);
    expect(onWaitlist).toHaveBeenCalledTimes(1);

    // 409 crimson flash for 300ms + screenreader announcement
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <SiteAssetProvider initialManifest={{ assets: {} }}>
          <SlotGrid slots={slots} minMinutes={30} onSelectRange={onSelect} onJoinWaitlist={onWaitlist} conflictSignal={1} />
        </SiteAssetProvider>
      </QueryClientProvider>,
    );
    expect(container.querySelector('[data-conflict="true"]')).toBeTruthy();
    expect(screen.getByText('Slot just taken')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(container.querySelector('[data-conflict="true"]')).toBeNull();
  });

  it('ConsoleBackdrop (S8) scales beam opacity by selectedMinutes without stealing focus', () => {
    const { container } = renderWithProviders(<ConsoleBackdrop selectedMinutes={180} />);
    const el = container.firstElementChild as HTMLElement;
    const svg = el.querySelector('svg');
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(Number(svg?.style.opacity)).toBeCloseTo(0.73, 2);
  });

  it('HoldTimer (S9) counts down using server skew, enters crimson urgency under 60s, and announces thresholds/expiry', () => {
    const now = Date.UTC(2030, 0, 1, 10, 0, 0);
    vi.setSystemTime(now);
    const expiresAt = new Date(now + 65_000).toISOString();
    const onExpire = vi.fn();

    renderWithProviders(<HoldTimer expiresAt={expiresAt} serverTimeMs={now} onExpire={onExpire} />);
    expect(screen.getByText('01:05')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    // Under 60s enters urgency state and announces 01:00 threshold
    expect(screen.getByText(/Less than 1 minute remaining/i)).toBeTruthy();
    expect(screen.getByText(/Slot hold time remaining: 01:00/i)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('Hold expired - slot released').length).toBeGreaterThanOrEqual(1);
  });

  it('AvailabilityCalendar switches Day, Week, and Month views', () => {
    renderWithProviders(<AvailabilityCalendar venueId="v1" selectedDate="2030-03-04" openTime="09:00" closeTime="11:00" />);

    expect(screen.getByRole('table', { name: /Time slots in Asia\/Kolkata/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^week$/i }));
    expect(screen.getAllByText(/free/i).length).toBeGreaterThanOrEqual(7);

    fireEvent.click(screen.getByRole('button', { name: /^month$/i }));
    expect(screen.getByText(/^Mon$/i)).toBeTruthy();
  });

  it('BookingStepper marks current, completed, and pending steps cleanly', () => {
    render(<BookingStepper currentStep={3} />);
    const step2 = screen.getByText('Details').closest('li');
    const step3 = screen.getByText('Review').closest('li');
    expect(step2?.textContent).toContain('Event & permission letter');
    expect(step3?.getAttribute('aria-current')).toBe('step');
  });
});
