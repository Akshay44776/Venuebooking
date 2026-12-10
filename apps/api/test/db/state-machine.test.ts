import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALLOWED_TRANSITIONS,
  BOOKING_STATUSES,
  TERMINAL_STATUSES,
  allTransitionPairs,
  eventsForTransition,
  type BookingStatus,
} from '@sjbit/shared';
import {
  BookingNotFoundError,
  BookingStateMachine,
  InvalidTransitionError,
  SlotConflictError,
} from '../../src/modules/booking-state/booking-state-machine';
import { appPool, createVenue, insertBooking, ownerPool, seedUsers, slot, withTx, type Seed } from './helpers';

const sm = new BookingStateMachine();

describe('transition table', () => {
  it('matches the contract: 24 allowed transitions, five terminal statuses, no self-transitions', () => {
    expect(allTransitionPairs()).toHaveLength(24);
    expect([...TERMINAL_STATUSES].sort()).toEqual(['CANCELLED', 'COMPLETED', 'EXPIRED', 'NO_SHOW', 'REJECTED']);
    for (const s of BOOKING_STATUSES) expect(ALLOWED_TRANSITIONS[s]).not.toContain(s);
  });
});

describe('BookingStateMachine (real Postgres, venue_app role)', () => {
  const owner = ownerPool();
  const app = appPool(10);
  let seed: Seed;
  let dayCounter = 0;

  beforeAll(async () => {
    seed = await seedUsers(owner);
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
  });

  /** One booking in `status`, on its own venue so no two cases collide on a slot. */
  const makeBooking = async (status: BookingStatus) => {
    const venueId = await createVenue(owner);
    const { start, end } = slot(dayCounter++ % 300, 10 * 60, 11 * 60);
    const id = await insertBooking(owner, { venueId, requesterId: seed.requesterId, status, start, end });
    return { id, venueId };
  };

  const statusOf = async (id: string) =>
    (await owner.query<{ status: BookingStatus }>('SELECT status FROM bookings WHERE id = $1', [id])).rows[0].status;
  const auditCount = async (id: string) =>
    (await owner.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type='booking' AND entity_id=$1`, [id])).rows[0].n;

  describe('every ALLOWED transition succeeds, writes an audit row and the right outbox events', () => {
    for (const [from, to] of allTransitionPairs()) {
      it(`${from} -> ${to}`, async () => {
        const { id, venueId } = await makeBooking(from);
        const result = await withTx(app, (tx) =>
          sm.transition(tx, { bookingId: id, to, actorId: seed.sponsorId, reason: 'test' }),
        );
        expect(result).toMatchObject({ from, to });
        expect(await statusOf(id)).toBe(to);
        expect(await auditCount(id)).toBe(1);

        const audit = (await owner.query(`SELECT actor_id, before, after FROM audit_log WHERE entity_id=$1`, [id])).rows[0];
        expect(audit.actor_id).toBe(seed.sponsorId);
        expect(audit.before).toEqual({ status: from });
        expect(audit.after).toEqual({ status: to, reason: 'test' });

        const outbox = await owner.query<{ type: string }>(
          `SELECT type FROM outbox_events WHERE payload->>'bookingId' = $1 ORDER BY created_at, id`, [id]);
        expect(outbox.rows.map((r) => r.type).sort()).toEqual([...eventsForTransition(from, to)].sort());
        if (outbox.rows.length) {
          const payload = (await owner.query(`SELECT payload FROM outbox_events WHERE payload->>'bookingId' = $1 LIMIT 1`, [id])).rows[0].payload;
          expect(payload).toMatchObject({ bookingId: id, venueId, from, to });
        }
      });
    }
  });

  describe('every FORBIDDEN transition is refused and leaves no trace', () => {
    const forbidden = BOOKING_STATUSES.flatMap((from) =>
      BOOKING_STATUSES.filter((to) => !ALLOWED_TRANSITIONS[from].includes(to)).map((to) => [from, to] as const),
    );
    it('covers the whole complement of the allow-list', () => {
      expect(forbidden).toHaveLength(13 * 13 - 24);
    });
    for (const [from, to] of forbidden) {
      it(`${from} -> ${to}`, async () => {
        const { id } = await makeBooking(from);
        await expect(
          withTx(app, (tx) => sm.transition(tx, { bookingId: id, to, actorId: null })),
        ).rejects.toBeInstanceOf(InvalidTransitionError);
        expect(await statusOf(id)).toBe(from);
        expect(await auditCount(id)).toBe(0);
      });
    }
  });

  it('unknown booking id -> BookingNotFoundError', async () => {
    await expect(
      withTx(app, (tx) => sm.transition(tx, { bookingId: '00000000-0000-4000-8000-000000000000', to: 'HELD', actorId: null })),
    ).rejects.toBeInstanceOf(BookingNotFoundError);
  });

  it('entering a blocking status when the slot is taken -> SlotConflictError, booking unchanged, transaction still usable', async () => {
    const venueId = await createVenue(owner);
    const { start, end } = slot(310, 10 * 60, 11 * 60);
    await insertBooking(owner, { venueId, requesterId: seed.requesterId, status: 'CONFIRMED', start, end });
    const draft = await insertBooking(owner, { venueId, requesterId: seed.requesterId, status: 'DRAFT', start, end });

    await withTx(app, async (tx) => {
      await expect(sm.transition(tx, { bookingId: draft, to: 'HELD', actorId: null })).rejects.toBeInstanceOf(SlotConflictError);
      // The savepoint kept the transaction alive: this still works and COMMIT succeeds.
      const still = await tx.query('SELECT status FROM bookings WHERE id = $1', [draft]);
      expect(still.rows[0].status).toBe('DRAFT');
    });
    expect(await statusOf(draft)).toBe('DRAFT');
    expect(await auditCount(draft)).toBe(0);
  });

  it('two concurrent, conflicting transitions on one booking: the row lock lets exactly one win', async () => {
    const { id } = await makeBooking('UNDER_REVIEW');
    const results = await Promise.allSettled([
      withTx(app, (tx) => sm.transition(tx, { bookingId: id, to: 'APPROVED', actorId: null })),
      withTx(app, (tx) => sm.transition(tx, { bookingId: id, to: 'REJECTED', actorId: null })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(loser.reason).toBeInstanceOf(InvalidTransitionError);
    expect(['APPROVED', 'REJECTED']).toContain(await statusOf(id));
    expect(await auditCount(id)).toBe(1);
  });

  it('a rolled-back transition leaves no audit row and no outbox row (atomic)', async () => {
    const { id } = await makeBooking('SUBMITTED');
    await expect(
      withTx(app, async (tx) => {
        await sm.transition(tx, { bookingId: id, to: 'UNDER_REVIEW', actorId: null });
        throw new Error('caller failed after the transition');
      }),
    ).rejects.toThrow('caller failed');
    expect(await statusOf(id)).toBe('SUBMITTED');
    expect(await auditCount(id)).toBe(0);
    const outbox = await owner.query(`SELECT 1 FROM outbox_events WHERE payload->>'bookingId' = $1`, [id]);
    expect(outbox.rowCount).toBe(0);
  });

  it('patch whitelist: hold_expires_at travels with the transition', async () => {
    const { id } = await makeBooking('DRAFT');
    const expires = new Date('2030-06-01T10:10:00Z');
    await withTx(app, (tx) => sm.transition(tx, { bookingId: id, to: 'HELD', actorId: null, patch: { hold_expires_at: expires } }));
    const row = (await owner.query(`SELECT hold_expires_at FROM bookings WHERE id=$1`, [id])).rows[0];
    expect(new Date(row.hold_expires_at).toISOString()).toBe(expires.toISOString());
  });
});
