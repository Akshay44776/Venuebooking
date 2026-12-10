import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { BookingStatus } from '@sjbit/shared';
import { isSlotConflictDbError, SlotConflictError } from '../../src/modules/booking-state/booking-state-machine';

export const ownerPool = () =>
  new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 5 });

/** Pool for the least-privilege runtime role - the one the app really uses. */
export const appPool = (max = 5) =>
  new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_APP, max });

export interface Seed {
  requesterId: string;
  sponsorId: string;
}

export const seedUsers = async (owner: pg.Pool): Promise<Seed> => {
  const requesterId = randomUUID();
  const sponsorId = randomUUID();
  await owner.query(
    `INSERT INTO users (id, email, name, role) VALUES
       ($1, $3, 'Test Student', 'STUDENT'),
       ($2, $4, 'Test Faculty', 'FACULTY')`,
    [requesterId, sponsorId, `student-${requesterId}@example.test`, `faculty-${sponsorId}@example.test`],
  );
  return { requesterId, sponsorId };
};

/** Each test makes its own venue, so tests never contend for the same slot. */
export const createVenue = async (owner: pg.Pool, bufferMinutes = 15): Promise<string> => {
  const id = randomUUID();
  await owner.query(
    `INSERT INTO venues (id, slug, name, type, capacity, buffer_minutes)
     VALUES ($1, $2, 'Test Venue [PLACEHOLDER]', 'OTHER', 100, $3)`,
    [id, `test-venue-${id}`, bufferMinutes],
  );
  return id;
};

/** Fixed far-future day so slots never depend on "now". Minutes are from 00:00 UTC. */
export const slot = (dayOffset: number, startMin: number, endMin: number) => {
  const base = Date.UTC(2030, 0, 1 + dayOffset);
  return {
    start: new Date(base + startMin * 60_000).toISOString(),
    end: new Date(base + endMin * 60_000).toISOString(),
  };
};

/**
 * Raw insert. tstzrange columns are Unsupported in Prisma, so bookings are always inserted with SQL.
 * blocked_range is deliberately NOT supplied: the trigger computes it from the venue buffer.
 */
export const insertBooking = async (
  db: pg.Pool | pg.PoolClient,
  args: { venueId: string; requesterId: string; status?: BookingStatus; start: string; end: string },
): Promise<string> => {
  const id = randomUUID();
  await db.query(
    `INSERT INTO bookings (id, venue_id, requester_id, title, status, time_range)
     VALUES ($1, $2, $3, 'Test booking', $4::booking_status, tstzrange($5::timestamptz, $6::timestamptz, '[)'))`,
    [id, args.venueId, args.requesterId, args.status ?? 'SUBMITTED', args.start, args.end],
  );
  return id;
};

/** What the API layer does with a DB error: exclusion violation / GiST deadlock -> SlotConflictError -> HTTP 409. */
export const mapDbError = (err: unknown): unknown => (isSlotConflictDbError(err) ? new SlotConflictError() : err);

export const withTx = async <T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};
