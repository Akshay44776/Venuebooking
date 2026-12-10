# Domain Events & Outbox Contract

Defined in [events.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/packages/shared/src/events.ts) and [services.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/packages/shared/src/services.ts).  
Relayed by [outbox.relay.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/src/common/outbox.relay.ts).

## Transactional Outbox + BullMQ
Producers insert into `outbox_events (type, payload)` inside the same database transaction as the state mutation. `OutboxRelay` polls `FOR UPDATE SKIP LOCKED` and enqueues each event with `jobId = outbox.id` to every BullMQ queue listed in `EVENT_ROUTES`.

## Event Types & Queue Fan-out
| Event Type | Target BullMQ Queues |
| --- | --- |
| `booking.submitted` | `notifications`, `approvals` |
| `booking.approval_needed` | `notifications` |
| `booking.approved` | `notifications`, `payments` |
| `booking.rejected` | `notifications` |
| `booking.changes_requested` | `notifications` |
| `booking.confirmed` | `notifications`, `pdf` |
| `booking.cancelled` | `notifications`, `payments` |
| `booking.expired` | `notifications` |
| `payment.captured` | `notifications`, `pdf` |
| `payment.failed` | `notifications` |
| `refund.processed` | `notifications` |
| `slot.released` | `waitlist` |

## Payload Rules
`BookingEventPayload` contains IDs and timestamps only (`bookingId`, `venueId`, `from`, `to`, `actorId`, `occurredAt` ISO-8601 UTC) — **never PII or secrets**.
