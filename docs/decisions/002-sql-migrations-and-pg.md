# ADR 002: SQL Migrations and `pg` Driver for `tstzrange`

- **Status**: Accepted (Phase 0)
- **Context**: Prisma does not natively model PostgreSQL `tstzrange`, `EXCLUDE USING gist`, PL/pgSQL triggers (`bookings_set_blocked_range`, `audit_log_immutable`), or `REVOKE` least-privilege grants.
- **Decision**:
  - Hand-written SQL migrations under `apps/api/prisma/migrations/` are the database source of truth, applied in order with SHA-256 checksum verification by `apps/api/scripts/migrate.mjs`.
  - `apps/api/prisma/schema.prisma` mirrors all tables for Prisma Client (`prisma generate`) while marking `time_range` and `blocked_range` as `Unsupported("tstzrange")`.
  - Runtime queries and `BookingStateMachine` use the `pg` pool (`Db` service as `venue_app`) so `tstzrange` and `FOR UPDATE` / `SAVEPOINT` semantics are first-class.
