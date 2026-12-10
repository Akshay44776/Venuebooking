/** Time helpers. Everything is UTC instants; display conversion to Asia/Kolkata happens in the web app only. */

export const DISPLAY_TIME_ZONE = 'Asia/Kolkata' as const;

export interface TimeRange {
  /** inclusive, ISO-8601 UTC */
  start: string;
  /** exclusive, ISO-8601 UTC */
  end: string;
}

/**
 * blocked_range = [start, end + buffer). The buffer is added on ONE side only (after the event).
 * Padding both sides would force a gap of twice the buffer between back-to-back events.
 * The database trigger `bookings_set_blocked_range` computes the same value; this function is for
 * previews (availability grids) and tests, never for writing blocked_range.
 */
export const computeBlockedRange = (range: TimeRange, bufferMinutes: number): TimeRange => {
  const end = new Date(range.end).getTime() + bufferMinutes * 60_000;
  return { start: range.start, end: new Date(end).toISOString() };
};

/** Two half-open ranges overlap iff each starts before the other ends. */
export const rangesOverlap = (a: TimeRange, b: TimeRange): boolean =>
  new Date(a.start).getTime() < new Date(b.end).getTime() &&
  new Date(b.start).getTime() < new Date(a.end).getTime();
