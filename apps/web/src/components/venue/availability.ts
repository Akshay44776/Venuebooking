/**
 * Availability helpers for browsing. The SERVER decides availability when someone actually books
 * (the booking constraint and BookingStateMachine); everything here only drives a browse-time hint
 * (the "available now" pill and the date filter) from the Phase 2 availability interface.
 *
 * Times: the API deals in UTC instants. Asia/Kolkata has been a fixed UTC+05:30 since 1945 (no
 * daylight saving), so a fixed offset is exact and needs no time-zone library.
 */
import { computeBlockedRange, type BusyBlock } from '@sjbit/shared';

export const IST_OFFSET_MINUTES = 330;
const MINUTE_MS = 60_000;

/**
 * [CONFIRM] Browse-time window for the date filter. The venue list does not carry per-venue opening
 * hours (VenueSummary has none), so the filter asks "is there a free stretch of at least
 * BROWSE_MIN_FREE_MINUTES between these hours?". The venue page uses the venue's real hours.
 */
export const BROWSE_DAY_OPEN_IST = '08:00';
export const BROWSE_DAY_CLOSE_IST = '20:00';
export const BROWSE_MIN_FREE_MINUTES = 60;

export interface UtcWindow {
  from: string;
  to: string;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

/** "2026-12-12" + "08:00" (Asia/Kolkata) -> UTC ISO instant, or null if either part is not a real date/time. */
export function istToUtcIso(date: string, time: string): string | null {
  const d = DATE_PATTERN.exec(date);
  const t = TIME_PATTERN.exec(time);
  if (!d || !t) return null;
  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [hour, minute] = [Number(t[1]), Number(t[2])];
  if (hour > 23 || minute > 59) return null;
  const utcMs = Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MINUTES * MINUTE_MS;
  if (Number.isNaN(utcMs)) return null;
  // Round trip: rejects overflowing dates such as 2026-02-31.
  const local = new Date(utcMs + IST_OFFSET_MINUTES * MINUTE_MS);
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day) return null;
  return new Date(utcMs).toISOString();
}

/** Today's date in Asia/Kolkata as YYYY-MM-DD. */
export function todayIst(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MINUTES * MINUTE_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD shifted by whole days (pure calendar arithmetic, so no zone issues). */
export function addDays(date: string, days: number): string {
  const d = DATE_PATTERN.exec(date);
  if (!d) return date;
  return new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + days)).toISOString().slice(0, 10);
}

/** UTC window covering [open, close) on one Asia/Kolkata date, or null if the inputs are not valid. */
export function istDayWindow(date: string, open: string, close: string): UtcWindow | null {
  const from = istToUtcIso(date, open);
  const to = istToUtcIso(date, close);
  if (!from || !to || Date.parse(to) <= Date.parse(from)) return null;
  return { from, to };
}

/** A short window starting at `now` rounded DOWN to 5 minutes, so the query key stays stable between renders. */
export function nowWindow(now: Date = new Date(), minutes = 60): UtcWindow {
  const step = 5 * MINUTE_MS;
  const start = Math.floor(now.getTime() / step) * step;
  return { from: new Date(start).toISOString(), to: new Date(start + minutes * MINUTE_MS).toISOString() };
}

type Interval = readonly [number, number];

/**
 * Busy blocks as [start, end) in epoch ms. A booked or held event also blocks the venue's buffer AFTER
 * it (same rule as the database trigger; see computeBlockedRange). Blackouts have no buffer.
 */
export function blockedIntervals(busy: readonly BusyBlock[], bufferMinutes: number): Interval[] {
  return busy.map((block) => {
    const range =
      block.kind === 'blackout'
        ? { start: block.start, end: block.end }
        : computeBlockedRange({ start: block.start, end: block.end }, bufferMinutes);
    return [Date.parse(range.start), Date.parse(range.end)] as const;
  });
}

/** True when no busy block covers the given instant. */
export function isFreeAt(busy: readonly BusyBlock[], bufferMinutes: number, at: Date): boolean {
  const t = at.getTime();
  return !blockedIntervals(busy, bufferMinutes).some(([start, end]) => start <= t && t < end);
}

/** True when some gap of at least `minMinutes` is free inside [from, to). */
export function hasFreeWindow(
  busy: readonly BusyBlock[],
  bufferMinutes: number,
  from: string,
  to: string,
  minMinutes: number,
): boolean {
  const windowStart = Date.parse(from);
  const windowEnd = Date.parse(to);
  if (!(windowEnd > windowStart)) return false;
  const need = minMinutes * MINUTE_MS;
  const clipped = blockedIntervals(busy, bufferMinutes)
    .map(([s, e]) => [Math.max(s, windowStart), Math.min(e, windowEnd)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let cursor = windowStart;
  for (const [s, e] of clipped) {
    if (s - cursor >= need) return true;
    cursor = Math.max(cursor, e);
  }
  return windowEnd - cursor >= need;
}
