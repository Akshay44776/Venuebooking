# Phase 4 Handoff Report — Payments, Tickets and Check-in

## Summary
Phase 4 implements the server-authoritative Razorpay payment pipeline, constant-time HMAC-SHA256 checkout & webhook verification, 15-minute reconciliation & 24h expiry sweep, tiered cancellation refunds, Admin manual refunds & manager no-show marking, PDF ticket & GST/non-GST sequential invoice (`INV-YYMM-NNNNNN`) + `.ics` generation & downloads, signed PII-free QR gate check-in, ended-booking completion sweep, Spec S11 `<GoldenTicket />`, `/pay`, `/my-bookings`, and `/checkin` UI, Storybook stories, and unit, PostgreSQL 16 / Redis 7 Testcontainers, and Playwright WCAG 2.2 AA verification.

## What Was Built

### Backend (`apps/api/src/modules/{payments,webhooks,tickets,checkin}` & `apps/api/src/jobs/{reconciliation,pdf,attendance}`)
1. **Payments & Refunds (`modules/payments/`)**:
   - `payment-rules.ts`: pure constant-time HMAC-SHA256 verification (`computeRazorpayCheckoutSignature`, `computeRazorpayWebhookSignature`, `verifyConstantTimeHex`), tiered cancellation refund calculation (`calculateRefundSplit`: configurable `fullRefundHours`, `partialRefundHours`, `partialRefundPercent` on fee while keeping deposit refund rules intact), invoice number formatting (`INV-YYMM-NNNNNN`), and GST line split calculation.
   - `razorpay.gateway.ts`: `RazorpaySdkGateway` wrapping the official `razorpay` SDK (orders, order payments fetch, payment capture, refunds) with an explicit non-prod guard refusing `rzp_live_*` keys outside `NODE_ENV=production`.
   - `payments.service.ts` & `payments.controller.ts`:
     - `POST /api/v1/payments/order`: server-authoritative amount calculation (`deposit_paise` vs `price_paise` when `deposit_before_approval`), enforces `SUBMITTED` (deposit-first) or `PAYMENT_PENDING`, creates or reuses open `CREATED`/`AUTHORIZED` Razorpay order (`order_id` uniqueness), rejects invalid key modes, and logs outbox/audit events.
     - `POST /api/v1/payments/verify`: verifies `razorpay_order_id|razorpay_payment_id` HMAC with `RAZORPAY_KEY_SECRET`, marks payment `AUTHORIZED` **without confirming the booking** (`CONFIRMED` happens exclusively via verified webhook or reconciliation).
     - `GET /api/v1/bookings/:id/cancel-preview` & `POST /api/v1/bookings/:id/cancel`: shows exact fee + deposit refund policy preview before confirmation, cancels `SUBMITTED` / `UNDER_REVIEW` / `PAYMENT_PENDING` / `CONFIRMED` bookings, initiates Razorpay refund for `CAPTURED` payments (`refunds` table), promotes waitlist cleanly.
     - `POST /api/v1/admin/refunds`: Admin manual full/partial refund up to captured minus already-refunded paise with reason logged to `audit_log`.
     - `POST /api/v1/bookings/:id/no-show`: Admin or assigned `VENUE_MANAGER` marks confirmed past-start booking `NO_SHOW` (deposit retained / non-refundable policy).
     - Implements `PaymentStatusReader` (`hasCapturedDeposit`, `hasCapturedFullPayment`) for cross-phase consumption.
2. **Webhooks & Reconciliation (`modules/webhooks/`, `jobs/reconciliation/`)**:
   - `webhooks.service.ts` & `webhooks.controller.ts` (`POST /api/v1/webhooks/razorpay`): verifies raw JSON body `X-Razorpay-Signature` via `RAZORPAY_WEBHOOK_SECRET`, deduplicates by `x-razorpay-event-id` in `webhook_events`, and handles:
     - `payment.captured`: asserts exact `amount` and `INR` currency inside a single Prisma transaction; transitions `PAYMENT_PENDING -> CONFIRMED` (or records captured `DEPOSIT` when `SUBMITTED` + `deposit_before_approval`); if booking is already `EXPIRED` or `CANCELLED`, automatically triggers full refund + raises `AdminAlert` instead of confirming.
     - `payment.failed`: ignores out-of-order failures once payment is already `CAPTURED`/`REFUNDED`.
     - `refund.processed`: updates matching `refunds` row to `PROCESSED` (or `FAILED`) idempotently.
   - `reconciliation.service.ts` (`ReconciliationService.runReconciliationSweep()` & `runAuthorizedOrdersSweep()`): runs a 4-second server-to-server check on `AUTHORIZED` and active recent `CREATED`/`FAILED` Razorpay orders (15s–30m old, without prematurely marking open checkouts failed) plus a 15-minute repair/expiry sweep against stale `PAYMENT_PENDING` and deposit-first `SUBMITTED` bookings—polling Razorpay `fetchOrderPayments` *before* expiring 24h unpaid bookings, recovering dropped webhooks and retry-after-failure completions safely.
3. **PDF Tickets, Sequential Invoices & Calendar (`modules/tickets/`, `jobs/pdf/`)**:
   - `tickets-rules.ts`: HMAC-SHA256 PII-free compact QR payload (`SJB1.<base64url({b,v,s,e,j})>.<sig>`), plus verification helper with configurable skew.
   - `pdf.service.ts`: generates branded `pdf-lib` Ticket PDF (with crisp embedded PNG QR code, ref, venue, slot, guest count) and sequential Tax Invoice / Receipt PDF (`INV-YYMM-NNNNNN`, optional GST breakdown from `system_settings`, and multi-occurrence `CLUB_LEAD` series summary support), uploads to `MEDIA_STORAGE` (`ticket/<id>.pdf`, `invoice/<id>.pdf`), plus RFC 5545 `.ics` generation via `ics`.
   - `tickets.service.ts` & `tickets.controller.ts`: BullMQ worker on `QUEUES.pdf` (`booking.confirmed` -> generates ticket + invoice + stores `tickets.pdf_media_id` and `invoices`), plus owner/admin-checked streaming downloads for `GET /api/v1/bookings/:id/ticket.pdf`, `GET /api/v1/bookings/:id/invoice.pdf`, and `GET /api/v1/bookings/:id/calendar.ics`.
4. **Gate QR Check-in & Completion Sweep (`modules/checkin/`, `jobs/attendance/`)**:
   - `checkin.service.ts` & `checkin.controller.ts` (`POST /api/v1/checkin/scan`): verifies HMAC signature (`INVALID`), checks venue assignment for `VENUE_MANAGER` (`403` for unassigned venue), verifies `CONFIRMED` status (`INVALID`), enforces active `[start - 60m, end]` window (`WRONG_TIME`), and prevents double-entry (`ALREADY_CHECKED_IN`) inside an atomic transaction (`ADMITTED`).
   - `attendance.service.ts` (`AttendanceService.runAttendanceCompletionSweep()`): transitions ended checked-in `CONFIRMED` bookings cleanly to `COMPLETED`.

### Frontend (`apps/web/src/app/(app)/{pay,my-bookings,checkin}`, `apps/web/src/components/ticket/`, `apps/web/src/stories/`)
- `<GoldenTicket />` (`GoldenTicket.tsx`, Spec S11): 3s skippable gold envelope reveal (`skipEnvelope` for instant access in `/my-bookings`), 3D foil-shimmer ticket front/back flip, crisp unobscured white QR tile (`qrcode` with `margin: 4`), `1.8s` gold canvas confetti (capped by `useEffectsBudget()`), Google Calendar URL link + `.ics` + Ticket PDF + Tax Invoice PDF downloads.
- `<PayClient />` (`pay/page.tsx`): loads booking summary, launches Razorpay Checkout script (`checkout.razorpay.com`), verifies checkout signature without prematurely confirming, and polls `bookings.detail` cleanly until webhook/reconciliation confirms (`CONFIRMED`), then reveals `<GoldenTicket />`.
- `<MyBookingsClient />` (`my-bookings/page.tsx`): role/owner booking cards, status badges, approval timeline modal, `<GoldenTicket />` modal for confirmed bookings, and cancellation modal fetching live `GET /api/v1/bookings/:id/cancel-preview` refund math before submitting `POST /api/v1/bookings/:id/cancel`.
- `<CheckinScannerClient />` (`checkin/page.tsx`): camera scanner via `qr-scanner` with graceful camera-denied fallback to pasted/manual `SJB1.*` token verification and `aria-live` admission badges (`ADMITTED`, `ALREADY_CHECKED_IN`, `WRONG_TIME`, `INVALID`).
- Storybook stories in `apps/web/src/stories/GoldenTicketAndCheckin.stories.tsx`.

## Mocks / Stubs Still in Place & Contract Requests
- **Razorpay Live Keys Needed in `.env`:** `.env` does not yet contain user-supplied `RAZORPAY_KEY_ID` (`rzp_test_*`), `RAZORPAY_KEY_SECRET`, or `RAZORPAY_WEBHOOK_SECRET`. All automated tests run hermetically via `FakeRazorpayGateway` in API tests and route mocks in Web/Playwright tests until those keys are populated.
- **Frozen Phase 0 Files & Contract Requests (`docs/contract-requests/phase-4.md`):**
  - `MocksModule` (`apps/api/src/common/mocks/mocks.module.ts`, frozen in Phase 0) still globally binds `MockPaymentStatusReader`; integration tests override `PAYMENT_STATUS_READER` with `PaymentsService`.
  - Requests documented in `docs/contract-requests/phase-4.md`: global `PAYMENT_STATUS_READER` swap, removing Phase 2's duplicate `PAYMENT_PENDING` sweep in `ExpiryService` in favor of Phase 4 `ReconciliationService`, adding `GET /api/v1/bookings/:id/qr-token` (`tickets.qrToken`) so UI fetches exact server-signed `SJB1.*` tokens directly, and standardizing `system_settings` keys (`payments.cancellation_policy`, `pricing.gst_percent`, `invoices.gstin`).

## Open `[CONFIRM]` Items
- Confirm default tiered cancellation refund thresholds (`fullRefundHours = 48`, `partialRefundHours = 24`, `partialRefundPercent = 50%`) and GST percentage / SJBIT GSTIN header string `[CONFIRM]`.
- Confirm gate check-in early-entry grace window (`60` minutes before `start` through `end`) and `NO_SHOW` grace threshold `[CONFIRM]`.
- Confirm post-event `NO_SHOW` handling for bookings where no scan occurred vs automated `COMPLETED` sweep `[CONFIRM]`.

## Test Verification (All Run After Final Edit)
- `pnpm lint`: passed (0 errors; 2 pre-existing warnings, 1 pre-existing deprecation info)
- `pnpm typecheck`: passed across `@sjbit/ui-tokens`, `@sjbit/shared`, `@sjbit/web`, `@sjbit/api`
- `pnpm secret-scan`: passed (`393` files)
- `pnpm --filter @sjbit/web exec vitest run --no-file-parallelism`: **16/16 test files, 127/127 tests passed** (includes `phase4-ticket-payments.test.tsx`, 3 tests)
- `pnpm build`: passed (`@sjbit/api` + `@sjbit/web`, including `/checkin`, `/my-bookings`, `/pay`)
- `pnpm --filter @sjbit/web build-storybook`: passed (`storybook-static`)
- `pnpm --filter @sjbit/api test`: **17/17 test files, 349/349 tests passed** against real PostgreSQL 16 & Redis 7 Testcontainers (includes `phase4-payment-rules.test.ts` (4 tests) and `phase4-payments-tickets-checkin.test.ts` (2 tests), with `FakeRazorpayGateway` & `MemoryMediaStorage`)
- `pnpm --filter @sjbit/web test:a11y`: **23/23 Playwright E2E & axe-core WCAG 2.2 AA tests passed** (includes `phase4.spec.ts` desktop + mobile, with mocked `/api/v1/*` routes)

## How to Run Locally
- API Unit & DB Integration Suite: `pnpm --filter @sjbit/api test`
- Web Unit Tests: `pnpm --filter @sjbit/web test`
- Storybook Build: `pnpm --filter @sjbit/web build-storybook`
- Playwright E2E & WCAG 2.2 AA: `pnpm build; pnpm --filter @sjbit/web test:a11y`
