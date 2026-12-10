import { ApiException } from '../../common/errors';

export const HOLD_MINUTES = 10;
export const MAX_ACTIVE_HOLDS_PER_USER = 3;
export const DEFAULT_MAX_RECURRENCE_WEEKS = 12;
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export interface VenueConstraintSpec {
  openTime: string; // HH:MM in Asia/Kolkata
  closeTime: string; // HH:MM in Asia/Kolkata
  minMinutes: number;
  maxMinutes: number;
  advanceDays: number;
  bufferMinutes: number;
}

export interface IstParts {
  date: string; // YYYY-MM-DD
  minutesOfDay: number; // 0..1439
}

const parseClockMinutes = (hhmm: string): number => {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr ?? 0) * 60 + Number(mStr ?? 0);
};

/** Returns calendar date and minute-of-day in Asia/Kolkata (UTC+05:30). */
export function toIstParts(msUtc: number): IstParts {
  const ist = new Date(msUtc + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return {
    date: `${year}-${month}-${day}`,
    minutesOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

/**
 * Validates that a booking slot falls strictly inside the venue's Asia/Kolkata operating hours on
 * a single IST calendar day, honours min/max duration, is not in the past, and is within advanceDays.
 */
export function assertBookingWindowAllowed(
  range: { start: string; end: string },
  venue: VenueConstraintSpec,
  nowMs = Date.now(),
): void {
  const startMs = Date.parse(range.start);
  const endMs = Date.parse(range.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new ApiException('VALIDATION_FAILED', 'End time must be after start time.', [
      { path: 'body.time.end', message: 'End must be after start' },
    ]);
  }

  if (startMs < nowMs - 30_000) {
    throw new ApiException('VALIDATION_FAILED', 'Cannot hold or book a slot in the past.', [
      { path: 'body.time.start', message: 'Slot is in the past' },
    ]);
  }

  const durationMinutes = (endMs - startMs) / 60_000;
  if (!Number.isInteger(durationMinutes) || durationMinutes < venue.minMinutes || durationMinutes > venue.maxMinutes) {
    throw new ApiException(
      'VALIDATION_FAILED',
      `Booking length must be between ${venue.minMinutes} and ${venue.maxMinutes} minutes.`,
      [{ path: 'body.time', message: 'Duration outside venue limits' }],
    );
  }

  if (venue.advanceDays > 0 && endMs > nowMs + venue.advanceDays * DAY_MS) {
    throw new ApiException(
      'VALIDATION_FAILED',
      `Bookings can be made at most ${venue.advanceDays} days in advance.`,
      [{ path: 'body.time.end', message: 'Beyond advance booking window' }],
    );
  }

  const startIst = toIstParts(startMs);
  // Treat exact midnight 00:00 of the immediately following IST date cleanly when closeTime is '24:00' or '23:59'.
  const endMinusOne = toIstParts(endMs - 1);
  const openMin = parseClockMinutes(venue.openTime);
  const closeMin = parseClockMinutes(venue.closeTime);
  const endIst = toIstParts(endMs);

  if (startIst.date !== endMinusOne.date) {
    throw new ApiException('VALIDATION_FAILED', 'Bookings cannot cross midnight (Asia/Kolkata).', [
      { path: 'body.time.end', message: 'Crosses IST midnight' },
    ]);
  }

  const effectiveEndMin = endIst.date !== startIst.date ? 24 * 60 : endIst.minutesOfDay;
  if (startIst.minutesOfDay < openMin || effectiveEndMin > closeMin) {
    throw new ApiException(
      'VALIDATION_FAILED',
      `Slot must stay within venue operating hours (${venue.openTime}–${venue.closeTime} IST).`,
      [{ path: 'body.time', message: 'Outside venue operating hours' }],
    );
  }
}

/**
 * Expands a weekly recurrence expression (`FREQ=WEEKLY;COUNT=4` or `WEEKLY:4`) into UTC slots.
 * Asia/Kolkata has no DST transitions, so exact 7-day shifts preserve wall-clock IST hours.
 */
export function expandWeeklyRecurrence(
  base: { start: string; end: string },
  rule: string,
  maxOccurrences = DEFAULT_MAX_RECURRENCE_WEEKS,
): Array<{ start: string; end: string }> {
  const clean = rule.trim().toUpperCase();
  if (!clean) return [base];

  let count = 2;
  let intervalWeeks = 1;

  if (/^WEEKLY(?::(\d+))?$/.test(clean)) {
    const m = /^WEEKLY(?::(\d+))?$/.exec(clean);
    if (m?.[1]) count = Number(m[1]);
  } else {
    const parts = new Map<string, string>();
    for (const token of clean.split(';')) {
      const eq = token.indexOf('=');
      if (eq <= 0) {
        throw new ApiException('VALIDATION_FAILED', 'Invalid recurrence rule.', [
          { path: 'body.recurrenceRule', message: 'Malformed RRULE' },
        ]);
      }
      parts.set(token.slice(0, eq).trim(), token.slice(eq + 1).trim());
    }
    if (parts.get('FREQ') !== 'WEEKLY') {
      throw new ApiException('VALIDATION_FAILED', 'Only weekly recurring bookings (FREQ=WEEKLY) are supported.', [
        { path: 'body.recurrenceRule', message: 'Unsupported frequency' },
      ]);
    }
    if (parts.has('COUNT')) count = Number(parts.get('COUNT'));
    if (parts.has('INTERVAL')) intervalWeeks = Number(parts.get('INTERVAL'));
  }

  if (!Number.isInteger(count) || count < 1 || count > maxOccurrences) {
    throw new ApiException(
      'VALIDATION_FAILED',
      `Recurring bookings allow between 1 and ${maxOccurrences} weekly occurrences.`,
      [{ path: 'body.recurrenceRule', message: 'Occurrence count out of range' }],
    );
  }
  if (!Number.isInteger(intervalWeeks) || intervalWeeks < 1 || intervalWeeks > 4) {
    throw new ApiException('VALIDATION_FAILED', 'Recurrence interval must be between 1 and 4 weeks.', [
      { path: 'body.recurrenceRule', message: 'Invalid interval' },
    ]);
  }

  const startMs = Date.parse(base.start);
  const endMs = Date.parse(base.end);
  const stepMs = intervalWeeks * 7 * DAY_MS;

  return Array.from({ length: count }, (_, idx) => ({
    start: new Date(startMs + idx * stepMs).toISOString(),
    end: new Date(endMs + idx * stepMs).toISOString(),
  }));
}

/** Strips HTML angle brackets and control characters while keeping plain text readable. */
export function cleanBookingText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (ch === '<' || ch === '>') continue;
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += ch;
    }
  }
  const trimmed = out.trim();
  return trimmed.length > 0 ? trimmed : null;
}
