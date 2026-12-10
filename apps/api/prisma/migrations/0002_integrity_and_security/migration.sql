-- SJBIT Venue Booking - Phase 0 - migration 0002: integrity rules and security baseline.
-- Hand-written SQL (Prisma cannot express any of this). Do not edit after merge: add 0003+.

-- ------------------------------------------------------------------ bookings: range rules
-- time_range must be a bounded, non-empty half-open range [start, end).
ALTER TABLE bookings ADD CONSTRAINT bookings_time_range_valid CHECK (
  NOT isempty(time_range)
  AND NOT lower_inf(time_range) AND NOT upper_inf(time_range)
  AND lower_inc(time_range) AND NOT upper_inc(time_range)
);

-- blocked_range = [start, end + venue buffer). The buffer is added on ONE side only (after the
-- event). Padding both sides would force a gap of twice the buffer between back-to-back events.
-- The server never trusts a client-supplied blocked_range: this trigger always recomputes it.
CREATE FUNCTION bookings_set_blocked_range() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE buf integer;
BEGIN
  SELECT buffer_minutes INTO buf FROM venues WHERE id = NEW.venue_id;
  IF buf IS NULL THEN
    RAISE EXCEPTION 'venue % does not exist', NEW.venue_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  NEW.blocked_range := tstzrange(lower(NEW.time_range),
                                 upper(NEW.time_range) + make_interval(mins => buf), '[)');
  RETURN NEW;
END $$;

CREATE TRIGGER bookings_blocked_range_biu
  BEFORE INSERT OR UPDATE OF time_range, venue_id ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_set_blocked_range();

-- THE double-booking guard. Blocking statuses mirror packages/shared BLOCKING_STATUSES exactly
-- (a test in apps/api/test/db asserts they stay in sync).
ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (venue_id WITH =, blocked_range WITH &&)
  WHERE (status IN ('HELD','SUBMITTED','UNDER_REVIEW','CHANGES_REQUESTED','APPROVED','PAYMENT_PENDING','CONFIRMED'));

CREATE INDEX bookings_venue_time_gist ON bookings USING gist (venue_id, time_range);
CREATE INDEX bookings_requester_created_idx ON bookings (requester_id, created_at);
CREATE INDEX bookings_status_idx ON bookings (status);
CREATE INDEX bookings_hold_expiry_idx ON bookings (hold_expires_at) WHERE status = 'HELD';

-- ------------------------------------------------------------------ updated_at maintenance
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER venues_updated_at BEFORE UPDATE ON venues FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER site_assets_updated_at BEFORE UPDATE ON site_assets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER system_settings_updated_at BEFORE UPDATE ON system_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------------ audit_log is append-only
-- Defence in depth: (1) row triggers refuse UPDATE/DELETE for everyone, including the table
-- owner, (2) a statement trigger refuses TRUNCATE, (3) the app role has no such privileges.
CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- ------------------------------------------------------------------ least-privilege app role
-- Roles themselves are cluster-level and are created by infra/postgres/init/01-roles.sql
-- (docker) or by your DBA. This block only grants, and is a no-op if the role is missing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'venue_app') THEN
    GRANT USAGE ON SCHEMA public TO venue_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO venue_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO venue_app;

    -- audit_log: insert and read only.
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM venue_app;
    -- Soft delete only for users and venues; money and booking records are never hard-deleted.
    REVOKE DELETE, TRUNCATE ON users, venues, bookings, payments, refunds, invoices, approvals FROM venue_app;

    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venue_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO venue_app;
  END IF;
END $$;
