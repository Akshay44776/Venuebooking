# Booking State Machine Contract

Implemented in [booking-transitions.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/packages/shared/src/booking-transitions.ts) and [booking-state-machine.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/src/modules/booking-state/booking-state-machine.ts).

**Rule**: `bookings.status` may ONLY be mutated via `BookingStateMachine.transition(tx, input)`.

## Statuses (13)
- **Blocking (7)**: `HELD`, `SUBMITTED`, `UNDER_REVIEW`, `CHANGES_REQUESTED`, `APPROVED`, `PAYMENT_PENDING`, `CONFIRMED`
- **Non-blocking (6)**: `DRAFT`, `COMPLETED`, `REJECTED`, `EXPIRED`, `CANCELLED`, `NO_SHOW`
- **Terminal (5)**: `COMPLETED`, `REJECTED`, `EXPIRED`, `CANCELLED`, `NO_SHOW`

## Allowed Transitions (24)
| From | Allowed `To` |
| --- | --- |
| `DRAFT` | `HELD` |
| `HELD` | `SUBMITTED`, `EXPIRED` |
| `SUBMITTED` | `UNDER_REVIEW`, `CANCELLED`, `EXPIRED` |
| `UNDER_REVIEW` | `APPROVED`, `REJECTED`, `CHANGES_REQUESTED`, `SUBMITTED`, `CANCELLED` |
| `CHANGES_REQUESTED` | `SUBMITTED`, `CANCELLED`, `EXPIRED` |
| `APPROVED` | `PAYMENT_PENDING`, `CONFIRMED`, `SUBMITTED`, `CANCELLED` |
| `PAYMENT_PENDING` | `CONFIRMED`, `EXPIRED`, `CANCELLED` |
| `CONFIRMED` | `COMPLETED`, `CANCELLED`, `NO_SHOW` |

## Execution Guarantees
1. Acquires row lock (`SELECT status, venue_id FROM bookings WHERE id = $1 FOR UPDATE`).
2. Checks `canTransition(from, to)` against `ALLOWED_TRANSITIONS`.
3. Executes `UPDATE` inside `SAVEPOINT booking_transition`; `23P01` rolls back the savepoint and throws `SlotConflictError` (HTTP 409) without aborting the outer transaction.
4. Inserts an append-only row into `audit_log` and domain event row(s) into `outbox_events` in the same transaction.
