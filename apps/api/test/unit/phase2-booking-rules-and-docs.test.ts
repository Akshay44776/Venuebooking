import { describe, expect, it } from 'vitest';
import { ApiException } from '../../src/common/errors';
import {
  assertBookingWindowAllowed,
  cleanBookingText,
  expandWeeklyRecurrence,
  type VenueConstraintSpec,
} from '../../src/modules/bookings/booking-rules';
import { sha256HexBuffer, sniffDocumentMime } from '../../src/modules/documents/doc-sniff';

const VENUE: VenueConstraintSpec = {
  openTime: '08:00',
  closeTime: '22:00',
  minMinutes: 60,
  maxMinutes: 480,
  advanceDays: 90,
  bufferMinutes: 30,
};

// Fixed reference clock: 2026-10-10T00:00:00.000Z
const NOW_MS = Date.parse('2026-10-10T00:00:00.000Z');

describe('Phase 2 booking rules & document sniffing', () => {
  it('accepts valid Asia/Kolkata slot inside operating hours and rejects midnight crossing', () => {
    // 2026-10-15 10:00..12:00 IST -> 04:30..06:30 UTC
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T06:30:00.000Z' },
        VENUE,
        NOW_MS,
      ),
    ).not.toThrow();

    // Outside openHours: 20:30..22:30 IST (closes at 22:00)
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-15T15:00:00.000Z', end: '2026-10-15T17:00:00.000Z' },
        VENUE,
        NOW_MS,
      ),
    ).toThrow(ApiException);

    // Crosses IST midnight: 23:30..00:30 IST even on a 24h venue
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-15T18:00:00.000Z', end: '2026-10-15T19:00:00.000Z' },
        { ...VENUE, openTime: '00:00', closeTime: '24:00' },
        NOW_MS,
      ),
    ).toThrow(ApiException);
  });

  it('allows slots ending exactly at IST midnight (24:00) when closeTime is 24:00', () => {
    // 22:00..24:00 IST on 2026-10-15 -> 16:30Z..18:30Z
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-15T16:30:00.000Z', end: '2026-10-15T18:30:00.000Z' },
        { ...VENUE, openTime: '08:00', closeTime: '24:00' },
        NOW_MS,
      ),
    ).not.toThrow();
  });

  it('enforces min/max duration, past-slot check, and advanceDays limit', () => {
    // Past slot
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-09T04:30:00.000Z', end: '2026-10-09T05:30:00.000Z' },
        VENUE,
        NOW_MS,
      ),
    ).toThrow(ApiException);

    // Too short (30m < 60m)
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T05:00:00.000Z' },
        VENUE,
        NOW_MS,
      ),
    ).toThrow(ApiException);

    // Too far in future (> 90 days)
    expect(() =>
      assertBookingWindowAllowed(
        { start: '2027-02-15T04:30:00.000Z', end: '2027-02-15T05:30:00.000Z' },
        VENUE,
        NOW_MS,
      ),
    ).toThrow(ApiException);
  });

  it('expands weekly recurrence rules and rejects unsupported frequencies or huge counts', () => {
    const slots = expandWeeklyRecurrence(
      { start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T06:30:00.000Z' },
      'FREQ=WEEKLY;COUNT=3;INTERVAL=1',
      12,
    );
    expect(slots).toHaveLength(3);
    expect(slots[1]?.start).toBe('2026-10-22T04:30:00.000Z');
    expect(slots[2]?.start).toBe('2026-10-29T04:30:00.000Z');

    expect(expandWeeklyRecurrence({ start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T06:30:00.000Z' }, 'WEEKLY:2')).toHaveLength(2);

    expect(() =>
      expandWeeklyRecurrence({ start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T06:30:00.000Z' }, 'FREQ=DAILY;COUNT=4'),
    ).toThrow(ApiException);

    expect(() =>
      expandWeeklyRecurrence({ start: '2026-10-15T04:30:00.000Z', end: '2026-10-15T06:30:00.000Z' }, 'FREQ=WEEKLY;COUNT=99', 12),
    ).toThrow(ApiException);
  });

  it('strips HTML angle brackets and control chars cleanly via cleanBookingText', () => {
    expect(cleanBookingText('  Annual <script>alert(1)</script> Symposium\u0000  ')).toBe('Annual scriptalert(1)/script Symposium');
    expect(cleanBookingText('   <>   ')).toBeNull();
  });

  it('sniffs PDF/PNG/JPEG magic bytes strictly and rejects SVG/HTML/EXE/renamed bytes', () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const exe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00');

    expect(sniffDocumentMime(pdf)).toBe('application/pdf');
    expect(sniffDocumentMime(png)).toBe('image/png');
    expect(sniffDocumentMime(jpg)).toBe('image/jpeg');
    expect(sniffDocumentMime(svg)).toBeNull();
    expect(sniffDocumentMime(exe)).toBeNull();
    expect(sniffDocumentMime(Buffer.from('short'))).toBeNull();
    expect(sha256HexBuffer(pdf)).toMatch(/^[a-f0-9]{64}$/);
  });
});
