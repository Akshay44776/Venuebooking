-- SJBIT Venue Booking - Phase 0 - migration 0001: complete schema.
-- Conventions: ids are uuid (audit_log: identity bigint), money is integer paise (bigint),
-- every instant is timestamptz (UTC). Opening hours are wall-clock `time` in Asia/Kolkata
-- (see docs/decisions/0003-opening-hours-wall-clock.md). Integrity rules live in 0002.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------- enums
CREATE TYPE user_role AS ENUM ('STUDENT','CLUB_LEAD','FACULTY','HOD','VENUE_MANAGER','ADMIN','SUPER_ADMIN');
CREATE TYPE venue_type AS ENUM ('AUDITORIUM','SEMINAR_HALL','SPORTS_HALL','MEETING_ROOM','LAB','OUTDOOR','OTHER');
CREATE TYPE media_kind AS ENUM ('PHOTO','PANORAMA','MODEL');
CREATE TYPE pricing_applies_to AS ENUM ('INTERNAL','EXTERNAL');
CREATE TYPE pricing_day_type AS ENUM ('ANY','WEEKDAY','WEEKEND','HOLIDAY');
CREATE TYPE pricing_unit AS ENUM ('HOUR','SESSION');
CREATE TYPE booking_status AS ENUM (
  'DRAFT','HELD','SUBMITTED','UNDER_REVIEW','CHANGES_REQUESTED','APPROVED','PAYMENT_PENDING',
  'CONFIRMED','COMPLETED','REJECTED','EXPIRED','CANCELLED','NO_SHOW');
CREATE TYPE scan_status AS ENUM ('PENDING','CLEAN','INFECTED','FAILED');
CREATE TYPE approval_decision AS ENUM ('PENDING','APPROVED','REJECTED','CHANGES');
CREATE TYPE payment_kind AS ENUM ('FEE','DEPOSIT');
CREATE TYPE payment_status AS ENUM ('CREATED','AUTHORIZED','CAPTURED','FAILED','PARTIALLY_REFUNDED','REFUNDED');
CREATE TYPE refund_status AS ENUM ('PENDING','PROCESSED','FAILED');
CREATE TYPE webhook_status AS ENUM ('RECEIVED','PROCESSED','FAILED','IGNORED');
CREATE TYPE notification_channel AS ENUM ('EMAIL','SMS','PUSH','IN_APP');
CREATE TYPE notification_status AS ENUM ('PENDING','SENT','FAILED','READ');

-- ---------------------------------------------------------------- identity
CREATE TABLE departments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  code         text NOT NULL UNIQUE,
  hod_user_id  uuid                      -- FK added below (users <-> departments cycle)
);

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL UNIQUE CHECK (email = lower(email)),
  name            text NOT NULL,
  role            user_role NOT NULL DEFAULT 'STUDENT',
  department_id   uuid REFERENCES departments(id),
  usn             text,
  phone_enc       text,                  -- encrypted with DATA_ENCRYPTION_KEY, never plaintext
  is_active       boolean NOT NULL DEFAULT true,
  totp_secret_enc text,                  -- encrypted with DATA_ENCRYPTION_KEY
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz            -- soft delete only
);
ALTER TABLE departments ADD CONSTRAINT departments_hod_fk FOREIGN KEY (hod_user_id) REFERENCES users(id);
CREATE INDEX users_department_idx ON users (department_id);
CREATE INDEX users_role_idx ON users (role) WHERE deleted_at IS NULL;

CREATE TABLE clubs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE club_members (
  club_id uuid NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  is_lead boolean NOT NULL DEFAULT false,
  PRIMARY KEY (club_id, user_id)
);
CREATE INDEX club_members_user_idx ON club_members (user_id);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  token_family  uuid NOT NULL,
  refresh_hash  text NOT NULL,           -- hash only, never the token
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_family_idx ON sessions (token_family);
CREATE UNIQUE INDEX sessions_refresh_hash_key ON sessions (refresh_hash);

-- ---------------------------------------------------------------- venues
CREATE TABLE venues (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                    text NOT NULL UNIQUE,
  name                    text NOT NULL,
  type                    venue_type NOT NULL DEFAULT 'OTHER',
  capacity                integer NOT NULL CHECK (capacity >= 0),
  description             text,
  amenities               jsonb NOT NULL DEFAULT '[]'::jsonb,
  rules                   text,
  floor_plan              jsonb,         -- zones: [{ name, capacity, path? }]
  owner_department_id     uuid REFERENCES departments(id),
  owning_institutions     jsonb NOT NULL DEFAULT '[]'::jsonb,
  base_price_paise        bigint NOT NULL DEFAULT 0 CHECK (base_price_paise >= 0),
  deposit_paise           bigint NOT NULL DEFAULT 0 CHECK (deposit_paise >= 0),
  deposit_before_approval boolean NOT NULL DEFAULT false,
  open_time               time NOT NULL DEFAULT '08:00',   -- Asia/Kolkata wall clock
  close_time              time NOT NULL DEFAULT '20:00',   -- Asia/Kolkata wall clock
  buffer_minutes          integer NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 720),
  min_minutes             integer NOT NULL DEFAULT 30 CHECK (min_minutes > 0),
  max_minutes             integer NOT NULL DEFAULT 480 CHECK (max_minutes >= min_minutes),
  advance_days            integer NOT NULL DEFAULT 60 CHECK (advance_days >= 0),
  is_active               boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  deleted_at              timestamptz    -- soft delete only
);
CREATE INDEX venues_type_idx ON venues (type) WHERE deleted_at IS NULL;

CREATE TABLE venue_media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    uuid NOT NULL REFERENCES venues(id),
  kind        media_kind NOT NULL DEFAULT 'PHOTO',
  storage_key text NOT NULL,
  alt         text NOT NULL DEFAULT '',
  sort_order  integer NOT NULL DEFAULT 0,
  is_cover    boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX venue_media_venue_idx ON venue_media (venue_id, sort_order);
CREATE UNIQUE INDEX venue_media_one_cover ON venue_media (venue_id) WHERE is_cover;

CREATE TABLE site_assets (
  slot        text PRIMARY KEY,          -- must exist in the slot registry in packages/shared
  storage_key text NOT NULL,
  mime        text NOT NULL,
  size_bytes  bigint NOT NULL CHECK (size_bytes > 0),
  width       integer,
  height      integer,
  updated_by  uuid REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE venue_managers (
  venue_id uuid NOT NULL REFERENCES venues(id),
  user_id  uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (venue_id, user_id)
);
CREATE INDEX venue_managers_user_idx ON venue_managers (user_id);

CREATE TABLE venue_approval_steps (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id         uuid NOT NULL REFERENCES venues(id),
  step_order       integer NOT NULL CHECK (step_order > 0),
  role             user_role NOT NULL,
  department_scope uuid REFERENCES departments(id),
  UNIQUE (venue_id, step_order)
);

CREATE TABLE external_approvers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL UNIQUE CHECK (email = lower(email)),
  invited_by uuid NOT NULL REFERENCES users(id),
  venue_id   uuid REFERENCES venues(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pricing_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id     uuid NOT NULL REFERENCES venues(id),
  applies_to   pricing_applies_to NOT NULL,
  day_type     pricing_day_type NOT NULL DEFAULT 'ANY',
  unit         pricing_unit NOT NULL DEFAULT 'HOUR',
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  addon_code   text,                      -- null = venue hire itself
  valid_from   date NOT NULL DEFAULT CURRENT_DATE,
  valid_to     date,
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX pricing_rules_venue_idx ON pricing_rules (venue_id, applies_to);

CREATE TABLE blackout_dates (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id  uuid REFERENCES venues(id),   -- null = all venues
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  reason    text NOT NULL DEFAULT '',
  CHECK (ends_at > starts_at)
);
CREATE INDEX blackout_dates_venue_idx ON blackout_dates (venue_id, starts_at);

-- ---------------------------------------------------------------- bookings
CREATE TABLE booking_series (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES users(id),
  rule         text NOT NULL,             -- RRULE string
  occurrences  integer NOT NULL CHECK (occurrences > 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE booking_reference_seq START 1000;

CREATE TABLE bookings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference           text NOT NULL UNIQUE
                        DEFAULT ('SJB-' || to_char(now() AT TIME ZONE 'Asia/Kolkata','YYMM') || '-' || lpad(nextval('booking_reference_seq')::text, 6, '0')),
  venue_id            uuid NOT NULL REFERENCES venues(id),
  requester_id        uuid NOT NULL REFERENCES users(id),
  sponsor_id          uuid REFERENCES users(id),     -- faculty sponsor, required for students (enforced in service)
  club_id             uuid REFERENCES clubs(id),
  title               text NOT NULL,
  description         text,
  organiser           text,
  event_type          text,
  expected_attendance integer CHECK (expected_attendance IS NULL OR expected_attendance >= 0),
  status              booking_status NOT NULL DEFAULT 'DRAFT',
  time_range          tstzrange NOT NULL,
  blocked_range       tstzrange NOT NULL,            -- set by trigger: [start, end + venue buffer)
  series_id           uuid REFERENCES booking_series(id),
  price_paise         bigint NOT NULL DEFAULT 0 CHECK (price_paise >= 0),
  deposit_paise       bigint NOT NULL DEFAULT 0 CHECK (deposit_paise >= 0),
  hold_expires_at     timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking_addons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid NOT NULL REFERENCES bookings(id),
  addon_code  text NOT NULL,
  quantity    integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  price_paise bigint NOT NULL DEFAULT 0 CHECK (price_paise >= 0)
);
CREATE INDEX booking_addons_booking_idx ON booking_addons (booking_id);

CREATE TABLE booking_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid NOT NULL REFERENCES bookings(id),
  storage_key    text NOT NULL,
  original_name  text NOT NULL,
  mime           text NOT NULL,
  size_bytes     bigint NOT NULL CHECK (size_bytes > 0),
  sha256         char(64) NOT NULL,
  scanned_status scan_status NOT NULL DEFAULT 'PENDING',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_documents_booking_idx ON booking_documents (booking_id);

CREATE TABLE approvals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid NOT NULL REFERENCES bookings(id),
  step_order  integer NOT NULL CHECK (step_order > 0),
  approver_id uuid REFERENCES users(id),
  decision    approval_decision NOT NULL DEFAULT 'PENDING',
  comment     text,
  decided_at  timestamptz,
  reminded_at timestamptz,
  escalated_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approvals_booking_idx ON approvals (booking_id, step_order);
CREATE INDEX approvals_inbox_idx ON approvals (approver_id) WHERE decision = 'PENDING';

-- ---------------------------------------------------------------- payments
CREATE TABLE payments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id           uuid NOT NULL REFERENCES bookings(id),
  kind                 payment_kind NOT NULL,
  razorpay_order_id    text NOT NULL UNIQUE,
  razorpay_payment_id  text UNIQUE,
  amount_paise         bigint NOT NULL CHECK (amount_paise > 0),
  currency             char(3) NOT NULL DEFAULT 'INR',
  status               payment_status NOT NULL DEFAULT 'CREATED',
  method               text,
  captured_at          timestamptz,
  idempotency_key      text UNIQUE,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_booking_idx ON payments (booking_id);

CREATE TABLE refunds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id         uuid NOT NULL REFERENCES payments(id),
  razorpay_refund_id text UNIQUE,
  amount_paise       bigint NOT NULL CHECK (amount_paise > 0),
  reason             text,
  status             refund_status NOT NULL DEFAULT 'PENDING',
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_payment_idx ON refunds (payment_id);

CREATE TABLE invoices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number      text NOT NULL UNIQUE,
  booking_id  uuid NOT NULL REFERENCES bookings(id),
  payment_id  uuid REFERENCES payments(id),
  storage_key text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL,
  event_id     text NOT NULL UNIQUE,       -- provider event id: replays are dropped
  payload      jsonb NOT NULL,
  processed_at timestamptz,
  status       webhook_status NOT NULL DEFAULT 'RECEIVED',
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- messaging, waitlist, check-in
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  channel    notification_channel NOT NULL,
  template   text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at    timestamptz,
  read_at    timestamptz,
  status     notification_status NOT NULL DEFAULT 'PENDING',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  endpoint   text NOT NULL UNIQUE,
  keys       jsonb NOT NULL,               -- { p256dh, auth }
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

CREATE TABLE waitlist (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    uuid NOT NULL REFERENCES venues(id),
  user_id     uuid NOT NULL REFERENCES users(id),
  time_range  tstzrange NOT NULL,
  notified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX waitlist_venue_idx ON waitlist USING gist (venue_id, time_range);

CREATE TABLE checkins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  scanned_by uuid NOT NULL REFERENCES users(id),
  scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkins_booking_idx ON checkins (booking_id);

CREATE TABLE feedback (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id),
  rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE damage_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid NOT NULL REFERENCES bookings(id),
  reported_by uuid NOT NULL REFERENCES users(id),
  description text NOT NULL,
  photos      jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- platform plumbing
CREATE TABLE outbox_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts     integer NOT NULL DEFAULT 0
);
CREATE INDEX outbox_unpublished_idx ON outbox_events (created_at) WHERE published_at IS NULL;

CREATE TABLE idempotency_keys (
  key          text NOT NULL,
  user_id      uuid NOT NULL REFERENCES users(id),
  request_hash text NOT NULL,              -- same key + different body => 422
  response     jsonb,
  status_code  integer,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_expiry_idx ON idempotency_keys (expires_at);

CREATE TABLE system_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    uuid,                        -- null = system
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  before      jsonb,
  after       jsonb,
  ip          text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, id);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, id);
