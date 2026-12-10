# Contract Requests — Phase 1 (Auth & Venues)

Phase 0 froze `packages/shared/`, `apps/api/prisma/schema.prisma`, `apps/api/src/common/`, and `apps/api/src/common/mocks/` for downstream phases. The following contract additions and wiring swaps are requested so Phase 1 features currently living behind local fallbacks or service-only helpers can be exposed cleanly through `@sjbit/shared`.

## 1. Environment Schema (`apps/api/src/common/env.ts`)
Add optional OIDC & cookie domain variables currently read from `process.env` in `apps/api/src/modules/auth/auth.config.ts`:
- `OIDC_ISSUER` (optional URL, defaults to `https://accounts.google.com`)
- `OIDC_REDIRECT_URI` (optional URL, defaults to `${API_URL}/api/v1/auth/google/callback`)
- `COOKIE_DOMAIN` (optional domain string for multi-subdomain cookies)

## 2. Shared Zod Response & Body Schemas (`packages/shared/src/schemas/catalog.ts`)
- **`MeResponse` / `UserSchema` extensions**: Include `permissions` (`string[]`) and `twoFactor` (`{ required: boolean; enrolled: boolean; verified: boolean }`) on `GET /api/v1/me` so the web client does not rely on untyped properties.
- **`TwoFactorSetupResponse`**: Add `recoveryCodes: z.array(z.string()).optional()` so one-time recovery codes generated during enrollment are part of the typed contract.
- **`TwoFactorVerifyBody`**: Relax `code` regex to accept either a 6-digit TOTP token OR a base32 recovery code (`XXXX-XXXX` / `XXXXX-XXXXX`, e.g., `/^(?:\d{6}|[A-Za-z2-7]{5}-?[A-Za-z2-7]{5})$/`) so `POST /api/v1/auth/2fa/verify` supports one-time recovery code login.
- **`VenueUpdateBody` / Role Ownership**: Phase 1 enforces `ADMIN_ONLY_FIELDS` (`basePricePaise`, `depositPaise`, `depositBeforeApproval`, `ownerDepartmentId`, `owningInstitutions`, `slug`, `isActive`) in `venue-rules.ts` and scoped access in `VenueAccessService`; consider exposing separate manager/HOD-accessible endpoints (see §4).

## 3. Global Storage Token (`apps/api/src/common/mocks/mocks.module.ts`)
- Swap `STORAGE_SERVICE` from `MockStorageService` to `S3StorageService` (currently exported under `MEDIA_STORAGE` in `MediaModule`) so downstream phases (Phase 2 permission letters, Phase 4 PDFs) share real S3/MinIO storage automatically.

## 3a. Shared Effects Budget WebGL Context Probing (`apps/web/src/lib/effects.ts`)
- `hasWebGL()` currently allocates a fresh WebGL context on every `computeEffectsBudget()` call (multiple times per page across `VenueCard`, `VenueConstellation`, `AuroraBackground`, and resize events). Caching the probe result once per page load eliminates Chromium's `"Too many active WebGL contexts"` console warning.

## 4. Missing Contract Endpoints (Currently Implemented as Service Methods Only)
The following service methods are implemented and unit/DB-ready in Phase 1, awaiting Phase 0 owner contract registration:
- `POST /api/v1/users/me/deletion-request` -> `UsersService.requestDeletion` (DPDP self-deletion request)
- `POST /api/v1/admin/users/:id/anonymise` -> `UsersService.anonymise` (admin PII anonymisation while retaining financial/booking audit rows)
- `POST /api/v1/admin/users/:id/2fa-reset` -> `UsersService.resetTwoFactor` (admin 2FA reset when device & recovery codes are lost)
- `PUT /api/v1/admin/venues/:id/approval-steps` -> `VenuesService.setApprovalSteps`
- `PUT /api/v1/admin/venues/:id/managers` -> `VenuesService.setManagers`
- Scoped `PATCH /api/v1/venues/:id` & venue media routes for `VENUE_MANAGER` (assigned venues) and `HOD` (department venues) — `VenueAccessService` already enforces this authorization check.
