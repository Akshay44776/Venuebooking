import type { BookingStatus } from './enums';
import { isBlockingStatus } from './enums';

/**
 * Domain events, published through the transactional outbox (outbox_events) to BullMQ.
 * Producers write the outbox row in the SAME transaction as the state change; a relay publishes it.
 */
export const DOMAIN_EVENT_TYPES = [
  'booking.submitted',
  'booking.approval_needed',
  'booking.approved',
  'booking.rejected',
  'booking.changes_requested',
  'booking.confirmed',
  'booking.cancelled',
  'booking.expired',
  'payment.captured',
  'payment.failed',
  'refund.processed',
  'slot.released',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

/** Payload of every booking.* event and slot.released. No personal data, ids only. */
export interface BookingEventPayload {
  bookingId: string;
  venueId: string;
  from: BookingStatus;
  to: BookingStatus;
  actorId: string | null;
  occurredAt: string; // ISO-8601 UTC
}

/** Which event(s) a booking transition emits. BookingStateMachine uses this; nothing else may. */
export const eventsForTransition = (from: BookingStatus, to: BookingStatus): DomainEventType[] => {
  const out: DomainEventType[] = [];
  switch (to) {
    case 'SUBMITTED': out.push('booking.submitted'); break;
    case 'UNDER_REVIEW': out.push('booking.approval_needed'); break;
    case 'APPROVED': out.push('booking.approved'); break;
    case 'REJECTED': out.push('booking.rejected'); break;
    case 'CHANGES_REQUESTED': out.push('booking.changes_requested'); break;
    case 'CONFIRMED': out.push('booking.confirmed'); break;
    case 'CANCELLED': out.push('booking.cancelled'); break;
    case 'EXPIRED': out.push('booking.expired'); break;
    default: break;
  }
  if (isBlockingStatus(from) && !isBlockingStatus(to)) out.push('slot.released');
  return out;
};
