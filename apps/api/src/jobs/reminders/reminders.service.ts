import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AuditService } from '../../common/audit.service';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { NotificationsService } from '../../modules/notifications/notifications.service';

interface PendingStepCandidate {
  approval_id: string;
  booking_id: string;
  venue_id: string;
  requester_id: string;
  step_order: number;
  approver_id: string | null;
  reminded_at: Date | null;
  escalated_at: Date | null;
  created_at: Date;
}

interface EventReminderCandidate {
  booking_id: string;
  venue_id: string;
  requester_id: string;
}

const HOUR_MS = 3_600_000;

@Injectable()
export class RemindersService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Reminders');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runReminderSweep().catch((e) => this.log.error(String(e))), 60_000);
    this.timer.unref?.();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  /**
   * Idempotently runs:
   * 1. Approval SLA reminders (24h, 48h) and Admin escalations (72h).
   * 2. Confirmed event reminders (24h and 2h prior to start) over email & push.
   */
  async runReminderSweep(nowMs = Date.now()): Promise<{
    reminders24h: number;
    reminders48h: number;
    escalations72h: number;
    eventReminders24h: number;
    eventReminders2h: number;
  }> {
    if (this.running) {
      return { reminders24h: 0, reminders48h: 0, escalations72h: 0, eventReminders24h: 0, eventReminders2h: 0 };
    }
    this.running = true;

    const nowDate = new Date(nowMs);
    let reminders24h = 0;
    let reminders48h = 0;
    let escalations72h = 0;
    let eventReminders24h = 0;
    let eventReminders2h = 0;

    try {
      const pending = await this.db.tx(async (tx) => {
        const { rows } = await tx.query<PendingStepCandidate>(
          `SELECT a.id AS approval_id, a.booking_id, b.venue_id, b.requester_id,
                  a.step_order, a.approver_id, a.reminded_at, a.escalated_at, a.created_at
             FROM approvals a
             JOIN bookings b ON b.id = a.booking_id
            WHERE b.status = 'UNDER_REVIEW'
              AND a.decision = 'PENDING'
              AND a.step_order = (
                SELECT min(a2.step_order)
                  FROM approvals a2
                 WHERE a2.booking_id = a.booking_id AND a2.decision = 'PENDING'
              )
              AND a.created_at <= ($1::timestamptz - interval '24 hours')
            ORDER BY a.created_at ASC
            LIMIT 100
            FOR UPDATE OF a SKIP LOCKED`,
          [nowDate.toISOString()],
        );

        const toNotify: Array<{
          kind: '24h' | '48h' | '72h';
          row: PendingStepCandidate;
        }> = [];

        for (const row of rows) {
          const ageMs = nowMs - row.created_at.getTime();
          if (ageMs >= 72 * HOUR_MS && !row.escalated_at) {
            await tx.query(`UPDATE approvals SET escalated_at = $2 WHERE id = $1`, [row.approval_id, nowDate]);
            await this.audit.record(
              {
                actorId: null,
                action: 'approval.escalated',
                entityType: 'approval',
                entityId: row.approval_id,
                after: { bookingId: row.booking_id, stepOrder: row.step_order },
              },
              tx,
            );
            toNotify.push({ kind: '72h', row });
          } else if (ageMs >= 48 * HOUR_MS && !row.escalated_at) {
            const sinceLastReminder = row.reminded_at ? nowMs - row.reminded_at.getTime() : Infinity;
            if (!row.reminded_at || sinceLastReminder >= 20 * HOUR_MS) {
              await tx.query(`UPDATE approvals SET reminded_at = $2 WHERE id = $1`, [row.approval_id, nowDate]);
              toNotify.push({ kind: '48h', row });
            }
          } else if (ageMs >= 24 * HOUR_MS && !row.reminded_at) {
            await tx.query(`UPDATE approvals SET reminded_at = $2 WHERE id = $1`, [row.approval_id, nowDate]);
            toNotify.push({ kind: '24h', row });
          }
        }
        return toNotify;
      });

      const admins = pending.some((p) => p.kind === '72h') ? await this.getActiveAdmins() : [];

      for (const item of pending) {
        if (item.kind === '24h' && item.row.approver_id) {
          await this.sendDual(item.row.approver_id, 'approval.reminder_24h', {
            bookingId: item.row.booking_id,
            venueId: item.row.venue_id,
            stepOrder: item.row.step_order,
            dedupeKey: `rem-24h:${item.row.approval_id}:${item.row.approver_id}`,
          });
          reminders24h += 1;
        } else if (item.kind === '48h' && item.row.approver_id) {
          await this.sendDual(item.row.approver_id, 'approval.reminder_48h', {
            bookingId: item.row.booking_id,
            venueId: item.row.venue_id,
            stepOrder: item.row.step_order,
            dedupeKey: `rem-48h:${item.row.approval_id}:${item.row.approver_id}`,
          });
          reminders48h += 1;
        } else if (item.kind === '72h') {
          const targets = admins.filter((id) => id !== item.row.requester_id);
          for (const adminId of targets) {
            await this.sendDual(adminId, 'approval.escalated', {
              bookingId: item.row.booking_id,
              venueId: item.row.venue_id,
              stepOrder: item.row.step_order,
              dedupeKey: `esc-72h:${item.row.approval_id}:${adminId}`,
            });
          }
          if (targets.length > 0) escalations72h += 1;
        }
      }

      // Upcoming CONFIRMED bookings (24h and 2h windows) -> Email + Push to Requester & Venue Manager
      eventReminders24h = await this.dispatchEventWindow(nowDate, 24, 'event.reminder_24h');
      eventReminders2h = await this.dispatchEventWindow(nowDate, 2, 'event.reminder_2h');

      return { reminders24h, reminders48h, escalations72h, eventReminders24h, eventReminders2h };
    } finally {
      this.running = false;
    }
  }

  private async dispatchEventWindow(
    nowDate: Date,
    hoursAhead: 24 | 2,
    template: 'event.reminder_24h' | 'event.reminder_2h',
  ): Promise<number> {
    const startWindowMs = nowDate.getTime() + (hoursAhead === 24 ? 22 * HOUR_MS : HOUR_MS);
    const endWindowMs = nowDate.getTime() + hoursAhead * HOUR_MS;

    const { rows } = await this.db.query<EventReminderCandidate>(
      `SELECT id AS booking_id, venue_id, requester_id
         FROM bookings
        WHERE status = 'CONFIRMED'
          AND lower(time_range) > $1::timestamptz
          AND lower(time_range) <= $2::timestamptz
        LIMIT 100`,
      [new Date(startWindowMs).toISOString(), new Date(endWindowMs).toISOString()],
    );

    let dispatched = 0;
    for (const row of rows) {
      const managers = await this.getVenueManagers(row.venue_id);
      const recipients = Array.from(new Set([row.requester_id, ...managers]));
      for (const userId of recipients) {
        const dedupeKey = `${template}:${row.booking_id}:${userId}`;
        for (const channel of ['EMAIL', 'PUSH'] as const) {
          await this.notifications
            .send({
              userId,
              channel,
              template,
              payload: { bookingId: row.booking_id, venueId: row.venue_id, dedupeKey },
            })
            .catch((err) => this.log.warn(`Event reminder warning bookingId=${row.booking_id}: ${String(err)}`));
        }
      }
      dispatched += 1;
    }
    return dispatched;
  }

  private async sendDual(userId: string, template: string, payload: Record<string, unknown>) {
    for (const channel of ['IN_APP', 'EMAIL'] as const) {
      await this.notifications
        .send({ userId, channel, template, payload })
        .catch((err) => this.log.warn(`Reminder notify failed template=${template} userId=${userId}: ${String(err)}`));
    }
  }

  private async getActiveAdmins(): Promise<string[]> {
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE role IN ('ADMIN', 'SUPER_ADMIN') AND is_active AND deleted_at IS NULL`,
    );
    return rows.map((r) => r.id);
  }

  private async getVenueManagers(venueId: string): Promise<string[]> {
    const { rows } = await this.db.query<{ user_id: string }>(
      `SELECT vm.user_id
         FROM venue_managers vm
         JOIN users u ON u.id = vm.user_id
        WHERE vm.venue_id = $1 AND u.is_active AND u.deleted_at IS NULL`,
      [venueId],
    );
    return rows.map((r) => r.user_id);
  }
}
