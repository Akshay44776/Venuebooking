import type { AvailabilityResponse } from '@sjbit/shared';
import { describe, expect, it } from 'vitest';
import {
  buildDayHalfHourSlots,
  buildMonthCellsSummary,
  buildWeekDaysSummary,
  formatIstRangeLabel,
  isContiguousRangeFree,
  istDayMidnightUtcMs,
  istWindowForDay,
  shiftDateIst,
} from '@/components/calendar/calendar-slots';

describe('calendar-slots utilities (IST Asia/Kolkata)', () => {
  it('computes IST midnight UTC ms and shifts IST dates without DST drift', () => {
    // 2030-01-15 00:00 IST == 2030-01-14 18:30 UTC
    expect(new Date(istDayMidnightUtcMs('2030-01-15')).toISOString()).toBe('2030-01-14T18:30:00.000Z');
    expect(shiftDateIst('2030-01-15', 7)).toBe('2030-01-22');
    expect(istWindowForDay('2030-01-15')).toEqual({
      from: '2030-01-14T18:30:00.000Z',
      to: '2030-01-15T18:30:00.000Z',
    });
  });

  it('builds 30-min slots with blackout > booked > held > free precedence', () => {
    const dayStart = istDayMidnightUtcMs('2030-01-15');
    const availability: AvailabilityResponse = {
      venueId: 'venue-1',
      from: new Date(dayStart).toISOString(),
      to: new Date(dayStart + 24 * 3600_000).toISOString(),
      bufferMinutes: 0,
      busy: [
        // 08:00 - 09:00 IST held
        {
          start: new Date(dayStart + 8 * 3600_000).toISOString(),
          end: new Date(dayStart + 9 * 3600_000).toISOString(),
          kind: 'held',
        },
        // 08:30 - 09:30 IST booked (overrides held on 08:30-09:00)
        {
          start: new Date(dayStart + 8.5 * 3600_000).toISOString(),
          end: new Date(dayStart + 9.5 * 3600_000).toISOString(),
          kind: 'booked',
        },
        // 09:00 - 09:30 IST blackout (overrides booked on 09:00-09:30)
        {
          start: new Date(dayStart + 9 * 3600_000).toISOString(),
          end: new Date(dayStart + 9.5 * 3600_000).toISOString(),
          kind: 'blackout',
        },
      ],
    };

    const slots = buildDayHalfHourSlots({
      dateIst: '2030-01-15',
      openTime: '08:00',
      closeTime: '11:00',
      availability,
    });
    expect(slots).toHaveLength(6);
    expect(slots[0]?.label).toBe('08:00 – 08:30');
    expect(slots[0]?.state).toBe('held');
    expect(slots[1]?.state).toBe('booked');
    expect(slots[2]?.state).toBe('blackout');
    expect(slots[3]?.state).toBe('free');

    expect(isContiguousRangeFree(slots, 3, 5)).toBe(true);
    expect(isContiguousRangeFree(slots, 2, 4)).toBe(false);
  });

  it('builds 7-day week summary and Monday-first month grid', () => {
    const week = buildWeekDaysSummary({ anchorDateIst: '2030-01-16', openTime: '09:00', closeTime: '11:00' });
    expect(week).toHaveLength(7);
    expect(week[0]?.freeCount).toBe(4);

    const month = buildMonthCellsSummary({ monthYm: '2030-01', openTime: '09:00', closeTime: '11:00' });
    expect(month.length).toBeGreaterThanOrEqual(28);
    expect(month.filter((c) => c.inMonth)).toHaveLength(31);
    expect(formatIstRangeLabel('2030-01-15T03:30:00.000Z', '2030-01-15T05:30:00.000Z')).toContain('09:00–11:00 IST');
  });
});
