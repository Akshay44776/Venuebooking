# API & Endpoint Contract

Source of truth: [contract.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/packages/shared/src/contract.ts).  
OpenAPI 3.1 document: [openapi.json](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/docs/contracts/openapi.json) (also served live at `GET /openapi.json`).

## Conventions
- **Base prefix**: `/api/v1` (infrastructure routes `/health` and `/openapi.json` are unprefixed).
- **Error shape**: `{ "error": { "code": ErrorCode, "message": string, "details": unknown } }`.
- **Pagination**: Cursor pagination (`?cursor=...&limit=...`, response `{ items, nextCursor }`).
- **Idempotency**: All unsafe writes accept `Idempotency-Key` (replays cached response for 24h; `422 IDEMPOTENCY_KEY_REUSED` on body mismatch; `409 IDEMPOTENCY_IN_PROGRESS` on concurrent duplicate).
- **Security baseline**:
  - `RateLimitGuard` (Redis fixed window: 10/min auth, 30/min writes, 120/min reads; auth fails closed if Redis is down).
  - `CsrfGuard` (origin check against `APP_URL` + double-submit `sjbit_csrf` cookie / `x-csrf-token` header for session cookie writes).
  - `AuthGuard` (deny-by-default; role loaded from `users` table on every request; `assertOwnership` required per record).
  - `ZodValidationInterceptor` (validates `params`, `query`, `body` against `ENDPOINTS[key]`).

## Stub Status & Phase Mapping (74 Endpoints)
Every contract endpoint is currently registered in [app.module.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/src/app.module.ts) and returns HTTP `501 NOT_IMPLEMENTED` when authorized:
- **Phase 1** (`auth`, `users`, `venues`, `media`): 22 endpoints
- **Phase 2** (`availability`, `pricing`, `bookings`, `documents`, `waitlist`): 13 endpoints
- **Phase 3** (`approvals`, `notifications`): 5 endpoints
- **Phase 4** (`payments`, `webhooks`, `tickets`, `checkin`): 11 endpoints
- **Phase 6** (`admin`, `reports`, `feedback`): 23 endpoints

## Shared Interfaces & Phase 0 Mocks
Defined in [services.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/packages/shared/src/services.ts) and bound globally in [mocks.module.ts](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/src/common/mocks/mocks.module.ts):
- `PRICING_SERVICE` -> `MockPricingService` (Phase 2 replaces)
- `NOTIFICATION_SERVICE` -> `MockNotificationService` (Phase 3 replaces)
- `STORAGE_SERVICE` -> `MockStorageService` (Phase 1 replaces)
- `PAYMENT_STATUS_READER` -> `MockPaymentStatusReader` (Phase 4 replaces)
