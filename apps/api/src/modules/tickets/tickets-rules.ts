import { createHmac, timingSafeEqual } from 'node:crypto';
import { DISPLAY_TIME_ZONE } from '@sjbit/shared';
import { createEvent, type EventAttributes } from 'ics';

export interface QrTokenPayload {
  /** booking id */
  bid: string;
  /** venue id */
  vid: string;
  /** booking reference */
  ref: string;
  /** start ms UTC */
  s: number;
  /** end ms UTC */
  e: number;
}

/**
 * Signs a compact QR gate-pass token containing NO personal data (IDs, ref, and time window only).
 * Format: SJB1.<base64url(payload)>.<hmacSha256Hex>
 */
export function createSignedQrToken(
  input: { bookingId: string; venueId: string; reference: string; startIso: string; endIso: string },
  secret: string,
): string {
  const payload: QrTokenPayload = {
    bid: input.bookingId,
    vid: input.venueId,
    ref: input.reference,
    s: Date.parse(input.startIso),
    e: Date.parse(input.endIso),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(`SJB1.${encoded}`).digest('base64url');
  return `SJB1.${encoded}.${sig}`;
}

export function verifySignedQrToken(token: string, secret: string): QrTokenPayload | null {
  const clean = token.trim();
  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== 'SJB1' || !parts[1] || !parts[2]) return null;

  const expectedSig = createHmac('sha256', secret).update(`SJB1.${parts[1]}`).digest('base64url');
  const a = Buffer.from(parts[2], 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Partial<QrTokenPayload>;
    if (
      typeof parsed.bid !== 'string' ||
      typeof parsed.vid !== 'string' ||
      typeof parsed.ref !== 'string' ||
      typeof parsed.s !== 'number' ||
      typeof parsed.e !== 'number'
    ) {
      return null;
    }
    return parsed as QrTokenPayload;
  } catch {
    return null;
  }
}

export function formatIstStamp(iso: string): string {
  const d = new Date(iso);
  const dFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: DISPLAY_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const tFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: DISPLAY_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${dFmt.format(d)} · ${tFmt.format(d)} IST`;
}

export function buildIcsContent(input: {
  bookingId: string;
  reference: string;
  title: string;
  venueName: string;
  startIso: string;
  endIso: string;
}): string {
  const s = new Date(input.startIso);
  const e = new Date(input.endIso);
  const attrs: EventAttributes = {
    uid: `${input.bookingId}@sjbit-venue.local`,
    title: `${input.title} (${input.reference})`,
    location: `SJBIT Campus — ${input.venueName}`,
    description: `Confirmed venue reservation ${input.reference} at ${input.venueName}. Present your QR ticket at the gate.`,
    start: [s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate(), s.getUTCHours(), s.getUTCMinutes()],
    startInputType: 'utc',
    startOutputType: 'utc',
    end: [e.getUTCFullYear(), e.getUTCMonth() + 1, e.getUTCDate(), e.getUTCHours(), e.getUTCMinutes()],
    endInputType: 'utc',
    endOutputType: 'utc',
    status: 'CONFIRMED',
  };
  const { error, value } = createEvent(attrs);
  if (error || !value) {
    throw error ?? new Error('Failed to generate ICS calendar file');
  }
  return value;
}
