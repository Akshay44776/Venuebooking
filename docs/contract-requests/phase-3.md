# Contract Requests — Phase 3 (Approvals and Notifications)

Phase 0 froze `packages/shared/`, `apps/api/prisma/schema.prisma`, `apps/api/src/common/`, and `apps/api/src/common/mocks/` for downstream phases. The following contract additions and wiring swaps are requested so Phase 3 features currently living in service methods or local options can be exposed cleanly through `@sjbit/shared`.

## 1. Global Notification Token Swap (`apps/api/src/common/mocks/mocks.module.ts`)
- Swap `MockNotificationService` bound to `NOTIFICATION_SERVICE` for `NotificationsService` exported by `NotificationsModule` so Phase 2 (`WaitlistService`), Phase 4 (`PaymentsService`/`RefundsService`), and future modules dispatch live DB + email/SMS/push notifications through the shared global `NOTIFICATION_SERVICE` token.

## 2. Optional Environment Variables (`apps/api/src/common/env.ts`)
Add optional delivery configuration variables currently read safely from `process.env` inside `EnvEmailAdapter` and `EnvSmsAdapter`:
- `EMAIL_PROVIDER` (`'resend' | 'ses' | 'smtp'`)
- `SMTP_HOST`, `SMTP_PORT` (defaults in non-production to local Mailpit `127.0.0.1:1025`)
- `SES_SMTP_OR_HTTP_ENDPOINT`
- `SMS_PROVIDER` (`'msg91' | 'twilio'`), `TWILIO_ACCOUNT_SID`, `SMS_FROM`

## 3. Approval Decision & Context Endpoints (`packages/shared/src/contracts/api.ts` & `packages/shared/src/schemas/workflow.ts`)
- **`DecisionBody`**: Add optional `applyToSeries: z.boolean().optional()` to `POST /api/v1/approvals/:id/decision` so approvers can apply a decision across all pending occurrences of a weekly recurring series cleanly inside the Zod contract (`ApprovalsService.decide` already supports `applyToSeries`).
- **`GET /api/v1/approvals/:id/context`** (`approvals.context`): Expose `ApprovalsService.getDecisionContext(actor, id)` returning step approval timeline (`timeline[]`) and booking permission document metadata (`documents[]` + signed clean URLs) for the `<ApprovalDeck />` side panel.

## 4. In-App Notification Unread Count & Dead-Letter Visibility (`packages/shared/src/contracts/api.ts` & `packages/shared/src/schemas/workflow.ts`)
- **`NotificationListResponse`** (or `GET /api/v1/notifications/unread-count`): Include `unreadCount: z.int().nonnegative()` on `notifications.list` (`NotificationsService.unreadCount(actor)` is implemented) so the header `<NotificationBell />` reads total unread count even across paginated pages.
- **`GET /api/v1/admin/failed-jobs`** (Phase 6 admin contract): Include `NotificationsService.listFailedDeliveries()` rows alongside BullMQ `notifications` / `approvals` failed job queue items so dead-letter notification failures are visible to admins.
