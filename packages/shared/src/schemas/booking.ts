/** Phase 2: availability, pricing, bookings, documents, waitlist. */
import { z } from 'zod';
import { BOOKING_STATUSES, SCAN_STATUSES } from '../enums';
import { Id, Instant, PageQuery, Paise, TimeRangeSchema } from './common';

export const AvailabilityQuery = z.strictObject({ from: Instant, to: Instant });
export const BusyBlock = z.object({ start: Instant, end: Instant, kind: z.enum(['booked', 'held', 'blackout']) });
export const AvailabilityResponse = z.object({ venueId: Id, from: Instant, to: Instant, bufferMinutes: z.int(), busy: z.array(BusyBlock) });
export type AvailabilityResponse = z.infer<typeof AvailabilityResponse>;
export type BusyBlock = z.infer<typeof BusyBlock>;

export const Addon = z.strictObject({ code: z.string().min(1).max(60), quantity: z.int().positive().max(1000) });
/** The server alone prices bookings: no amount is ever accepted from the client. */
export const PricingQuery = z.strictObject({ venueId: Id, start: Instant, end: Instant, addons: z.string().max(500).optional() });
export const PriceLine = z.object({ label: z.string(), amountPaise: Paise });
export const PriceEstimate = z.object({ lines: z.array(PriceLine), totalPaise: Paise, depositPaise: Paise, depositBeforeApproval: z.boolean() });
export type PriceEstimate = z.infer<typeof PriceEstimate>;

export const BookingSchema = z.object({
  id: Id, reference: z.string(), venueId: Id, requesterId: Id, sponsorId: Id.nullable(), clubId: Id.nullable(),
  title: z.string(), description: z.string().nullable(), organiser: z.string().nullable(), eventType: z.string().nullable(),
  expectedAttendance: z.int().nullable(), status: z.enum(BOOKING_STATUSES), time: TimeRangeSchema,
  seriesId: Id.nullable(), pricePaise: Paise, depositPaise: Paise, holdExpiresAt: Instant.nullable(),
  createdAt: Instant, updatedAt: Instant,
});
export type Booking = z.infer<typeof BookingSchema>;
export const BookingListQuery = PageQuery.extend({ status: z.enum(BOOKING_STATUSES).optional(), venueId: Id.optional() });

export const HoldBody = z.strictObject({ venueId: Id, time: TimeRangeSchema });
export const HoldResponse = z.object({ bookingId: Id, holdExpiresAt: Instant });

const details = {
  title: z.string().min(3).max(160),
  description: z.string().max(4000).optional(),
  organiser: z.string().max(160).optional(),
  eventType: z.string().max(80).optional(),
  expectedAttendance: z.int().nonnegative().max(100000).optional(),
  sponsorId: Id.optional(), // required for students; enforced in the service
  clubId: Id.optional(),
  addons: z.array(Addon).max(20).optional(),
};
/** Turns a held slot into a submitted booking. */
export const BookingCreateBody = z.strictObject({ holdId: Id, ...details, recurrenceRule: z.string().max(200).optional() });
export const BookingUpdateBody = z.strictObject(details).partial();
export const RescheduleBody = z.strictObject({ time: TimeRangeSchema, reason: z.string().max(500).optional() });

export const DocumentPresignBody = z.strictObject({
  fileName: z.string().min(1).max(200),
  mime: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  sizeBytes: z.int().positive().max(10 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const DocumentSchema = z.object({ id: Id, originalName: z.string(), mime: z.string(), sizeBytes: z.int(), scanStatus: z.enum(SCAN_STATUSES) });

export const WaitlistBody = z.strictObject({ venueId: Id, time: TimeRangeSchema });
export const WaitlistEntry = z.object({ id: Id, venueId: Id, time: TimeRangeSchema, notifiedAt: Instant.nullable() });

/** Server-sent event on GET /events. */
export const SlotStreamEvent = z.object({ type: z.enum(['slot.held', 'slot.booked', 'slot.released']), venueId: Id, start: Instant, end: Instant });
