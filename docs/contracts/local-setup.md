# Local Setup Guide

## Prerequisites
- Node.js `>= 22` (tested on `v24.15.0`)
- `pnpm@12.23.0` (`corepack enable` or `corepack pnpm`)
- Docker Desktop / Docker Engine (for `infra/docker-compose.yml`: Postgres 16, Redis 7, MinIO, ClamAV, Mailpit, and Testcontainers)

## Quick Start (with Docker)
1. Install dependencies:
   ```sh
   pnpm install --frozen-lockfile
   ```
2. Start services, generate `.env` with random local secrets and `AUTH_DEV_STUB=true`, migrate, seed, and boot API (`:4000`) + Web (`:3000`):
   ```sh
   pnpm dev
   ```
3. Storybook (port `6006`):
   ```sh
   pnpm --filter @sjbit/web storybook
   ```

## Dev Auth Stub
When `AUTH_DEV_STUB=true` and `NODE_ENV !== 'production'`, requests with header `x-dev-user: <ROLE>` (`STUDENT`, `CLUB_LEAD`, `FACULTY`, `HOD`, `VENUE_MANAGER`, `ADMIN`, `SUPER_ADMIN`) authenticate as the seeded placeholder user for that role (`dev-<role>@example.test`).  
The API refuses to start if `AUTH_DEV_STUB=true` with `NODE_ENV=production`.

## Running Tests
- Unit tests (no Docker required):
  ```sh
  pnpm --filter @sjbit/api test:unit
  pnpm --filter @sjbit/web test
  ```
- Full test suite including real Postgres/Redis DB integration tests (requires Docker OR `TEST_DATABASE_URL_OWNER` + `TEST_DATABASE_URL_APP`):
  ```sh
  pnpm test
  ```
- Accessibility checks (Playwright + axe-core, requires built web app & Playwright Chromium):
  ```sh
  pnpm --filter @sjbit/web test:a11y
  ```
