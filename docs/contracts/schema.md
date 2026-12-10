# Database Schema Contract

Source of truth: [0001_init](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/prisma/migrations/0001_init/migration.sql) and [0002_integrity_and_security](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/prisma/migrations/0002_integrity_and_security/migration.sql).  
Mirrored in [schema.prisma](file:///C:/Users/Kiran/OneDrive/Desktop/venue_book/apps/api/prisma/schema.prisma).

## Roles and Least Privilege
- **`venue_owner`**: owns the `venue` database and schema; used ONLY by migrations (`pnpm db:migrate`) and seed (`pnpm db:seed`).
- **`venue_app`**: runtime role used by the NestJS API (`DATABASE_URL`). `NOSUPERUSER NOCREATEDB NOCREATEROLE`.
  - Cannot `UPDATE`, `DELETE`, or `TRUNCATE` `audit_log` (enforced by both `REVOKE` and triggers).
  - Cannot hard-delete (`DELETE`/`TRUNCATE`) `users`, `venues`, `bookings`, `payments`, `refunds`, `invoices`, or `approvals`.
  - Cannot access `schema_migrations`.

## Core Tables
- Identity & Org: `users`, `departments`, `clubs`, `club_members`, `sessions`, `external_approvers`
- Venues & Media: `venues`, `venue_media`, `site_assets`, `venue_managers`, `venue_approval_steps`, `pricing_rules`, `blackout_dates`
- Bookings & Workflow: `booking_series`, `bookings`, `booking_addons`, `booking_documents`, `approvals`, `waitlist`, `checkins`
- Payments & Finance: `payments`, `refunds`, `invoices`, `webhook_events`
- Ops, Notifications & Feedback: `notifications`, `push_subscriptions`, `feedback`, `damage_reports`, `outbox_events`, `idempotency_keys`, `system_settings`, `audit_log`

## Critical Booking Constraints
1. **Valid half-open range**: `bookings.time_range` must be non-empty, bounded, and `[start, end)`.
2. **One-sided buffer trigger (`bookings_set_blocked_range`)**: `blocked_range` is always recomputed on `INSERT` or `UPDATE OF time_range, venue_id` as `[lower(time_range), upper(time_range) + venues.buffer_minutes)`. Never pad both sides.
3. **Exclusion constraint (`bookings_no_overlap`)**:
   ```sql
   EXCLUDE USING gist (venue_id WITH =, blocked_range WITH &&)
   WHERE (status IN ('HELD','SUBMITTED','UNDER_REVIEW','CHANGES_REQUESTED','APPROVED','PAYMENT_PENDING','CONFIRMED'))
   ```
   Postgres `SQLSTATE 23P01` (`exclusion_violation`) maps to `SLOT_CONFLICT` (HTTP `409`).
4. **Timezones & Money**: All timestamps stored as `timestamptz` (UTC); all money stored as `bigint` integer paise (`>= 0`).
5. **Prisma note**: `time_range` and `blocked_range` use `Unsupported("tstzrange")` in `schema.prisma`; read and write `bookings` ranges via parameterized SQL (`Db` / `$queryRaw`).
