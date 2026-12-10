import type { BookingStatus } from './enums';

/**
 * THE booking transition allow-list. Booking status changes ONLY through BookingStateMachine
 * (apps/api/src/modules/booking-state), which reads this table. Anything not listed is forbidden.
 *
 * Time-driven transitions (done by jobs, owner phase 2):
 *   HELD -> EXPIRED              10 minute hold lapsed
 *   SUBMITTED -> EXPIRED         required deposit unpaid for 24h
 *   CHANGES_REQUESTED -> EXPIRED no reply for 72h
 *   PAYMENT_PENDING -> EXPIRED   unpaid for 24h
 * Releasing a hold early (DELETE /bookings/hold/:id) is HELD -> EXPIRED as well.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<BookingStatus, readonly BookingStatus[]>> = {
  DRAFT: ['HELD'],
  HELD: ['SUBMITTED', 'EXPIRED'],
  SUBMITTED: ['UNDER_REVIEW', 'CANCELLED', 'EXPIRED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'SUBMITTED', 'CANCELLED'],
  CHANGES_REQUESTED: ['SUBMITTED', 'CANCELLED', 'EXPIRED'],
  APPROVED: ['PAYMENT_PENDING', 'CONFIRMED', 'SUBMITTED', 'CANCELLED'],
  PAYMENT_PENDING: ['CONFIRMED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'CANCELLED', 'NO_SHOW'],
  COMPLETED: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export const TERMINAL_STATUSES: readonly BookingStatus[] = (
  Object.entries(ALLOWED_TRANSITIONS) as [BookingStatus, readonly BookingStatus[]][]
)
  .filter(([, to]) => to.length === 0)
  .map(([from]) => from);

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  ALLOWED_TRANSITIONS[from].includes(to);

/** Every legal (from, to) pair, flattened. Used by tests and the generated contract docs. */
export const allTransitionPairs = (): Array<[BookingStatus, BookingStatus]> =>
  (Object.entries(ALLOWED_TRANSITIONS) as [BookingStatus, readonly BookingStatus[]][]).flatMap(
    ([from, tos]) => tos.map((to): [BookingStatus, BookingStatus] => [from, to]),
  );
