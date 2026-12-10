# Phase 4 Status — Payments, Tickets and Check-in

**Branch:** `phase-4-payments-tickets` (branched from `main`)  
**Status:** Complete & Verified (Hermetic test doubles for Razorpay until `rzp_test_*` keys are added to `.env`)

## Completed Tasks
- [x] Server-authoritative Razorpay order creation (`POST /api/v1/payments/order`), open order reuse, live-key guard outside production
- [x] Constant-time HMAC-SHA256 checkout signature verification (`POST /api/v1/payments/verify`) transitioning only to `AUTHORIZED`
- [x] Raw-body `X-Razorpay-Signature` webhook verification & `x-razorpay-event-id` dedupe (`POST /api/v1/webhooks/razorpay`) handling `payment.captured` (with exact INR amount check + late-capture auto-refund + admin alert), `payment.failed`, and `refund.processed`
- [x] 15-minute Razorpay order reconciliation & 24-hour expiry sweep (`ReconciliationService.runReconciliationSweep`)
- [x] Cancellation preview (`GET /api/v1/bookings/:id/cancel-preview`), cancellation refund execution (`POST /api/v1/bookings/:id/cancel`), Admin partial/full refunds (`POST /api/v1/admin/refunds`), and `NO_SHOW` marking (`POST /api/v1/bookings/:id/no-show`)
- [x] `pdf-lib` branded Ticket PDF + sequential Tax Invoice (`INV-YYMM-NNNNNN`, GST-ready + `CLUB_LEAD` series invoice), `.ics` calendar download, and HMAC-signed PII-free QR payloads (`SJB1.*`)
- [x] Gate QR scanner check-in (`POST /api/v1/checkin/scan`: `ADMITTED`, `ALREADY_CHECKED_IN`, `WRONG_TIME`, `INVALID`, venue `403`) and ended-booking `COMPLETED` sweep (`AttendanceService`)
- [x] Web UI: Spec S11 `<GoldenTicket />`, `/pay`, `/my-bookings`, `/checkin`, Storybook stories (`GoldenTicketAndCheckin.stories.tsx`), unit tests, DB Testcontainers tests, and Playwright E2E + axe-core WCAG 2.2 AA tests
- [x] Phase 4 contract requests (`docs/contract-requests/phase-4.md`) and handoff report (`docs/handoff/phase-4.md`)

## Pending User Action (External Credentials)
- Paste Razorpay Test Mode keys into `.env`: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` (see `docs/handoff/phase-4.md`).
