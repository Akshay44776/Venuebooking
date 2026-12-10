# Phase 1 Handoff Report — Auth, Users, Venues & Media

## Summary
Phase 1 replaces the 22 Phase 1 `501 NOT_IMPLEMENTED` endpoints with full implementations for Google OIDC authentication, session refresh-token rotation with family reuse revocation, mandatory TOTP 2FA for staff roles, user management & DPDP helpers, venue CRUD & sanitized public catalogue, S3/MinIO presigned media uploads with WebP re-encoding, and the public `/login`, `/login/two-factor`, `/venues`, and `/venues/[slug]` Next.js routes.

> **Important Configuration Note**: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are NOT configured in `.env`. All OIDC flows are exercised end-to-end against a local `node:http` RS256 Mock OIDC Provider in integration tests (`apps/api/test/db/phase1-auth-oidc.test.ts`). Supply real Google OAuth credentials in `.env` before testing against live Google Accounts.

## What Was Built

### Backend (`apps/api/src/modules/{auth,users,venues,media}` & `scripts/`)
1. **Auth & Security (`modules/auth/`)**:
   - **PKCE Google OIDC** (`oidc.service.ts`, `auth.controller.ts`): `/api/v1/auth/google/start` & `/api/v1/auth/google/callback` with `oauth:<state>` Redis store + `sjbit_oauth` cookie binding, RS256 JWKS verification, nonce check, and strict `safeReturnTo()` open-redirect prevention.
   - **Identity Policy** (`identity-policy.ts`): Rejects unverified emails, missing/mismatched Google `hd` claim, non-`ALLOWED_EMAIL_DOMAIN` addresses without an active invite in `external_approvers`, and expired invites; records DPDP `privacy.consent_recorded` in append-only `audit_log` on first sign-in.
   - **Session & Refresh Family Rotation** (`sessions.service.ts`, `cookies.ts`, `tokens.ts`, `lockout.service.ts`): HttpOnly `sjbit_access` (15m HS256 JWT with `mfa` & `fam` claims), `sjbit_refresh` (scoped `/api/v1/auth`, rotated each use; reusing a rotated token revokes the entire session family and writes `auth.refresh_reuse_detected`), `sjbit_csrf`, and Redis fail-closed lockout after 5 failures.
   - **TOTP 2FA** (`totp.ts`, `twofactor.service.ts`, `two-factor.interceptor.ts`): AES-256-GCM encrypted TOTP secrets (`DATA_ENCRYPTION_KEY`) with single-use step replay guard, 10 hashed recovery codes, and `TwoFactorInterceptor` blocking `ADMIN`, `SUPER_ADMIN`, and `VENUE_MANAGER` on non-exempt routes until `mfa === true` (`AUTH_DEV_STUB=true` bypasses for non-prod dev header tests).
   - **Turnstile Helper** (`turnstile.service.ts`): Ready for downstream public forms (fails closed in production when unconfigured).
2. **Users & RBAC (`modules/users/`, `scripts/create-super-admin.mjs`)**:
   - `/api/v1/me` (profile, derived permissions, 2FA enrollment/verification state), `/api/v1/admin/users` (cursor-paginated filter), `/api/v1/admin/users/:id` with pure `assertUserChangeAllowed()` preventing self-demotion, self-deactivation, non-super-admin `SUPER_ADMIN` escalation, or removing the last `SUPER_ADMIN`.
   - CLI bootstrap `apps/api/scripts/create-super-admin.mjs` (refuses if any active `SUPER_ADMIN` exists).
3. **Venues (`modules/venues/`)**:
   - Public `/api/v1/venues` (keyset cursor pagination, type/capacity/search filters, `Cache-Control: public, max-age=15, stale-while-revalidate=60`) and `/api/v1/venues/:slug` (detail + ordered media + floor plan).
   - Admin CRUD (`/api/v1/admin/venues*`) with HTML/script stripping (`venue-rules.ts`), SVG floor-plan path sanitization, timing validation, and soft-delete blocking (`409 CONFLICT`) whenever active future bookings exist.
4. **Media & Site Assets (`modules/media/`)**:
   - Two-step presign (`quarantine/<purpose>/<userId>/<uuid>.<ext>`) -> finalize pipeline (`media.service.ts`, `sniff.ts`, `image.pipeline.ts`, `s3.storage.ts`) enforcing extension/type match, magic-byte inspection (`sniffMime`, strict GLB v2 validation, rejecting `.svg`/HTML/`.mkv`), and `sharp` decode + WebP re-encoding stripping all EXIF/metadata.
   - `/api/v1/site-assets` public manifest + `/api/v1/admin/site-assets/:slot` + `/api/v1/admin/venues/:id/media`.

### Frontend (`apps/web/src/app/{(auth),(public)/venues}` & `components/venue/`)
- `/login` (`LoginClient.tsx`, `login-errors.ts`, `return-to.ts`): `AuroraBackground` (S16 WebGL domain-warped fbm shader at half-res/30fps, offscreen pause, CSS gradient + slot `I1` fallback on `lite`/`static`), single Google button, DPDP notice, fixed error copy.
- `/login/two-factor` (`TwoFactorClient.tsx`): QR enrollment via `qrcode`, one-time recovery code display, and 6-digit TOTP form.
- `/venues` (`VenuesBrowser.tsx`, `VenueCard.tsx` S6): Masonry card grid with 3D cursor tilt (`<= 8 deg`), `+/-12px` parallax, cursor glare, touch press-scale, keyboard focus ring, animated filters, URL sync, cursor pagination, and signed-in live availability badges (`null`/hidden when signed out).
- `/venues/[slug]` (`VenueDetailClient.tsx`, `VenueGallery.tsx`, `RulesAccordion.tsx`, `VenueConstellation.tsx` S14): Photo carousel + lightbox, optional 360 panorama (`@photo-sphere-viewer/core`) and 3D `.glb` viewer (`@react-three/fiber` + `@react-three/drei` gated by `Effect tier="full"`), HTML-free rules accordion, deterministic SVG star-cluster floor plan with accessible table toggle, and signed-out sign-in prompt vs signed-in tariff/schedule panel.

## How to Run Locally
- **Bootstrap First Super Admin** (from `apps/api`):
  `node --env-file-if-exists=../../.env scripts/create-super-admin.mjs --email admin@sjbit.edu.in --name "Initial Super Admin"`
- **API Unit Tests**: `pnpm --filter @sjbit/api test:unit`
- **API Full Suite (Postgres 16 + Redis 7 Testcontainers + Mock OIDC)**: `pnpm --filter @sjbit/api test`
- **Web Unit Tests**: `pnpm --filter @sjbit/web test`
- **Playwright E2E + axe-core WCAG 2.2 AA**: `pnpm --filter @sjbit/web build && pnpm --filter @sjbit/web test:a11y`

## Verification Results (Observed After Final Edits)
See the final verification summary in `phase 1 status.md` and the current run output.
