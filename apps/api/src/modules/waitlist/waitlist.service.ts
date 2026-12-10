import { Inject, Injectable } from '@nestjs/common';
import { NOTIFICATION_SERVICE, type NotificationService } from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { assertOwnership } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';

interface WaitlistRow {
  id: string;
  venue_id: string;
  user_id: string;
  start_iso: string;
  end_iso: string;
  notified_at: Date | null;
}

@Injectable()
export class WaitlistService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    @Inject(NOTIFICATION_SERVICE) private readonly notifications: NotificationService,
  ) {}

  async join(
    actor: Principal,
    body: { venueId: string; time: { start: string; end: string } },
    ctx: RequestContext = {},
  ) {
    const { rows: venueRows } = await this.db.query<{ id: string; is_active: boolean }>(
      `SELECT id, is_active FROM venues WHERE id = $1 AND deleted_at IS NULL`,
      [body.venueId],
    );
    if (!venueRows[0]?.is_active) {
      throw new ApiException('NOT_FOUND', 'Venue not found');
    }

    const { rows: existing } = await this.db.query<WaitlistRow>(
      `SELECT id, venue_id, user_id,
              to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
              notified_at
         FROM waitlist
        WHERE venue_id = $1 AND user_id = $2 AND time_range = tstzrange($3::timestamptz, $4::timestamptz, '[)')
        LIMIT 1`,
      [body.venueId, actor.id, body.time.start, body.time.end],
    );
    if (existing[0]) {
      return {
        id: existing[0].id,
        venueId: existing[0].venue_id,
        time: { start: existing[0].start_iso, end: existing[0].end_iso },
        notifiedAt: existing[0].notified_at ? existing[0].notified_at.toISOString() : null,
      };
    }

    const { rows: inserted } = await this.db.query<WaitlistRow>(
      `INSERT INTO waitlist (venue_id, user_id, time_range)
       VALUES ($1, $2, tstzrange($3::timestamptz, $4::timestamptz, '[)'))
       RETURNING id, venue_id, user_id,
                 to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
                 to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
                 notified_at`,
      [body.venueId, actor.id, body.time.start, body.time.end],
    );
    const row = inserted[0]!;
    await this.audit.record({
      actorId: actor.id,
      action: 'waitlist.joined',
      entityType: 'waitlist',
      entityId: row.id,
      after: { venueId: body.venueId, ...body.time },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    return {
      id: row.id,
      venueId: row.venue_id,
      time: { start: row.start_iso, end: row.end_iso },
      notifiedAt: null,
    };
  }

  async leave(actor: Principal, waitlistId: string, ctx: RequestContext = {}): Promise<void> {
    const { rows } = await this.db.query<{ id: string; user_id: string }>(`SELECT id, user_id FROM waitlist WHERE id = $1`, [
      waitlistId,
    ]);
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Waitlist entry not found');
    assertOwnership(actor, [row.user_id]);
    await this.db.query(`DELETE FROM waitlist WHERE id = $1`, [waitlistId]);
    await this.audit.record({
      actorId: actor.id,
      action: 'waitlist.left',
      entityType: 'waitlist',
      entityId: waitlistId,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
  }

  /** Notifies waiting users in FIFO order without automatically reserving the slot. */
  async notifyForReleasedSlot(venueId: string, startIso: string, endIso: string): Promise<number> {
    const notified = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ id: string; user_id: string }>(
        `SELECT id, user_id
           FROM waitlist
          WHERE venue_id = $1
            AND notified_at IS NULL
            AND time_range && tstzrange($2::timestamptz, $3::timestamptz, '[)')
          ORDER BY created_at ASC
          LIMIT 25
          FOR UPDATE SKIP LOCKED`,
        [venueId, startIso, endIso],
      );
      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.id);
      await tx.query(`UPDATE waitlist SET notified_at = now() WHERE id = ANY($1::uuid[])`, [ids]);
      return rows;
    });

    for (const entry of notified) {
      await this.notifications.send({
        userId: entry.user_id,
        channel: 'IN_APP',
        template: 'waitlist.slot_released',
        payload: { venueId, start: startIso, end: endIso },
      });
    }
    return notified.length;
  }
}
