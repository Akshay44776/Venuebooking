# Phase 0 status

Brief: "Phase 0 - Foundations, Version 2" (`Phase 0 Foundations.pdf`).
Last updated: 2026-12-10, step 11 of 11 (all unit & Testcontainers DB tests 289/289 + web 17/17 passing).

## Steps
- [x] 1. Audit what already exists
- [x] 2. Run the existing DB tests to get a baseline: 201/201 passed, typecheck clean (Postgres 16, 2026-12-10 on prior host)
- [x] 3. Root tooling: turbo, scripts, infra, .env.example, packages/config, packages/ui-tokens, all package.json files
- [x] 4. packages/shared: schemas/*, contract.ts (all 74 endpoints + OpenAPI), slots.ts, services.ts
- [x] 5. apps/api: NestJS app, Prisma schema & generated client, security baseline, 501 stubs, dev auth, seed, mocks, audit
- [x] 6. API tests (boot guard, security, all 74 stubs, and real Testcontainers Postgres DB tests) and generated `docs/contracts/openapi.json` (**289/289 passed**)
- [x] 7. apps/web: shell, tokens, theme toggle, effects budget, motion kit, asset system, status components, CSP middleware, route groups (17/17 unit tests passed, `next build` & live route smoke check passed)
- [x] 8. Storybook (`build-storybook` passed) and Playwright axe-core spec (`test/a11y.spec.ts` written, requires Playwright browser install / CI to execute)
- [x] 9. GitHub Actions CI (`.github/workflows/ci.yml` with SHA-pinned actions)
- [x] 10. docs/contracts, docs/decisions, docs/handoff/phase-0.md
- [x] 11. Final verification and `pnpm-lock.yaml` generated

## Remaining host/environment actions
- Before running `pnpm dev` (`infra/docker-compose.yml`), stop the Windows `postgresql-x64-16` service currently bound to port `5432` (`Stop-Service postgresql-x64-16` as Admin) so Docker Postgres can bind `127.0.0.1:5432`.
- Initialize git repository and push to GitHub to run `.github/workflows/ci.yml`.
- Run `corepack enable pnpm` in an elevated terminal (or install `pnpm` globally on `PATH`) so `turbo run typecheck` / `build` can locate `pnpm` directly.
