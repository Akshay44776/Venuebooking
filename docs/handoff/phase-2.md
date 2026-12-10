# Phase 2 Handoff Report — Booking Engine

## Summary
Phase 2 implements the complete Campus Venue Booking Engine across the API and Web workspaces without modifying Phase 0 frozen files: live availability & Redis-backed SSE stream, integer-paise tariff engine, atomic slot holds & 3-per-user cap, PostgreSQL `bookings_no_overlap` concurrency safety, single & weekly recurring booking creation, unpaid rescheduling, FIFO waitlist notifications without auto-booking, 30-second expiry/release background sweep, PDF/PNG/JPG permission letter presign with magic-byte + SHA-256 + ClamAV `INSTREAM` scanning, and the 4-step `/book` Stage Wizard (`<SlotGrid />`, `<ConsoleBackdrop />`, `<AvailabilityCalendar />`, `<HoldTimer />`, `<BookingStepper />`, `<BookingWizard />`).

## What Was Built

### Backend (`apps/api/src/modules/{availability,bookings,documents,waitlist,pricing}` & `apps/api/src/jobs/{expiry,antivirus}`)
1. **Availability & SSE (`modules/availability/`)**:
   - `GET /api/v1/venues/:id/availability`: returns `{ venueId, timeZone: 'Asia/Kolkata', busy[] }` covering active holds, pending/approved bookings (including buffer padding), and blackout windows without leaking requester PII.
   - `GET /api/v1/events`: Server-Sent Events stream publishing `slot.held`, `slot.booked`, and `slot.released` per venue via Redis Pub/Sub + local `EventEmitter`.
2. **Server-Authoritative Pricing Engine (`modules/pricing/`)**:
   - `GET /api/v1/pricing/estimate`: computes integer paise breakdowns (`pricing_rules` matching `INTERNAL`/`EXTERNAL`, `WEEKDAY`/`WEEKEND`/`ANY` in `Asia/Kolkata`, `HOUR`/`SESSION`, `CLEANING` fee, add-on validation, optional `system_settings['pricing.gst_percent']`, fallback to `venue.base_price_paise`) plus deposit rules (`depositPaise`, `depositBeforeApproval`).
3. **Bookings, Holds & Recurrence (`modules/bookings/`)**:
   - `POST /api/v1/bookings/hold` (`10/min` user throttle): validates operating hours & midnight-crossing in `Asia/Kolkata`, min/max duration, advance booking window, blackout ranges, per-user active hold cap (`3`), lazy expiry of elapsed holds, and creates a `10`-minute `HELD` booking guarded by `bookings_no_overlap` (`409 SLOT_CONFLICT`).
   - `DELETE /api/v1/bookings/:id/hold`: owner-only release via `BookingStateMachine` + `slot.released` publish.
   - `POST /api/v1/bookings`: finalizes a `HELD` slot (or atomically validates & inserts an entire weekly recurring series `FREQ=WEEKLY;COUNT=N` inside one transaction — any conflict rolls back cleanly with conflict week metadata), freezes server-computed `price_paise` and `deposit_paise`, and transitions to `SUBMITTED`.
   - `PATCH /api/v1/bookings/:id` (`DRAFT`/`CHANGES_REQUESTED`), `POST /api/v1/bookings/:id/reschedule` (unpaid only via `PAYMENT_STATUS_READER`, returns to `SUBMITTED`), and `GET /api/v1/bookings` (cursor-paginated list with IDOR isolation).
4. **Waitlist & Expiry Sweep (`modules/waitlist/`, `jobs/expiry/`)**:
   - `POST /api/v1/waitlist` & `DELETE /api/v1/waitlist/:id`: FIFO queue per `(venue_id, slot_range)`.
   - `ExpiryService`: 30s background sweep releasing expired `HELD` (`10m`), stale `CHANGES_REQUESTED` (`72h`), and unpaid `PAYMENT_PENDING` (`24h`) rows to `EXPIRED`, emitting `slot.released` and triggering FIFO `IN_APP` waitlist notifications (never auto-booking).
5. **Document Uploads & ClamAV (`modules/documents/`, `jobs/antivirus/`)**:
   - `POST /api/v1/bookings/:id/documents/presign`: enforces owner/staff access, `<= 5 MB`, `PDF`/`PNG`/`JPEG` MIME, and queues `QUEUES.antivirus`.
   - `AntivirusService`: downloads private object, verifies size, SHA-256, and `sniffDocumentMime()` magic bytes, streams via ClamAV TCP `INSTREAM` (port `3310`), deletes & marks `INFECTED`/`FAILED` on violation, and leaves `CLEAN` required before `DocumentsService.getSignedDownloadUrl()` returns a signed read URL.

### Frontend (`apps/web/src/app/(app)/book`, `apps/web/src/components/{calendar,booking}`, `apps/web/src/stories/`)
- `/book` (`BookingWizard` & `BookingStepper`): 4-step wizard (`1. Venue & Slot` -> `2. Event & Sponsor` -> `3. Tariff & Docs` -> `4. Submitted / Deposit`) with `sessionStorage` draft autosave, browser SHA-256 document presign + S3 upload, weekly recurrence selector, and Phase 4 `/pay` handoff link.
- `<AvailabilityCalendar />` & `<SlotGrid />` (Spec S8): Day/Week/Month IST calendar, live SSE updates, 30-min semantic `<table>` grid with pointer drag & keyboard selection, `<ConsoleBackdrop />` `F1` beam scaling, `300ms` crimson flash on `409`, and Waitlist CTA on booked rows.
- `<HoldTimer />` (Spec S9): Server-skew-calibrated 10-min SVG countdown ring, `F2-on`/`F2-off` stage dimmer lamp fade, final-minute crimson urgency pulse, and ARIA live announcements at `5:00`, `1:00`, `0:30`, `0:10`, and expiry.
