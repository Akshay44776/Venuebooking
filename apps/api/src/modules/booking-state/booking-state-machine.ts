import {
  canTransition,
  eventsForTransition,
  type BookingEventPayload,
  type BookingStatus,
} from '@sjbit/shared';

/**
 * Minimal SQL surface the state machine needs. In the Nest app it is backed by a Prisma
 * interactive transaction ($queryRawUnsafe); in integration tests by a `pg` client. The caller owns
 * BEGIN/COMMIT: every transition must run inside a transaction so the row lock, the status change,
 * the audit row and the outbox row commit (or roll back) together.
 */
export interface SqlExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export class BookingNotFoundError extends Error {
  readonly code = 'NOT_FOUND' as const;
  constructor(bookingId: string) {
    super(`Booking ${bookingId} not found`);
  }
}

export class InvalidTransitionError extends Error {
  readonly code = 'INVALID_STATE_TRANSITION' as const;
  constructor(readonly from: BookingStatus, readonly to: BookingStatus) {
    super(`Booking cannot move from ${from} to ${to}`);
  }
}

/** The EXCLUDE constraint rejected the change: another blocking booking holds the slot. Maps to HTTP 409. */
export class SlotConflictError extends Error {
  readonly code = 'SLOT_CONFLICT' as const;
  constructor() {
    super('That time slot is no longer available');
  }
}

/** Columns a transition may update alongside the status. Anything else is rejected. */
const PATCHABLE = ['hold_expires_at', 'price_paise', 'deposit_paise'] as const;
export type BookingPatch = Partial<{
  hold_expires_at: Date | null;
  price_paise: number;
  deposit_paise: number;
}>;

export interface TransitionInput {
  bookingId: string;
  to: BookingStatus;
  /** null = system / job. */
  actorId: string | null;
  reason?: string;
  patch?: BookingPatch;
  ip?: string | null;
  userAgent?: string | null;
}

export interface TransitionResult {
  bookingId: string;
  from: BookingStatus;
  to: BookingStatus;
  events: string[];
}

/** Postgres SQLSTATE for exclusion_violation and deadlock_detected (concurrent GiST exclusion race). */
export const PG_EXCLUSION_VIOLATION = '23P01';
export const PG_DEADLOCK_DETECTED = '40P01';

export const isExclusionViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === PG_EXCLUSION_VIOLATION;

export const isSlotConflictDbError = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === PG_EXCLUSION_VIOLATION ||
    (err as { code?: string }).code === PG_DEADLOCK_DETECTED);

export class BookingStateMachine {
  /** The only code path allowed to write bookings.status. */
  async transition(tx: SqlExecutor, input: TransitionInput): Promise<TransitionResult> {
    const { bookingId, to, actorId } = input;

    // 1. Row lock: concurrent transitions on one booking are serialised.
    const locked = await tx.query<{ status: BookingStatus; venue_id: string }>(
      'SELECT status, venue_id FROM bookings WHERE id = $1 FOR UPDATE',
      [bookingId],
    );
    const row = locked.rows[0];
    if (!row) throw new BookingNotFoundError(bookingId);
    const from = row.status;

    // 2. Allow-list.
    if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);

    // 3. Update. A savepoint keeps the outer transaction usable if the exclusion constraint fires
    //    (entering a blocking status, e.g. DRAFT -> HELD, can lose the race for the slot).
    const sets = ['status = $2'];
    const params: unknown[] = [bookingId, to];
    for (const key of PATCHABLE) {
      if (input.patch && key in input.patch) {
        params.push(input.patch[key]);
        sets.push(`${key} = $${params.length}`);
      }
    }
    await tx.query('SAVEPOINT booking_transition');
    try {
      await tx.query(`UPDATE bookings SET ${sets.join(', ')} WHERE id = $1`, params);
      await tx.query('RELEASE SAVEPOINT booking_transition');
    } catch (err) {
      await tx.query('ROLLBACK TO SAVEPOINT booking_transition');
      if (isSlotConflictDbError(err)) throw new SlotConflictError();
      throw err;
    }

    // 4. Append-only audit row (same transaction).
    await tx.query(
      `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, before, after, ip, user_agent)
       VALUES ($1, 'booking.transition', 'booking', $2, $3::jsonb, $4::jsonb, $5, $6)`,
      [
        actorId,
        bookingId,
        JSON.stringify({ status: from }),
        JSON.stringify({ status: to, reason: input.reason ?? null }),
        input.ip ?? null,
        input.userAgent ?? null,
      ],
    );

    // 5. Transactional outbox: domain events commit with the state change or not at all.
    const events = eventsForTransition(from, to);
    const payload: BookingEventPayload = {
      bookingId,
      venueId: row.venue_id,
      from,
      to,
      actorId,
      occurredAt: new Date().toISOString(),
    };
    for (const type of events) {
      await tx.query('INSERT INTO outbox_events (type, payload) VALUES ($1, $2::jsonb)', [
        type,
        JSON.stringify(payload),
      ]);
    }

    return { bookingId, from, to, events };
  }
}
