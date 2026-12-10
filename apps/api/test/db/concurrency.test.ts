import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { SlotConflictError } from '../../src/modules/booking-state/booking-state-machine';
import { appPool, createVenue, insertBooking, mapDbError, ownerPool, seedUsers, slot, type Seed } from './helpers';

/**
 * The double-booking guard. Written first, because everything else depends on it.
 * All inserts run as the least-privilege `venue_app` role.
 */
describe('double-booking constraint (bookings_no_overlap)', () => {
  const owner = ownerPool();
  const app = appPool(50); // one connection per parallel attempt
  let seed: Seed;

  beforeAll(async () => {
    seed = await seedUsers(owner);
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
  });

  const tryInsert = (venueId: string, start: string, end: string, status: 'HELD' | 'SUBMITTED' = 'SUBMITTED') =>
    insertBooking(app, { venueId, requesterId: seed.requesterId, status, start, end });

  it('50 parallel inserts for one slot: exactly one succeeds, 49 get a slot conflict (HTTP 409)', async () => {
    const venueId = await createVenue(owner);
    const { start, end } = slot(0, 10 * 60, 11 * 60);

    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () => tryInsert(venueId, start, end)),
    );

    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(49);
    for (const f of failed) expect(mapDbError(f.reason)).toBeInstanceOf(SlotConflictError);

    const { rows } = await owner.query('SELECT count(*)::int AS n FROM bookings WHERE venue_id = $1', [venueId]);
    expect(rows[0].n).toBe(1);
  });

  it('50 parallel inserts with OVERLAPPING (not identical) ranges: still exactly one winner', async () => {
    const venueId = await createVenue(owner);
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => {
        const { start, end } = slot(1, 600 + i, 660 + i); // every pair overlaps
        return tryInsert(venueId, start, end);
      }),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('back-to-back bookings separated by exactly the buffer succeed', async () => {
    const venueId = await createVenue(owner, 15);
    const a = slot(2, 10 * 60, 11 * 60); // blocked until 11:15
    const b = slot(2, 11 * 60 + 15, 12 * 60); // starts exactly at the buffer's end
    await expect(tryInsert(venueId, a.start, a.end)).resolves.toBeTruthy();
    await expect(tryInsert(venueId, b.start, b.end)).resolves.toBeTruthy();
  });

  it('one minute inside the buffer is rejected', async () => {
    const venueId = await createVenue(owner, 15);
    const a = slot(3, 10 * 60, 11 * 60);
    const tooClose = slot(3, 11 * 60 + 14, 12 * 60);
    await tryInsert(venueId, a.start, a.end);
    await expect(tryInsert(venueId, tooClose.start, tooClose.end).catch((e) => Promise.reject(mapDbError(e)))).rejects.toBeInstanceOf(SlotConflictError);
  });

  it('buffer is one-sided: an event may END exactly `buffer` before the next one starts (gap = 1x, not 2x)', async () => {
    const venueId = await createVenue(owner, 15);
    const later = slot(4, 10 * 60, 11 * 60);
    const earlier = slot(4, 8 * 60, 9 * 60 + 45); // its blocked range ends at 10:00 sharp
    await tryInsert(venueId, later.start, later.end);
    await expect(tryInsert(venueId, earlier.start, earlier.end)).resolves.toBeTruthy();

    const tooLate = slot(4, 7 * 60, 9 * 60 + 46); // blocked until 10:01 -> collides
    await expect(tryInsert(venueId, tooLate.start, tooLate.end).catch((e) => Promise.reject(mapDbError(e)))).rejects.toBeInstanceOf(SlotConflictError);
  });

  it('blocked_range is computed by the database; a client-supplied value is ignored', async () => {
    const venueId = await createVenue(owner, 30);
    const { start, end } = slot(5, 10 * 60, 11 * 60);
    const id = (
      await app.query<{ id: string }>(
        `INSERT INTO bookings (venue_id, requester_id, title, status, time_range, blocked_range)
         VALUES ($1, $2, 'forged', 'SUBMITTED', tstzrange($3::timestamptz, $4::timestamptz, '[)'),
                 tstzrange('2030-01-06T00:00Z', '2030-01-06T00:01Z', '[)')) RETURNING id`,
        [venueId, seed.requesterId, start, end],
      )
    ).rows[0].id;
    const { rows } = await owner.query<{ lo: string; hi: string }>(
      `SELECT lower(blocked_range) AS lo, upper(blocked_range) AS hi FROM bookings WHERE id = $1`,
      [id],
    );
    expect(new Date(rows[0].lo).toISOString()).toBe(start);
    expect(new Date(rows[0].hi).toISOString()).toBe(new Date(new Date(end).getTime() + 30 * 60_000).toISOString());
  });

  it('only the seven blocking statuses block: REJECTED, EXPIRED, CANCELLED, COMPLETED, NO_SHOW, DRAFT do not', async () => {
    const venueId = await createVenue(owner);
    const { start, end } = slot(6, 10 * 60, 11 * 60);
    await tryInsert(venueId, start, end); // live booking holds the slot
    for (const status of ['DRAFT', 'REJECTED', 'EXPIRED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] as const) {
      await expect(
        insertBooking(app, { venueId, requesterId: seed.requesterId, status, start, end }),
      ).resolves.toBeTruthy();
    }
  });

  it('CHANGES_REQUESTED still blocks the slot', async () => {
    const venueId = await createVenue(owner);
    const { start, end } = slot(7, 10 * 60, 11 * 60);
    await insertBooking(app, { venueId, requesterId: seed.requesterId, status: 'CHANGES_REQUESTED', start, end });
    await expect(tryInsert(venueId, start, end).catch((e) => Promise.reject(mapDbError(e)))).rejects.toBeInstanceOf(SlotConflictError);
  });

  it('different venues never conflict', async () => {
    const v1 = await createVenue(owner);
    const v2 = await createVenue(owner);
    const { start, end } = slot(8, 10 * 60, 11 * 60);
    await expect(tryInsert(v1, start, end)).resolves.toBeTruthy();
    await expect(tryInsert(v2, start, end)).resolves.toBeTruthy();
  });

  it('rejects empty, inverted and open-ended ranges', async () => {
    const venueId = await createVenue(owner);
    const q = (range: string) =>
      (app as pg.Pool).query(
        `INSERT INTO bookings (venue_id, requester_id, title, status, time_range)
         VALUES ($1, $2, 'bad', 'DRAFT', ${range})`,
        [venueId, seed.requesterId],
      );
    await expect(q(`'empty'::tstzrange`)).rejects.toThrow();
    await expect(q(`tstzrange('2030-02-01T10:00Z','2030-02-01T10:00Z','[)')`)).rejects.toThrow();
    await expect(q(`tstzrange('2030-02-01T10:00Z','2030-02-01T11:00Z','[]')`)).rejects.toThrow();
    await expect(q(`tstzrange('2030-02-01T10:00Z', NULL, '[)')`)).rejects.toThrow();
  });
});
