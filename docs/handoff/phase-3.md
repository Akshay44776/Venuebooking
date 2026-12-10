# Phase 3 Handoff Report — Approvals and Notifications

## Summary
Phase 3 implements the complete configurable multi-step approval chain, row-locked decision workflow (`APPROVED`, `REJECTED`, `CHANGES_REQUESTED`), idempotent `24h`/`48h` reminders + `72h` Admin escalation, `24h`/`2h` pre-event notifications, transactional event-deduplicated email/SMS/push/in-app delivery pipeline, HTML-escaped templates with `K3` header banner support, Spec S12 `<ApprovalDeck />` on `/approver`, connected header `<NotificationBell />`, and full unit, PostgreSQL/Redis Testcontainers, Storybook, and Playwright WCAG 2.2 AA verification.

## What Was Built

### Backend (`apps/api/src/modules/{approvals,notifications}` & `apps/api/src/jobs/{notifications,reminders}`)
1. **Approval Workflow (`modules/approvals/`)**:
   - `ApprovalsService.initiateForBooking()` + BullMQ Worker on `QUEUES.approvals` (`booking.submitted` & `payment.captured`): builds ordered `approvals` rows from `venue_approval_steps` (sponsor `FACULTY`, `HOD`, `VENUE_MANAGER`, `ADMIN`), waits cleanly when `venue.deposit_before_approval && deposit_paise > 0` until a `CAPTURED` deposit exists, avoids assigning a requester to their own step, supports `CHANGES_REQUESTED` resubmission resets without `DELETE` (obeying Postgres `REVOKE DELETE`), and moves `SUBMITTED -> UNDER_REVIEW` via `BookingStateMachine`.
   - `GET /api/v1/approvals/inbox`: cursor-paginated inbox returning only active `PENDING` lowest undecided steps for the caller (or all active pending steps for `ADMIN`/`SUPER_ADMIN`), never exposing a caller's own bookings.
   - `POST /api/v1/approvals/:id/decision`: acquires `FOR UPDATE` row locks on `approvals` + `bookings` so rapid double-clicks cannot double-act (`409`), enforces `assertApproverCanDecide()` (no self-approval even for admins, wrong approver refused `403`, mandatory comment for `REJECTED`, `CHANGES`, and Admin overrides), notifies next step approver or transitions `APPROVED -> PAYMENT_PENDING | CONFIRMED`, and supports `applyToSeries` across recurring series occurrences.
2. **Reminders & Escalations (`jobs/reminders/reminders.service.ts`)**:
   - Deterministic fake-clock-capable `runReminderSweep(nowMs)` dispatching idempotent `24h` (`approval.reminder_24h`), `48h` (`approval.reminder_48h`), `72h` escalation (`approval.escalated` + `audit_log`) to active `ADMIN`s, plus `24h` & `2h` pre-event (`EMAIL` + `PUSH`) reminders for `CONFIRMED` bookings.
3. **Notifications & Delivery (`modules/notifications/`, `jobs/notifications/`)**:
   - `NotificationsService` & BullMQ Worker on `QUEUES.notifications`: fans out `booking.submitted`, `booking.approval_needed`, `booking.approved`, `booking.rejected`, `booking.changes_requested`, `payment.captured`, `payment.failed`, `refund.processed`, `booking.confirmed` (including authenticated `/my-bookings` ticket & invoice links), `booking.cancelled`, `booking.expired`, and `waitlist.slot_released`, deduplicated per `(dedupeKey, userId, channel, template)`.
   - `renderEmailTemplate()` HTML-escapes all user text and uses uploaded `site_assets` `K3` header banner (`MEDIA_STORAGE.publicUrl`) or styled fallback banner. No one-click GET approval links or PII in job logs.
   - `notification-providers.ts`: `EnvEmailAdapter` (Resend / SES / Nodemailer SMTP defaulting to Mailpit `127.0.0.1:1025`), `EnvSmsAdapter` (MSG91 / Twilio decrypting `users.phone_enc`), and `WebPushAdapter` (`web-push` VAPID). Failed sends mark `notifications.status = 'FAILED'` and surface in `listFailedDeliveries()`.
   - Endpoints: `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, and `POST /api/v1/push/subscribe`.

### Frontend (`apps/web/src/app/(approver)`, `apps/web/src/components/{approval,notifications}`, `apps/web/src/stories/`)
- `<ApprovalDeck />` (`ApprovalDeck.tsx`, Spec S12): swipe right/left gestures, flip-card changes (`H1` asset slot back layer), `500ms` gold/crimson wax seals (`E4-gold`/`E4-crimson` + SVG fallback), visible buttons, keyboard shortcuts (`A`, `R`, `C`, `ArrowLeft`/`ArrowRight`, `Z`), **5-second delayed-send Undo window** (unmounting/closing before 5s cancels without submitting), progressive `navigator.vibrate`, `useEffectsBudget()`, `aria-live` announcements, and side panel request details + timeline + document preview.
- `/approver` (`ApproverInboxClient.tsx`, `approver/page.tsx`): connected inbox query, auth/role guards, cursor pagination, and `J7` empty state.
- `<NotificationBell />` (`NotificationBell.tsx`): live unread badge + popover notification feed + mark-read calls.

## Mocks / Stubs Still in Place & Contract Requests
- `MocksModule` (`apps/api/src/common/mocks/mocks.module.ts`, frozen in Phase 0) still binds global `NOTIFICATION_SERVICE` to `MockNotificationService` and `PAYMENT_STATUS_READER` to `MockPaymentStatusReader`; integration tests override `PAYMENT_STATUS_READER` in-memory and Phase 3 contract requests are documented in `docs/contract-requests/phase-3.md` (`NOTIFICATION_SERVICE` swap, `applyToSeries` schema field, `/approvals/:id/context`, unread count, admin DLQ integration).
- In automated tests (`phase3-approvals-notifications.test.ts`), `EMAIL_ADAPTER`, `SMS_ADAPTER`, and `PUSH_ADAPTER` used hermetic in-memory test doubles; in Playwright (`phase3.spec.ts`), `/api/v1/*` routes were mocked.

## Open `[CONFIRM]` Items
- Confirm default escalation SLA durations (`24h` / `48h` / `72h`) and exact SMS opt-in copy / DLT template IDs for MSG91/Twilio `[CONFIRM]`.
- Confirm whether `ADMIN` overrides should bypass or also support delegating to temporary alternate HOD/Faculty approvers `[CONFIRM]`.

## How to Run Locally
- API Unit & DB Integration Suite: `pnpm --filter @sjbit/api test`
- Web Unit Tests: `pnpm --filter @sjbit/web test`
- Storybook Build: `pnpm --filter @sjbit/web build-storybook`
- Playwright E2E & WCAG 2.2 AA: `pnpm --filter @sjbit/web build; pnpm --filter @sjbit/web test:a11y`
