import type { BusyBlock } from '@sjbit/shared';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  hasFreeWindow,
  isFreeAt,
  istDayWindow,
  istToUtcIso,
  nowWindow,
  todayIst,
} from '@/components/venue/availability';
import { formatMinutes, formatPaise, formatWallClock } from '@/components/venue/format';

const busy = (start: string, end: string, kind: BusyBlock['kind'] = 'booked'): BusyBlock => ({ start, end, kind });

describe('Asia/Kolkata conversion', () => {
  it('converts IST wall-clock to UTC (UTC+05:30, no DST)', () => {
    expect(istToUtcIso('2026-12-12', '08:00')).toBe('2026-12-12T02:30:00.000Z');
    expect(istToUtcIso('2026-12-12', '00:00')).toBe('2026-12-11T18:30:00.000Z');
    expect(istToUtcIso('2026-07-01', '12:15')).toBe('2026-07-01T06:45:00.000Z');
  });

  it.each([
    ['2026-02-31', '08:00'],
    ['2026-13-01', '08:00'],
    ['2026-12-12', '24:00'],
    ['2026-12-12', '08:60'],
    ['12-12-2026', '08:00'],
    ['2026-12-12', '8:00'],
    ['', ''],
  ])('rejects %s %s', (date, time) => {
    expect(istToUtcIso(date, time)).toBeNull();
  });

  it('knows today in IST, including just after UTC midnight boundaries', () => {
    expect(todayIst(new Date('2026-12-10T20:00:00Z'))).toBe('2026-12-11');
    expect(todayIst(new Date('2026-12-10T10:00:00Z'))).toBe('2026-12-10');
  });

  it('adds whole days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('nonsense', 3)).toBe('nonsense');
  });

  it('builds a day window and refuses a reversed one', () => {
    expect(istDayWindow('2026-12-12', '08:00', '20:00')).toEqual({
      from: '2026-12-12T02:30:00.000Z',
      to: '2026-12-12T14:30:00.000Z',
    });
    expect(istDayWindow('2026-12-12', '20:00', '08:00')).toBeNull();
    expect(istDayWindow('bad', '08:00', '20:00')).toBeNull();
  });

  it('rounds "now" down to 5 minutes so the cache key is stable', () => {
    expect(nowWindow(new Date('2026-12-10T10:07:42Z'))).toEqual({
      from: '2026-12-10T10:05:00.000Z',
      to: '2026-12-10T11:05:00.000Z',
    });
    expect(nowWindow(new Date('2026-12-10T10:09:59Z'), 30).to).toBe('2026-12-10T10:35:00.000Z');
  });
});

describe('isFreeAt (the "available now" pill)', () => {
  const blocks = [busy('2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z')];

  it('is busy during an event and during the buffer after it, free right after', () => {
    expect(isFreeAt(blocks, 15, new Date('2026-12-10T10:30:00Z'))).toBe(false);
    expect(isFreeAt(blocks, 15, new Date('2026-12-10T11:10:00Z'))).toBe(false);
    expect(isFreeAt(blocks, 15, new Date('2026-12-10T11:15:00Z'))).toBe(true);
  });

  it('is free before an event (buffer is AFTER only) and when nothing is booked', () => {
    expect(isFreeAt(blocks, 15, new Date('2026-12-10T09:50:00Z'))).toBe(true);
    expect(isFreeAt([], 15, new Date())).toBe(true);
  });

  it('does not add a buffer after a blackout', () => {
    const blackout = [busy('2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z', 'blackout')];
    expect(isFreeAt(blackout, 30, new Date('2026-12-10T10:59:00Z'))).toBe(false);
    expect(isFreeAt(blackout, 30, new Date('2026-12-10T11:00:00Z'))).toBe(true);
  });

  it('treats held slots like booked ones', () => {
    const held = [busy('2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z', 'held')];
    expect(isFreeAt(held, 0, new Date('2026-12-10T10:30:00Z'))).toBe(false);
  });
});

describe('hasFreeWindow (the date filter hint)', () => {
  const from = '2026-12-12T02:30:00.000Z'; // 08:00 IST
  const to = '2026-12-12T14:30:00.000Z'; // 20:00 IST

  it('is free when nothing is booked', () => {
    expect(hasFreeWindow([], 15, from, to, 60)).toBe(true);
  });

  it('is not free when one block covers the whole window', () => {
    expect(hasFreeWindow([busy('2026-12-12T00:00:00Z', '2026-12-12T23:00:00Z')], 0, from, to, 60)).toBe(false);
  });

  it('finds a gap between events and measures it against the minimum', () => {
    const blocks = [busy('2026-12-12T02:30:00Z', '2026-12-12T05:00:00Z'), busy('2026-12-12T06:00:00Z', '2026-12-12T14:30:00Z')];
    expect(hasFreeWindow(blocks, 0, from, to, 60)).toBe(true);
    expect(hasFreeWindow(blocks, 0, from, to, 61)).toBe(false);
  });

  it('lets the buffer eat the gap', () => {
    const blocks = [busy('2026-12-12T02:30:00Z', '2026-12-12T05:00:00Z'), busy('2026-12-12T06:00:00Z', '2026-12-12T14:30:00Z')];
    expect(hasFreeWindow(blocks, 15, from, to, 60)).toBe(false);
    expect(hasFreeWindow(blocks, 15, from, to, 45)).toBe(true);
  });

  it('uses free time at the start or the end of the window, and merges overlapping blocks', () => {
    expect(hasFreeWindow([busy('2026-12-12T04:00:00Z', '2026-12-12T14:30:00Z')], 0, from, to, 60)).toBe(true);
    expect(hasFreeWindow([busy('2026-12-12T02:30:00Z', '2026-12-12T13:00:00Z')], 0, from, to, 60)).toBe(true);
    const overlapping = [busy('2026-12-12T02:30:00Z', '2026-12-12T08:00:00Z'), busy('2026-12-12T05:00:00Z', '2026-12-12T14:30:00Z')];
    expect(hasFreeWindow(overlapping, 0, from, to, 1)).toBe(false);
  });

  it('is false for an empty or reversed window', () => {
    expect(hasFreeWindow([], 0, to, from, 60)).toBe(false);
    expect(hasFreeWindow([], 0, from, from, 60)).toBe(false);
  });
});

describe('formatting', () => {
  it('formats integer paise as rupees', () => {
    expect(formatPaise(0)).toBe('₹0');
    expect(formatPaise(150_000)).toBe('₹1,500');
    expect(formatPaise(150_050)).toBe('₹1,500.50');
    expect(formatPaise(5)).toBe('₹0.05');
    expect(formatPaise(10_000_000)).toBe('₹1,00,000');
  });

  it('formats durations and wall-clock times', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(120)).toBe('2 h');
    expect(formatMinutes(90)).toBe('1 h 30 min');
    expect(formatWallClock('09:30')).toBe('9:30 am');
    expect(formatWallClock('00:00')).toBe('12:00 am');
    expect(formatWallClock('12:05:00')).toBe('12:05 pm');
    expect(formatWallClock('18:00')).toBe('6:00 pm');
  });
});
