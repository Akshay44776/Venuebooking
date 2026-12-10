# Contract Requests — Phase 2 (Booking Engine)

Phase 0 froze `packages/shared/`, `apps/api/prisma/schema.prisma`, `apps/api/src/common/`, and `apps/api/src/common/mocks/` for downstream phases. The following contract additions and wiring cleanups are requested so Phase 2 features currently behind local routes, mocks, or service helpers can be exposed cleanly through `@sjbit/shared`.

## 1. Global Mock Token Swap (`apps/api/src/common/mocks/mocks.module.ts`)
- **`PRICING_SERVICE`**: Swap `MockPricingService` (which still returns fixed dummy totals) for `PricingEngineService` exported by `PricingModule` so all downstream modules inject the live Phase 2 integer-paise pricing engine through the shared `PRICING_SERVICE` token.
- **`STORAGE_SERVICE` & ClamAV**: Align `STORAGE_SERVICE` with `S3StorageService` (`MEDIA_STORAGE` in `MediaModule`) so `DocumentsModule` and `AntivirusService` do not need to import `MediaModule` directly.

## 2. Booking Hold & Reschedule Response Shapes (`packages/shared/src/schemas/booking.ts` & `packages/shared/src/contracts/api.ts`)
- **`HoldResponse`**: Include optional `serverTime: z.string().datetime()` in the JSON body alongside the HTTP `Date` header so client `<HoldTimer />` clock-skew calibration works cleanly even behind strict CORS `Access-Control-Expose-Headers` proxies.
- **`HoldBody` / `RescheduleBody`**: Add explicit `BookingTimeRange` alignment and optional `conflictWeeks` structured metadata on `409 SLOT_CONFLICT` responses when recurring series submissions fail (`series` conflict breakdown).

## 3. Document Listing, Download & Re-upload Routes (`packages/shared/src/contracts/api.ts`)
Currently implemented in `DocumentsService` and ready for route registration once Phase 0 unlocks `packages/shared/`:
- `GET /api/v1/bookings/:id/documents` -> `DocumentsService.listForBooking` (metadata + `scannedStatus`, owner/staff only)
- `GET /api/v1/documents/:id/download` -> `DocumentsService.getSignedDownloadUrl` (`403` whenever `scanned_status !== 'CLEAN'`, short-lived presigned URL only when `CLEAN`)
- `DELETE /api/v1/documents/:id` -> allow requester to replace/remove an uploaded document while booking is `HELD`, `DRAFT`, or `CHANGES_REQUESTED`

## 4. Waitlist Management & Booking Detail Route (`packages/shared/src/contracts/api.ts`)
- `GET /api/v1/waitlist` -> list the signed-in user's active waitlist entries (position + venue/time window) for `/my-bookings` and wizard recovery.
- `GET /api/v1/bookings/:id` -> single booking detail view (with pricing lines, document scan status, and recurrence series siblings), needed for deep links and Phase 3/4 handoffs; currently implemented on `BookingsService.getBooking(actor, id)` and pending Phase 0 contract registration.

## 5. Booking Events Envelope (`packages/shared/src/events/booking.events.ts` & `packages/shared/src/contracts/api.ts`)
- Ensure `events.stream` (`GET /api/v1/events`) accepts an optional `?venueId=` query filter in the shared schema (already handled in `AvailabilityController`) and strongly types SSE event names `slot.held`, `slot.booked`, and `slot.released`.
