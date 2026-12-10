import { Inject, Injectable } from '@nestjs/common';
import {
  PAYMENT_STATUS_READER,
  type Booking,
  type BookingStatus,
  type PaymentStatusReader,
} from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { assertOwnership, isAdmin } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { Db, RedisService } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { SlotEventsService } from '../availability/slot-events.service';
import {
  BookingStateMachine,
  SlotConflictError,
  isSlotConflictDbError,
  type SqlExecutor,
} from '../booking-state/booking-state-machine';
import type { AddonInput } from '../pricing/pricing-rules';
import { PricingEngineService } from '../pricing/pricing.service';
import { decodeCursor, encodeCursor } from '../users/cursor';
import {
  DEFAULT_MAX_RECURRENCE_WEEKS,
  HOLD_MINUTES,
  MAX_ACTIVE_HOLDS_PER_USER,
  assertBookingWindowAllowed,
  cleanBookingText,
  expandWeeklyRecurrence,
  type VenueConstraintSpec,
} from './booking-rules';

interface VenueRow {
  id: string;
  capacity: number;
  is_active: boolean;
  open_time: string;
  close_time: string;
  buffer_minutes: number;
  min_minutes: number;
  max_minutes: number;
  advance_days: number;
}

interface BookingRow {
  id: string;
  reference: string;
  venue_id: string;
  requester_id: string;
  sponsor_id: string | null;
  club_id: string | null;
  title: string;
  description: string | null;
  organiser: string | null;
  event_type: string | null;
  expected_attendance: number | null;
  status: BookingStatus;
  start_iso: string;
  end_iso: string;
  series_id: string | null;
  price_paise: string;
  deposit_paise: string;
  hold_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const BOOKING_COLUMNS = `id, reference, venue_id, requester_id, sponsor_id, club_id, title, description,
  organiser, event_type, expected_attendance, status,
  to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
  to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
  series_id, price_paise::text AS price_paise, deposit_paise::text AS deposit_paise,
  hold_expires_at, created_at, updated_at`;

const toBooking = (r: BookingRow): Booking => ({
  id: r.id,
  reference: r.reference,
  venueId: r.venue_id,
  requesterId: r.requester_id,
  sponsorId: r.sponsor_id,
  clubId: r.club_id,
  title: r.title,
  description: r.description,
  organiser: r.organiser,
  eventType: r.event_type,
  expectedAttendance: r.expected_attendance,
  status: r.status,
  time: { start: r.start_iso, end: r.end_iso },
  seriesId: r.series_id,
  pricePaise: Number(r.price_paise),
  depositPaise: Number(r.deposit_paise),
  holdExpiresAt: r.hold_expires_at ? r.hold_expires_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

const HOLD_RATE_LIMIT_PER_MIN = 10;

@Injectable()
export class BookingsService {
  constructor(
    private readonly db: Db,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly stateMachine: BookingStateMachine,
    private readonly pricing: PricingEngineService,
    private readonly events: SlotEventsService,
    @Inject(PAYMENT_STATUS_READER) private readonly payments: PaymentStatusReader,
  ) {}

  /** Enforces a stricter per-user limit (10/min) on slot hold requests than general reads. */
  private async throttleHold(userId: string): Promise<void> {
    try {
      if (typeof (this.redis.client as { multi?: unknown }).multi !== 'function') return;
      const bucket = `rl:hold:user:${userId}`;
      const res = await this.redis.client.multi().incr(bucket).expire(bucket, 60, 'NX').exec();
      const count = Number(res?.[0]?.[1] ?? 0);
      if (count > HOLD_RATE_LIMIT_PER_MIN) {
        throw new ApiException('RATE_LIMITED', 'Too many hold requests. Please wait a minute.');
      }
    } catch (err) {
      if (err instanceof ApiException) throw err;
    }
  }

  private async loadVenue(exec: SqlExecutor, venueId: string): Promise<VenueRow> {
    const { rows } = await exec.query<VenueRow>(
      `SELECT id, capacity, is_active,
              to_char(open_time, 'HH24:MI') AS open_time, to_char(close_time, 'HH24:MI') AS close_time,
              buffer_minutes, min_minutes, max_minutes, advance_days
         FROM venues
        WHERE id = $1 AND deleted_at IS NULL`,
      [venueId],
    );
    const venue = rows[0];
    if (!venue?.is_active) throw new ApiException('NOT_FOUND', 'Venue not found');
    return venue;
  }

  private venueSpec(v: VenueRow): VenueConstraintSpec {
    return {
      openTime: v.open_time,
      closeTime: v.close_time,
      minMinutes: v.min_minutes,
      maxMinutes: v.max_minutes,
      advanceDays: v.advance_days,
      bufferMinutes: v.buffer_minutes,
    };
  }

  /** Lazily expires any stale holds whose blocked_range overlaps `[start, end + buffer)`. */
  private async expireOverlappingStaleHolds(
    tx: SqlExecutor,
    venueId: string,
    range: { start: string; end: string },
    bufferMinutes: number,
  ): Promise<Array<{ id: string; start: string; end: string }>> {
    const { rows } = await tx.query<{ id: string; start_iso: string; end_iso: string }>(
      `SELECT id,
              to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
         FROM bookings
        WHERE venue_id = $1
          AND status = 'HELD'
          AND hold_expires_at <= now()
          AND blocked_range && tstzrange($2::timestamptz, ($3::timestamptz + make_interval(mins => $4)), '[)')
        FOR UPDATE SKIP LOCKED`,
      [venueId, range.start, range.end, bufferMinutes],
    );
    const released: Array<{ id: string; start: string; end: string }> = [];
    for (const row of rows) {
      await this.stateMachine.transition(tx, {
        bookingId: row.id,
        to: 'EXPIRED',
        actorId: null,
        reason: '10 minute hold expired before takeover',
        patch: { hold_expires_at: null },
      });
      released.push({ id: row.id, start: row.start_iso, end: row.end_iso });
    }
    return released;
  }

  private async hasBlackoutConflict(tx: SqlExecutor, venueId: string, start: string, end: string): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM blackout_dates
          WHERE (venue_id = $1 OR venue_id IS NULL)
            AND starts_at < $3::timestamptz
            AND ends_at > $2::timestamptz
       ) AS exists`,
      [venueId, start, end],
    );
    return rows[0]?.exists === true;
  }

  private async validateSponsorAndClub(
    exec: SqlExecutor,
    actor: Principal,
    sponsorId: string | undefined,
    clubId: string | undefined,
  ): Promise<void> {
    if (actor.role === 'STUDENT' && !sponsorId) {
      throw new ApiException('VALIDATION_FAILED', 'Students must select an active faculty sponsor.', [
        { path: 'body.sponsorId', message: 'Faculty sponsor required' },
      ]);
    }
    if (sponsorId) {
      const { rows } = await exec.query<{ role: string; is_active: boolean }>(
        `SELECT role, is_active FROM users WHERE id = $1 AND deleted_at IS NULL`,
        [sponsorId],
      );
      const sponsor = rows[0];
      if (!sponsor?.is_active || (sponsor.role !== 'FACULTY' && sponsor.role !== 'HOD')) {
        throw new ApiException('VALIDATION_FAILED', 'Faculty sponsor must be an active FACULTY or HOD account.', [
          { path: 'body.sponsorId', message: 'Invalid sponsor' },
        ]);
      }
    }
    if (clubId) {
      const { rows } = await exec.query<{ is_active: boolean }>(`SELECT is_active FROM clubs WHERE id = $1`, [clubId]);
      if (!rows[0]?.is_active) {
        throw new ApiException('VALIDATION_FAILED', 'Selected club does not exist or is inactive.', [
          { path: 'body.clubId', message: 'Invalid club' },
        ]);
      }
    }
  }

  async hold(actor: Principal, body: { venueId: string; time: { start: string; end: string } }, ctx: RequestContext = {}) {
    await this.throttleHold(actor.id);

    const holdExpiresAt = new Date(Date.now() + HOLD_MINUTES * 60_000);
    let released: Array<{ id: string; start: string; end: string }> = [];

    const bookingId = await this.db.tx(async (tx) => {
      const venue = await this.loadVenue(tx, body.venueId);
      assertBookingWindowAllowed(body.time, this.venueSpec(venue));

      const { rows: holdCounts } = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM bookings WHERE requester_id = $1 AND status = 'HELD' AND hold_expires_at > now()`,
        [actor.id],
      );
      if ((holdCounts[0]?.n ?? 0) >= MAX_ACTIVE_HOLDS_PER_USER) {
        throw new ApiException(
          'FORBIDDEN',
          `You can hold at most ${MAX_ACTIVE_HOLDS_PER_USER} slots at once. Release or complete one first.`,
          { reason: 'HOLD_CAP_REACHED' },
        );
      }

      released = await this.expireOverlappingStaleHolds(tx, body.venueId, body.time, venue.buffer_minutes);

      if (await this.hasBlackoutConflict(tx, body.venueId, body.time.start, body.time.end)) {
        throw new ApiException('SLOT_CONFLICT', 'Selected slot falls within a blackout period.');
      }

      const { rows: created } = await tx.query<{ id: string }>(
        `INSERT INTO bookings (venue_id, requester_id, title, status, time_range)
         VALUES ($1, $2, 'Slot hold', 'DRAFT', tstzrange($3::timestamptz, $4::timestamptz, '[)'))
         RETURNING id`,
        [body.venueId, actor.id, body.time.start, body.time.end],
      );
      const id = created[0]!.id;

      await this.stateMachine.transition(tx, {
        bookingId: id,
        to: 'HELD',
        actorId: actor.id,
        patch: { hold_expires_at: holdExpiresAt },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });

      return id;
    });

    try {
      await this.redis.client.set?.(`hold:${bookingId}`, '1', 'EX', HOLD_MINUTES * 60);
    } catch {
      // Redis countdown cache is secondary to Postgres hold_expires_at.
    }

    for (const stale of released) {
      await this.events.publish({ type: 'slot.released', venueId: body.venueId, start: stale.start, end: stale.end });
    }
    await this.events.publish({ type: 'slot.held', venueId: body.venueId, start: body.time.start, end: body.time.end });

    return { bookingId, holdExpiresAt: holdExpiresAt.toISOString() };
  }

  async releaseHold(actor: Principal, bookingId: string, ctx: RequestContext = {}): Promise<void> {
    const info = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ venue_id: string; requester_id: string; status: BookingStatus; start_iso: string; end_iso: string }>(
        `SELECT venue_id, requester_id, status,
                to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
                to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
           FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId],
      );
      const row = rows[0];
      if (!row) throw new ApiException('NOT_FOUND', 'Booking hold not found');
      assertOwnership(actor, [row.requester_id]);
      if (row.status !== 'HELD') {
        throw new ApiException('INVALID_STATE_TRANSITION', 'Only an active slot hold can be released.');
      }
      await this.stateMachine.transition(tx, {
        bookingId,
        to: 'EXPIRED',
        actorId: actor.id,
        reason: 'Hold released by requester',
        patch: { hold_expires_at: null },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });
      return row;
    });

    try {
      await this.redis.client.del?.(`hold:${bookingId}`);
    } catch {
      // Ignore Redis cleanup failure after commit.
    }
    await this.events.publish({ type: 'slot.released', venueId: info.venue_id, start: info.start_iso, end: info.end_iso });
  }

  async create(
    actor: Principal,
    body: {
      holdId: string;
      title: string;
      description?: string;
      organiser?: string;
      eventType?: string;
      expectedAttendance?: number;
      sponsorId?: string;
      clubId?: string;
      addons?: AddonInput[];
      recurrenceRule?: string;
    },
    ctx: RequestContext = {},
  ): Promise<Booking> {
    const title = cleanBookingText(body.title);
    if (!title || title.length < 3) {
      throw new ApiException('VALIDATION_FAILED', 'Booking title must be at least 3 characters.', [
        { path: 'body.title', message: 'Title too short' },
      ]);
    }
    const description = cleanBookingText(body.description);
    const organiser = cleanBookingText(body.organiser);
    const eventType = cleanBookingText(body.eventType);

    const { rows: maxWeekSetting } = await this.db.query<{ value: unknown }>(
      `SELECT value FROM system_settings WHERE key = 'booking.max_recurrence_weeks' LIMIT 1`,
    );
    const maxWeeks =
      typeof maxWeekSetting[0]?.value === 'number' && maxWeekSetting[0].value > 0
        ? Math.trunc(maxWeekSetting[0].value)
        : DEFAULT_MAX_RECURRENCE_WEEKS;

    const { booking, extraBooked } = await this.db.tx(async (tx) => {
      await this.validateSponsorAndClub(tx, actor, body.sponsorId, body.clubId);

      const { rows: holdRows } = await tx.query<BookingRow & { expired_now: boolean }>(
        `SELECT ${BOOKING_COLUMNS}, (hold_expires_at IS NOT NULL AND hold_expires_at <= now()) AS expired_now
           FROM bookings
          WHERE id = $1
          FOR UPDATE`,
        [body.holdId],
      );
      const hold = holdRows[0];
      if (!hold) throw new ApiException('NOT_FOUND', 'Hold not found');
      assertOwnership(actor, [hold.requester_id]);

      if (hold.status !== 'HELD' || hold.expired_now) {
        if (hold.status === 'HELD' && hold.expired_now) {
          await this.stateMachine.transition(tx, {
            bookingId: hold.id,
            to: 'EXPIRED',
            actorId: null,
            reason: 'Hold expired before submission',
            patch: { hold_expires_at: null },
          });
        }
        throw new ApiException('INVALID_STATE_TRANSITION', 'Your slot hold has expired or was already used.');
      }

      const venue = await this.loadVenue(tx, hold.venue_id);
      if (body.expectedAttendance !== undefined && body.expectedAttendance > venue.capacity) {
        throw new ApiException(
          'VALIDATION_FAILED',
          `Expected attendance (${body.expectedAttendance}) exceeds venue capacity (${venue.capacity}).`,
          [{ path: 'body.expectedAttendance', message: 'Exceeds venue capacity' }],
        );
      }

      const baseSlot = { start: hold.start_iso, end: hold.end_iso };
      const occurrences = body.recurrenceRule
        ? expandWeeklyRecurrence(baseSlot, body.recurrenceRule, maxWeeks)
        : [baseSlot];

      let seriesId: string | null = null;
      const extraBookedSlots: Array<{ start: string; end: string }> = [];

      if (occurrences.length > 1) {
        const conflicts: Array<{ weekIndex: number; start: string; end: string; reason: string }> = [];
        for (let idx = 1; idx < occurrences.length; idx += 1) {
          const occ = occurrences[idx]!;
          try {
            assertBookingWindowAllowed(occ, this.venueSpec(venue));
          } catch (err) {
            conflicts.push({
              weekIndex: idx + 1,
              start: occ.start,
              end: occ.end,
              reason: err instanceof ApiException ? err.message : 'Outside operating hours or advance window',
            });
            continue;
          }

          await this.expireOverlappingStaleHolds(tx, venue.id, occ, venue.buffer_minutes);

          if (await this.hasBlackoutConflict(tx, venue.id, occ.start, occ.end)) {
            conflicts.push({ weekIndex: idx + 1, start: occ.start, end: occ.end, reason: 'Blackout date' });
            continue;
          }

          const { rows: overlap } = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS(
               SELECT 1 FROM bookings
                WHERE venue_id = $1
                  AND id <> $2
                  AND blocked_range && tstzrange($3::timestamptz, ($4::timestamptz + make_interval(mins => $5)), '[)')
                  AND status IN ('HELD','SUBMITTED','UNDER_REVIEW','CHANGES_REQUESTED','APPROVED','PAYMENT_PENDING','CONFIRMED')
             ) AS exists`,
            [venue.id, hold.id, occ.start, occ.end, venue.buffer_minutes],
          );
          if (overlap[0]?.exists) {
            conflicts.push({ weekIndex: idx + 1, start: occ.start, end: occ.end, reason: 'Already booked or held' });
          }
        }

        if (conflicts.length > 0) {
          throw new ApiException(
            'SLOT_CONFLICT',
            `${conflicts.length} recurring week${conflicts.length === 1 ? '' : 's'} cannot be booked.`,
            { conflicts },
          );
        }

        const { rows: seriesRows } = await tx.query<{ id: string }>(
          `INSERT INTO booking_series (requester_id, rule, occurrences) VALUES ($1, $2, $3) RETURNING id`,
          [actor.id, body.recurrenceRule!, occurrences.length],
        );
        seriesId = seriesRows[0]!.id;
      }

      // Compute authoritative server price for initial hold and save addons
      const firstEstimate = await this.pricing.estimate({
        venueId: venue.id,
        start: baseSlot.start,
        end: baseSlot.end,
        addons: body.addons,
      });

      await tx.query(
        `UPDATE bookings
            SET title = $2, description = $3, organiser = $4, event_type = $5,
                expected_attendance = $6, sponsor_id = $7, club_id = $8, series_id = $9
          WHERE id = $1`,
        [
          hold.id,
          title,
          description,
          organiser,
          eventType,
          body.expectedAttendance ?? null,
          body.sponsorId ?? null,
          body.clubId ?? null,
          seriesId,
        ],
      );

      for (const addon of body.addons ?? []) {
        await tx.query(`INSERT INTO booking_addons (booking_id, addon_code, quantity) VALUES ($1, $2, $3)`, [
          hold.id,
          addon.code.toUpperCase(),
          addon.quantity,
        ]);
      }

      await this.stateMachine.transition(tx, {
        bookingId: hold.id,
        to: 'SUBMITTED',
        actorId: actor.id,
        patch: {
          hold_expires_at: null,
          price_paise: firstEstimate.totalPaise,
          deposit_paise: firstEstimate.depositPaise,
        },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });

      // Insert & transition each recurring week occurrence inside the same atomic transaction
      for (let idx = 1; idx < occurrences.length; idx += 1) {
        const occ = occurrences[idx]!;
        const occPrice = await this.pricing.estimate({
          venueId: venue.id,
          start: occ.start,
          end: occ.end,
          addons: body.addons,
        });
        const { rows: inserted } = await tx.query<{ id: string }>(
          `INSERT INTO bookings (venue_id, requester_id, sponsor_id, club_id, title, description, organiser,
                                 event_type, expected_attendance, status, time_range, series_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT', tstzrange($10::timestamptz, $11::timestamptz, '[)'), $12)
           RETURNING id`,
          [
            venue.id,
            actor.id,
            body.sponsorId ?? null,
            body.clubId ?? null,
            title,
            description,
            organiser,
            eventType,
            body.expectedAttendance ?? null,
            occ.start,
            occ.end,
            seriesId,
          ],
        );
        const childId = inserted[0]!.id;
        for (const addon of body.addons ?? []) {
          await tx.query(`INSERT INTO booking_addons (booking_id, addon_code, quantity) VALUES ($1, $2, $3)`, [
            childId,
            addon.code.toUpperCase(),
            addon.quantity,
          ]);
        }
        await this.stateMachine.transition(tx, { bookingId: childId, to: 'HELD', actorId: actor.id });
        await this.stateMachine.transition(tx, {
          bookingId: childId,
          to: 'SUBMITTED',
          actorId: actor.id,
          patch: {
            hold_expires_at: null,
            price_paise: occPrice.totalPaise,
            deposit_paise: occPrice.depositPaise,
          },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        });
        extraBookedSlots.push(occ);
      }

      const { rows: fresh } = await tx.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1`, [hold.id]);
      return { booking: toBooking(fresh[0]!), extraBooked: extraBookedSlots };
    });

    try {
      await this.redis.client.del?.(`hold:${body.holdId}`);
    } catch {
      // Ignore Redis cleanup failure.
    }
    await this.events.publish({ type: 'slot.booked', venueId: booking.venueId, start: booking.time.start, end: booking.time.end });
    for (const occ of extraBooked) {
      await this.events.publish({ type: 'slot.booked', venueId: booking.venueId, start: occ.start, end: occ.end });
    }

    return booking;
  }

  async update(
    actor: Principal,
    bookingId: string,
    body: {
      title?: string;
      description?: string;
      organiser?: string;
      eventType?: string;
      expectedAttendance?: number;
      sponsorId?: string;
      clubId?: string;
      addons?: AddonInput[];
    },
    ctx: RequestContext = {},
  ): Promise<Booking> {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const current = rows[0];
      if (!current) throw new ApiException('NOT_FOUND', 'Booking not found');
      assertOwnership(actor, [current.requester_id]);

      if (current.status !== 'DRAFT' && current.status !== 'CHANGES_REQUESTED') {
        throw new ApiException(
          'INVALID_STATE_TRANSITION',
          'Only DRAFT or CHANGES_REQUESTED bookings can be edited before resubmission.',
        );
      }

      const nextSponsorId = body.sponsorId !== undefined ? body.sponsorId : (current.sponsor_id ?? undefined);
      const nextClubId = body.clubId !== undefined ? body.clubId : (current.club_id ?? undefined);
      await this.validateSponsorAndClub(tx, actor, nextSponsorId, nextClubId);

      const venue = await this.loadVenue(tx, current.venue_id);
      if (body.expectedAttendance !== undefined && body.expectedAttendance > venue.capacity) {
        throw new ApiException(
          'VALIDATION_FAILED',
          `Expected attendance (${body.expectedAttendance}) exceeds venue capacity (${venue.capacity}).`,
          [{ path: 'body.expectedAttendance', message: 'Exceeds venue capacity' }],
        );
      }

      const nextTitle = body.title !== undefined ? cleanBookingText(body.title) : current.title;
      if (!nextTitle || nextTitle.length < 3) {
        throw new ApiException('VALIDATION_FAILED', 'Booking title must be at least 3 characters.', [
          { path: 'body.title', message: 'Title too short' },
        ]);
      }

      const nextDescription = body.description !== undefined ? cleanBookingText(body.description) : current.description;
      const nextOrganiser = body.organiser !== undefined ? cleanBookingText(body.organiser) : current.organiser;
      const nextEventType = body.eventType !== undefined ? cleanBookingText(body.eventType) : current.event_type;
      const nextAttendance = body.expectedAttendance !== undefined ? body.expectedAttendance : current.expected_attendance;

      await tx.query(
        `UPDATE bookings
            SET title = $2, description = $3, organiser = $4, event_type = $5,
                expected_attendance = $6, sponsor_id = $7, club_id = $8
          WHERE id = $1`,
        [bookingId, nextTitle, nextDescription, nextOrganiser, nextEventType, nextAttendance, nextSponsorId ?? null, nextClubId ?? null],
      );

      let addonsForEstimate: AddonInput[] = [];
      if (body.addons !== undefined) {
        await tx.query(`DELETE FROM booking_addons WHERE booking_id = $1`, [bookingId]);
        for (const addon of body.addons) {
          await tx.query(`INSERT INTO booking_addons (booking_id, addon_code, quantity) VALUES ($1, $2, $3)`, [
            bookingId,
            addon.code.toUpperCase(),
            addon.quantity,
          ]);
        }
        addonsForEstimate = body.addons;
      } else {
        const { rows: existingAddons } = await tx.query<{ addon_code: string; quantity: number }>(
          `SELECT addon_code, quantity FROM booking_addons WHERE booking_id = $1`,
          [bookingId],
        );
        addonsForEstimate = existingAddons.map((a) => ({ code: a.addon_code, quantity: a.quantity }));
      }

      const estimate = await this.pricing.estimate({
        venueId: current.venue_id,
        start: current.start_iso,
        end: current.end_iso,
        addons: addonsForEstimate,
      });

      if (current.status === 'CHANGES_REQUESTED') {
        await this.stateMachine.transition(tx, {
          bookingId,
          to: 'SUBMITTED',
          actorId: actor.id,
          reason: 'Updated after changes requested and resubmitted',
          patch: { price_paise: estimate.totalPaise, deposit_paise: estimate.depositPaise },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        });
      } else {
        await tx.query(`UPDATE bookings SET price_paise = $2, deposit_paise = $3 WHERE id = $1`, [
          bookingId,
          estimate.totalPaise,
          estimate.depositPaise,
        ]);
      }

      await this.audit.record(
        { actorId: actor.id, action: 'booking.updated', entityType: 'booking', entityId: bookingId, ip: ctx.ip, userAgent: ctx.userAgent },
        tx,
      );

      const { rows: updated } = await tx.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1`, [bookingId]);
      return toBooking(updated[0]!);
    });
  }

  async reschedule(
    actor: Principal,
    bookingId: string,
    body: { time: { start: string; end: string }; reason?: string },
    ctx: RequestContext = {},
  ): Promise<Booking> {
    const reason = cleanBookingText(body.reason) ?? undefined;
    const paidRows = await this.payments.forBooking(bookingId);
    const hasMoneyMovement = paidRows.some((p) =>
      p.status === 'AUTHORIZED' || p.status === 'CAPTURED' || p.status === 'PARTIALLY_REFUNDED',
    );
    if (hasMoneyMovement) {
      throw new ApiException(
        'INVALID_STATE_TRANSITION',
        'Paid bookings cannot be rescheduled directly; please cancel under the refund policy and rebook.',
      );
    }

    const { booking, oldStart, oldEnd } = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const current = rows[0];
      if (!current) throw new ApiException('NOT_FOUND', 'Booking not found');
      assertOwnership(actor, [current.requester_id]);

      if (current.status !== 'SUBMITTED' && current.status !== 'UNDER_REVIEW' && current.status !== 'APPROVED') {
        throw new ApiException(
          'INVALID_STATE_TRANSITION',
          'Only SUBMITTED, UNDER_REVIEW, or unpaid APPROVED bookings can be rescheduled.',
        );
      }

      const venue = await this.loadVenue(tx, current.venue_id);
      assertBookingWindowAllowed(body.time, this.venueSpec(venue));
      await this.expireOverlappingStaleHolds(tx, venue.id, body.time, venue.buffer_minutes);

      if (await this.hasBlackoutConflict(tx, venue.id, body.time.start, body.time.end)) {
        throw new ApiException('SLOT_CONFLICT', 'Selected reschedule slot falls inside a blackout period.');
      }

      const { rows: addonRows } = await tx.query<{ addon_code: string; quantity: number }>(
        `SELECT addon_code, quantity FROM booking_addons WHERE booking_id = $1`,
        [bookingId],
      );
      const estimate = await this.pricing.estimate({
        venueId: current.venue_id,
        start: body.time.start,
        end: body.time.end,
        addons: addonRows.map((a) => ({ code: a.addon_code, quantity: a.quantity })),
      });

      await tx.query('SAVEPOINT booking_reschedule_range');
      try {
        await tx.query(
          `UPDATE bookings
              SET time_range = tstzrange($2::timestamptz, $3::timestamptz, '[)'),
                  price_paise = $4,
                  deposit_paise = $5
            WHERE id = $1`,
          [bookingId, body.time.start, body.time.end, estimate.totalPaise, estimate.depositPaise],
        );
      } catch (err) {
        await tx.query('ROLLBACK TO SAVEPOINT booking_reschedule_range');
        if (isSlotConflictDbError(err)) throw new SlotConflictError();
        throw err;
      }

      if (current.status === 'UNDER_REVIEW' || current.status === 'APPROVED') {
        await this.stateMachine.transition(tx, {
          bookingId,
          to: 'SUBMITTED',
          actorId: actor.id,
          reason: reason ?? 'Rescheduled slot; approvals restarted',
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        });
      } else {
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'booking.rescheduled',
            entityType: 'booking',
            entityId: bookingId,
            before: { start: current.start_iso, end: current.end_iso },
            after: { start: body.time.start, end: body.time.end, reason },
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
          tx,
        );
        await tx.query(`INSERT INTO outbox_events (type, payload) VALUES ($1, $2::jsonb)`, [
          'booking.submitted',
          JSON.stringify({
            bookingId,
            venueId: current.venue_id,
            from: 'SUBMITTED',
            to: 'SUBMITTED',
            actorId: actor.id,
            occurredAt: new Date().toISOString(),
          }),
        ]);
      }

      const { rows: fresh } = await tx.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1`, [bookingId]);
      return { booking: toBooking(fresh[0]!), oldStart: current.start_iso, oldEnd: current.end_iso };
    });

    await this.events.publish({ type: 'slot.released', venueId: booking.venueId, start: oldStart, end: oldEnd });
    await this.events.publish({ type: 'slot.booked', venueId: booking.venueId, start: booking.time.start, end: booking.time.end });
    return booking;
  }

  async list(
    actor: Principal,
    query: { cursor?: string; limit: number; status?: BookingStatus; venueId?: string },
  ) {
    const conds: string[] = [];
    const params: unknown[] = [];
    const push = (val: unknown) => {
      params.push(val);
      return `$${params.length}`;
    };

    if (!isAdmin(actor)) {
      conds.push(`requester_id = ${push(actor.id)}`);
    }
    if (query.status) {
      conds.push(`status = ${push(query.status)}::booking_status`);
    }
    if (query.venueId) {
      conds.push(`venue_id = ${push(query.venueId)}`);
    }
    if (query.cursor) {
      const cur = decodeCursor(query.cursor, 2);
      if (!cur) throw new ApiException('VALIDATION_FAILED', 'Invalid cursor', [{ path: 'query.cursor', message: 'Invalid' }]);
      const cAt = push(cur[0]);
      const cId = push(cur[1]);
      conds.push(`(created_at, id) < (${cAt}::timestamptz, ${cId}::uuid)`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const limitPh = push(query.limit + 1);
    const { rows } = await this.db.query<BookingRow>(
      `SELECT ${BOOKING_COLUMNS} FROM bookings ${where} ORDER BY created_at DESC, id DESC LIMIT ${limitPh}`,
      params,
    );

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? encodeCursor([last.created_at.toISOString(), last.id]) : null;

    return { items: slice.map(toBooking), nextCursor };
  }

  async getById(actor: Principal, bookingId: string): Promise<Booking> {
    const { rows } = await this.db.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1`, [bookingId]);
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Booking not found');
    assertOwnership(actor, [row.requester_id, row.sponsor_id]);
    return toBooking(row);
  }
}
