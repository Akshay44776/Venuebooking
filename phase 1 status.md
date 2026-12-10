# Phase 1 status (Auth and Venues)

Brief: "Phase 1 - Auth and Venues, Version 2" (`Phase_1_Auth_and_Venues.pdf`).
Convention: same as `phase 0 status.md`.
Last updated: 2026-12-10 (Phase 1 implementation, tests, Storybook, contract requests, and handoff complete on branch `phase-1-auth-venues`).

## Plan / checklist
- [x] 0. Audit repo, read contracts, create this file
- [x] 1. API auth verified: `auth.service.ts`, `auth.controller.ts`, `two-factor.interceptor.ts`, `auth.module.ts`, `oidc.service.ts`, `identity-policy.ts`, `sessions.service.ts`, `twofactor.service.ts`, `lockout.service.ts`, `turnstile.service.ts`
- [x] 2. API users verified: `permissions.ts`, `cursor.ts`, `user-rules.ts`, `users.service.ts`, `users.controller.ts`, `users.module.ts`
- [x] 3. API venues verified: `venue-rules.ts`, `venue-access.service.ts`, `venues.service.ts`, `venues.controller.ts`, `venues.module.ts`
- [x] 4. API media verified: `media.config.ts`, `sniff.ts`, `image.pipeline.ts`, `s3.storage.ts` (`MEDIA_STORAGE`), `media.service.ts`, `media.controller.ts`, `media.module.ts`
- [x] 5. Script verified: `apps/api/scripts/create-super-admin.mjs`
- [x] 6. Web: sign-in page + `AuroraBackground` (`apps/web/src/app/(auth)/login/`, `apps/web/src/components/venue/AuroraBackground.tsx`)
- [x] 7. Web: venue listing (`VenueCard`, `VenuesBrowser`, `filters.ts`, `availability.ts`, `format.ts`)
- [x] 8. Web: venue detail (`VenueGallery` photo lightbox / 360 panorama / 3D GLB viewer, `RulesAccordion`, `VenueConstellation`, sticky panel)
- [x] 9. Tests: API unit + Postgres/Redis/Mock OIDC integration tests, Web unit tests, Playwright E2E + `axe-core` WCAG 2.2 AA tests
- [x] 10. Updated `apps/api/test/unit/contract-and-stubs.test.ts` & `security-baseline.test.ts` for Phase 1 `owner === 1` routes
- [x] 11. `docs/contract-requests/phase-1.md`, `docs/handoff/phase-1.md`, final status

## External Config Note
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are unset in `.env`. End-to-end OIDC tests run against an in-process RS256 Mock OIDC Provider (`apps/api/test/db/phase1-auth-oidc.test.ts`). Add real Google OAuth client credentials to `.env` before testing against live Google sign-in.
