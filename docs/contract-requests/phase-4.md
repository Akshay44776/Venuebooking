# Contract Requests — Phase 4 (Payments, Tickets and Check-in)

Phase 0 froze `packages/shared/`, `apps/api/prisma/schema.prisma`, `apps/api/src/common/`, and `apps/api/src/common/mocks/` for downstream phases. The following contract additions and cross-phase wiring cleanups are requested.

## 1. Global PaymentStatusReader Token Swap (`apps/api/src/common/mocks/mocks.module.ts`)
- Swap `MockPaymentStatusReader` bound to `PAYMENT_STATUS_READER` for `PaymentsService` exported by `PaymentsModule` so Phase 2 (`BookingsService.reschedule`), Phase 3 (`ApprovalsService.initiateForBooking` & `decide`), and other modules read live captured Razorpay payments rather than the Phase 0 empty mock.

## 2. Reconcile vs Expiry Responsibility (`apps/api/src/jobs/expiry/expiry.service.ts`)
- Remove the duplicate `b.status = 'PAYMENT_PENDING' AND b.updated_at <= now() - interval '24 hours'` sweep from Phase 2's `ExpiryService.runExpirySweep()` so **only Phase 4's `ReconciliationService`** expires unpaid 24-hour `PAYMENT_PENDING` (and deposit-first `SUBMITTED`) bookings **after** polling Razorpay `fetchOrderPayments` first.

## 3. Signed QR Payload Read Endpoint (`packages/shared/src/contracts/api.ts`)
- **`GET /api/v1/bookings/:id/qr-token`** (`tickets.qrToken`): Expose `TicketsService.getSignedQrTokenForBooking(actor, bookingId)` (`{ token: z.string() }`) so `<GoldenTicket />` on `/my-bookings` and `/pay` renders the exact server-signed `SJB1.*` gate QR token verified by `POST /api/v1/checkin/scan` without embedding static reference fallback text.

## 4. Cancellation Policy, Group Invoice & GST Settings (`apps/api/src/modules/admin/`, `packages/shared/src/schemas/admin.ts`)
- Document standard `system_settings` JSON keys consumed by Phase 4 (`[CONFIRM]` defaults applied until configured by an Admin):
  - `payments.cancellation_policy`: `{ fullRefundHours: number, partialRefundHours: number, partialRefundPercent: number }`
  - `pricing.gst_percent`: numeric GST rate applied to fee invoices
  - `invoices.gstin`: SJBIT institutional GSTIN header string

## 5. Web Security Headers for Razorpay Checkout Popups (`apps/web/src/lib/security-headers.ts`)
- Updated `Cross-Origin-Opener-Policy` from `same-origin` to `same-origin-allow-popups` and added `https://api.razorpay.com https://checkout.razorpay.com` to CSP `form-action` (plus matching assertion in `apps/web/test/unit/security-headers.test.ts`) so Razorpay Netbanking / Card 3DS simulator popups do not stall on `about:blank`.

## 6. Node 24 ESM Named Imports for `web-push` (`apps/api/src/modules/notifications/notification-providers.ts`)
- Replaced default import `import webPush from 'web-push'` with named imports (`sendNotification`, `setVapidDetails`) so the Rolldown ESM bundle (`dist/main.js`) boots cleanly under Node 24.
