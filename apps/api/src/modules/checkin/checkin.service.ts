import { Inject, Injectable } from '@nestjs/common';
import type { BookingStatus } from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { isAdmin } from '../../common/auth';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { verifySignedQrToken } from '../tickets/tickets-rules';

export type ScanResultKind = 'ADMITTED' | 'ALREADY_CHECKED_IN' | 'INVALID' | 'WRONG_TIME';

const EARLY_OPEN_MS = 60 * 60_000; // Check-in opens 60m prior [CONFIRM]
const LATE_CLOSE_MS = 30 * 60_000; // Grace 30m after scheduled end [CONFIRM]

@Injectable()
export class CheckinService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async scan(
    actor: Principal,
    token: string,
    ctx: RequestContext = {},
    nowMs = Date.now(),
  ): Promise<{ result: ScanResultKind; bookingReference: string | null }> {
    const payload = verifySignedQrToken(token, this.env.QR_SIGNING_SECRET);
    if (!payload) {
      return { result: 'INVALID', bookingReference: null };
    }

    return this.db.tx(async (tx) => {
      const { rows: bRows } = await tx.query<{
        id: string;
        reference: string;
        venue_id: string;
        status: BookingStatus;
        start_ms: number;
        end_ms: number;
      }>(
        `SELECT id, reference, venue_id, status,
                (extract(epoch FROM lower(time_range)) * 1000)::double precision AS start_ms,
                (extract(epoch FROM upper(time_range)) * 1000)::double precision AS end_ms
           FROM bookings
          WHERE id = $1
          FOR UPDATE`,
        [payload.bid],
      );
      const booking = bRows[0];
      if (!booking || booking.venue_id !== payload.vid || booking.reference !== payload.ref) {
        return { result: 'INVALID', bookingReference: null };
      }

      if (!isAdmin(actor)) {
        const { rows: mgr } = await tx.query(
          `SELECT 1 FROM venue_managers WHERE venue_id = $1 AND user_id = $2`,
          [booking.venue_id, actor.id],
        );
        if (mgr.length === 0) {
          throw new ApiException('FORBIDDEN', 'You are not assigned to scan tickets at this venue.');
        }
      }

      if (booking.status !== 'CONFIRMED') {
        return { result: 'INVALID', bookingReference: booking.reference };
      }

      const { rows: existing } = await tx.query<{ id: string }>(
        `SELECT id FROM checkins WHERE booking_id = $1 LIMIT 1`,
        [booking.id],
      );
      if (existing.length > 0) {
        return { result: 'ALREADY_CHECKED_IN', bookingReference: booking.reference };
      }

      if (nowMs < booking.start_ms - EARLY_OPEN_MS || nowMs > booking.end_ms + LATE_CLOSE_MS) {
        return { result: 'WRONG_TIME', bookingReference: booking.reference };
      }

      const { rows: ins } = await tx.query<{ id: string }>(
        `INSERT INTO checkins (booking_id, scanned_by) VALUES ($1, $2) RETURNING id`,
        [booking.id, actor.id],
      );

      await this.audit.record(
        {
          actorId: actor.id,
          action: 'checkin.admitted',
          entityType: 'checkin',
          entityId: ins[0]!.id,
          after: { bookingId: booking.id, venueId: booking.venue_id, reference: booking.reference },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
        tx,
      );

      return { result: 'ADMITTED', bookingReference: booking.reference };
    });
  }
}
