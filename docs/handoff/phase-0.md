# Phase 0 Handoff Report — Foundations

## What Was Built
1. **Monorepo & Tooling**:
   - Workspaces configured in `pnpm-workspace.yaml` (14-day `minimumReleaseAge: 20160`, `allowBuilds` allow-list) and `pnpm-lock.yaml` generated.
   - `infra/docker-compose.yml` (Postgres 16, Redis 7, MinIO + bucket init, ClamAV, Mailpit) and `infra/postgres/init/01-roles.sql` (`venue_owner`, `venue_app`, `btree_gist`).
   - `.env.example`, `scripts/dev.mjs`, `scripts/secret-scan.mjs`, `scripts/install-hooks.mjs`, `.githooks/pre-commit`, `biome.json`, `turbo.json`, `tsconfig.base.json`.
   - `packages/config`, `packages/ui-tokens` (`src/tokens.css`, `src/index.ts`), and `packages/shared` (enums, state transitions, errors, events, time helpers, 62 asset slots in `slots.ts`, service interfaces in `services.ts`, all 74 endpoints in `contract.ts`).
2. **Database & Booking Integrity (`apps/api/prisma`)**:
   - Complete schema in `prisma/schema.prisma` (Prisma Client generated to `apps/api/src/generated/prisma`) mirrored with SQL migrations `0001_init` and `0002_integrity_and_security`.
   - One-sided buffer trigger `bookings_set_blocked_range`, GIST exclusion constraint `bookings_no_overlap` on the 7 blocking statuses, append-only `audit_log` triggers & permissions, and least-privilege `venue_app` grants.
   - Placeholder seed script (`apps/api/scripts/seed.mjs`) with 12 placeholder venues (Main Auditorium, 6 department seminar halls, Indoor Sports Hall, Conference Room, 2 Computer Labs, Open Grounds) and 1 user per role.
3. **NestJS API Baseline & 74 Endpoint Stubs (`apps/api/src`)**:
   - `InfraModule` (`ENV` loader refusing to boot when `NODE_ENV=production && AUTH_DEV_STUB=true`, `Db`, `RedisService`), `InfraController` (`/health`, `/openapi.json`), `OutboxRelay` (BullMQ fan-out), `AuditModule` + `AuditService`, `BookingStateModule` + `BookingStateMachine`.
   - Global security pipeline in `AppModule` and `app.factory.ts`: `RateLimitGuard`, `CsrfGuard`, `AuthGuard` (deny-by-default + `assertOwnership` + dev `x-dev-user` stub), `ZodValidationInterceptor`, `IdempotencyInterceptor`, `ApiExceptionFilter`, Helmet security headers, exact-origin CORS, Pino logger with redaction, Sentry `initSentry`.
   - All Phase 1, 2, 3, 4, and 6 modules registered in `app.module.ts` with all 74 contract endpoints returning HTTP `501 NOT_IMPLEMENTED`.
4. **Next.js Web Shell, Design System & Components (`apps/web`)**:
   - `src/middleware.ts` + `src/lib/security-headers.ts`: per-request nonce CSP (no `'unsafe-inline'` scripts, Razorpay/Turnstile/`MEDIA_BASE_URL` allowed, `frame-ancestors 'none'`), `Permissions-Policy` (`camera=(self)`, motion sensors `(self)`), `nosniff`, `Referrer-Policy`, `COOP`/`CORP`, `HSTS` in prod.
   - `src/lib/effects.ts` (S0 `useEffectsBudget`, `<Effect>`, `usePageVisible`, `useInView`, `?fx=` dev override, `'lite'` SSR default).
   - `src/lib/motion/` (S19 `presets.ts`, `<LenisProvider>`, `<MagneticButton>`, `<CountUp>`, `<LineReveal>`).
   - `src/lib/api/` (typed `apiClient` derived from `ENDPOINTS`, `QueryProvider`).
   - `src/components/ui/` (shadcn/ui primitives, cookie-persisted `ThemeProvider` & S20 `ThemeToggle`, `AppShell`).
   - `src/components/assets/` (`SiteAssetProvider`, `useSiteAsset`, `SiteAsset`, S7 `VenuePlaceholder`, `VenueImage`).
   - `src/components/status/` (S10 `LightRig` with 5-lamp & 4-lamp free-booking modes, `StatusChip`).
   - `src/components/notifications/NotificationBell.tsx`, `src/components/venue/VenueCard.tsx`, `src/components/calendar/AvailabilityCalendar.tsx` placeholders, plus route groups `(public)`, `(auth)`, `(app)`, `(approver)`, `(admin)` and `not-found.tsx`.
   - Storybook configured in `.storybook/` with stories in `src/stories/` and Playwright + `@axe-core/playwright` spec in `test/a11y.spec.ts`.
5. **CI & Docs**:
   - `.github/workflows/ci.yml` (all actions pinned by full 40-char commit SHA; install, secret scan, audit, lint, typecheck, Prisma validate, migration/seed check, unit + Testcontainers tests, build, Storybook build, axe-core a11y, CodeQL).
   - `docs/contracts/` (`schema.md`, `state-machine.md`, `events.md`, `api.md`, `folder-ownership.md`, `local-setup.md`, `openapi.json`) and `docs/decisions/` (ADRs 001–004).

## How to Run
- **With Docker (full stack)**: `pnpm dev` (creates `.env` with random secrets & `AUTH_DEV_STUB=true`, runs `infra/docker-compose.yml`, generates Prisma client, runs migrations & seed, starts API `:4000` and Web `:3000`).
- **API Unit Tests (no Docker needed)**: `pnpm --filter @sjbit/api test:unit`
- **Web Unit Tests**: `pnpm --filter @sjbit/web test`
- **Full DB Integration Tests (Docker or `TEST_DATABASE_URL_*`)**: `pnpm --filter @sjbit/api test`
- **Storybook**: `pnpm --filter @sjbit/web storybook` (or `build-storybook`)

## Verification Results (Observed on 2026-12-10)
| Check | Scope / Notes | Result |
| --- | --- | --- |
| `corepack pnpm install` | Generated `pnpm-lock.yaml`, installed 1005 packages | Passed |
| `corepack pnpm secret-scan` | Scanned 228 files | Passed |
| `corepack pnpm lint` (`biome lint .`) | 173 files checked | Passed (0 errors, 2 warnings, 1 info) |
| `corepack pnpm -r typecheck` | All 5 workspace packages (`ui-tokens`, `shared`, `api`, `web`, `config`) | Passed |
| `corepack pnpm --filter @sjbit/api exec prisma validate` | Validated `schema.prisma` (Prisma 7.10.1) | Passed |
| `corepack pnpm --filter @sjbit/api db:generate` | Generated Prisma Client to `src/generated/prisma` | Passed |
| `corepack pnpm --filter @sjbit/api test` | Real Testcontainers Postgres 16 + API unit suite (`concurrency` 10, `state-machine` 176, `security` 15, `contract-and-stubs` 75, `security-baseline` 9, `env-boot` 4) | **289 / 289 passed** |
| `corepack pnpm --filter @sjbit/web test` | jsdom + Testing Library; 4 files (`security-headers`, `effects-budget`, `api-client`, `components`) | **17 / 17 passed** |
| `corepack pnpm -r build` | API rolldown bundle (`92.22 kB`) + Next.js 16.4.6 production build (all 12 routes) | Passed |
| `corepack pnpm --filter @sjbit/web build-storybook` | Static Storybook bundle in `apps/web/storybook-static` | Passed |
| Live Next.js HTTP smoke check | `next start -p 3100` across `/`, `/venues`, `/book`, `/login`, `/my-bookings`, `/approver`, `/admin` | All 7 returned HTTP 200 with nonce CSP & `Permissions-Policy` |
| `infra/docker-compose.yml` (`postgres` on `:5432`) | Host `postgresql-x64-16` service is already listening on `:5432` | **Not started** (stop host `postgresql-x64-16` or adjust compose/env port before `pnpm dev`) |
| `apps/web/test/a11y.spec.ts` (Playwright + axe-core) | Requires Playwright Chromium install & running server | **Not run on this host** (configured for CI) |
| `corepack pnpm audit --audit-level=high` | Transitive dependency check | Reported 10 transitive advisories (1 critical `cross-spawn`, 3 high, 5 moderate, 1 low) |

## Mocks Still in Place (Replaced by Owning Phases)
- `MockPricingService` (`PRICING_SERVICE`) -> replaced by Phase 2
- `MockNotificationService` (`NOTIFICATION_SERVICE`) -> replaced by Phase 3
- `MockStorageService` (`STORAGE_SERVICE`) -> replaced by Phase 1
- `MockPaymentStatusReader` (`PAYMENT_STATUS_READER`) -> replaced by Phase 4
- All 74 API endpoints return HTTP `501 NOT_IMPLEMENTED` via stub controllers
- `NotificationBell`, `VenueCard`, `AvailabilityCalendar`, and phase route pages are placeholders

## Contract Requests
- None.

## Open `[CONFIRM]` Items
- `ALLOWED_EMAIL_DOMAIN=sjbit.edu.in` in `.env.example` (verify official SJBIT Google Workspace domain)
- Seeded department names (`CSE`, `ISE`, `ECE`, `EEE`, `ME`, `CV`) and placeholder venue names, capacities (`100`), buffer (`15` min), and zero tariffs (`base_price_paise=0`) in `apps/api/scripts/seed.mjs`
- Local environment notes on this machine: Docker Desktop (`29.10.1`) is installed and running (Testcontainers DB tests pass 289/289), while a native Windows `postgresql-x64-16` service is currently bound to port `5432` (stop that service before running `pnpm dev` / `docker compose up`). Git repository / GitHub remote is not initialized yet.
