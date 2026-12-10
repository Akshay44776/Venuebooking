import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteAssetProvider } from '@/components/assets';
import { CheckinScannerClient } from '@/components/ticket/CheckinScannerClient';
import { GoldenTicket } from '@/components/ticket/GoldenTicket';
import { MyBookingsClient } from '@/components/ticket/MyBookingsClient';
import { apiClient } from '@/lib/api';

function withProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SiteAssetProvider initialManifest={{ assets: {} }}>{ui}</SiteAssetProvider>
    </QueryClientProvider>,
  );
}

const SAMPLE_BOOKING = {
  id: '00000000-0000-4000-8000-000000000601',
  reference: 'SJB-3010-001050',
  venueId: '00000000-0000-4000-8000-000000000101',
  requesterId: '00000000-0000-4000-8000-000000000001',
  sponsorId: null,
  clubId: null,
  title: 'Annual Convocation Pass',
  description: null,
  organiser: 'SJBIT Cultural Committee',
  eventType: 'Convocation',
  expectedAttendance: 500,
  status: 'CONFIRMED' as const,
  time: { start: '2030-10-20T04:30:00.000Z', end: '2030-10-20T07:30:00.000Z' },
  seriesId: null,
  pricePaise: 250000,
  depositPaise: 50000,
  holdExpiresAt: null,
  createdAt: '2030-10-01T08:00:00.000Z',
  updatedAt: '2030-10-01T08:00:00.000Z',
};

describe('Phase 4 GoldenTicket (S11), MyBookings & Gate Checkin', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it('GoldenTicket skips envelope when skipEnvelope=true, flips to unobscured QR tile, and invokes calendar/pdf handlers', async () => {
    const onCal = vi.fn();
    const onInv = vi.fn();
    const onTkt = vi.fn();

    withProviders(
      <GoldenTicket
        booking={SAMPLE_BOOKING}
        venueName="Main Auditorium"
        qrValue="SJB1.demo.sig"
        skipEnvelope
        onAddToCalendar={onCal}
        onDownloadInvoice={onInv}
        onDownloadTicket={onTkt}
      />,
    );

    expect(screen.getByText('Annual Convocation Pass')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByAltText(/QR admission code for SJB-3010-001050/i)).toBeTruthy();
    });

    const flipBtn = screen.getByRole('button', { name: /Flip for Gate QR/i });
    fireEvent.click(flipBtn);
    expect(flipBtn.getAttribute('aria-pressed')).toBe('true');

    // Plain white rounded QR tile has zero children other than the QR image (nothing covers QR)
    const tile = screen.getByTestId('qr-plain-tile');
    expect(tile.children).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Add to Calendar/i }));
    fireEvent.click(screen.getByRole('button', { name: /Ticket PDF/i }));
    fireEvent.click(screen.getByRole('button', { name: /Invoice PDF/i }));
    expect(onCal).toHaveBeenCalledTimes(1);
    expect(onTkt).toHaveBeenCalledTimes(1);
    expect(onInv).toHaveBeenCalledTimes(1);
  });

  it('MyBookingsClient displays refund policy preview before confirming cancellation', async () => {
    const spy = vi.spyOn(apiClient, 'call').mockImplementation((async (key: string) => {
      if (key === 'bookings.list') return { items: [SAMPLE_BOOKING], nextCursor: null };
      if (key === 'bookings.cancelPreview') {
        return { allowed: true, refundPaise: 250000, depositRefundPaise: 50000, policyNote: 'Full refund (>= 48h).' };
      }
      return { ok: true };
    }) as never);

    withProviders(<MyBookingsClient />);

    await waitFor(() => {
      expect(screen.getByText('Annual Convocation Pass')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Full refund \(>= 48h\)/i)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/Cancellation Reason/i), { target: { value: 'Schedule moved' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('bookings.cancel', {
        params: { id: SAMPLE_BOOKING.id },
        body: { reason: 'Schedule moved' },
      });
    });
  });

  it('CheckinScannerClient verifies pasted QR token cleanly and displays ADMITTED state', async () => {
    vi.spyOn(apiClient, 'call').mockImplementation((async (key: string) => {
      if (key === 'checkin.scan') return { result: 'ADMITTED', bookingReference: 'SJB-3010-001050' };
      return { assets: {} };
    }) as never);

    withProviders(<CheckinScannerClient />);

    fireEvent.change(screen.getByLabelText(/Paste QR Token String/i), { target: { value: 'SJB1.validtokenpayload.signature' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify Check-in/i }));

    await waitFor(() => {
      expect(screen.getByText('ADMITTED')).toBeTruthy();
      expect(screen.getByText('SJB-3010-001050')).toBeTruthy();
    });
  });
});
