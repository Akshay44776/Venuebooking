import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { type BookingEventPayload, type DomainEventType, QUEUES } from '@sjbit/shared';
import { Worker } from 'bullmq';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import { NotificationsService } from '../../modules/notifications/notifications.service';

interface BookingAudienceRow {
  id: string;
  venue_id: string;
  requester_id: string;
  sponsor_id: string | null;
}

@Injectable()
export class NotificationsWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('NotificationsWorker');
  private worker?: Worker<BookingEventPayload>;

  constructor(
    private readonly db: Db,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    try {
      this.worker = new Worker<BookingEventPayload>(
        QUEUES.notifications,
        async (job) => {
          await this.handleDomainEvent(job.name as DomainEventType, job.data, job.id ?? undefined);
        },
        { connection: redisConnection(this.env.REDIS_URL), concurrency: 5 },
      );
      this.worker.on('error', (err) => this.log.warn(`Worker error: ${err.message}`));
    } catch (err) {
      this.log.warn(`Worker startup skipped: ${String(err)}`);
    }
  }

  async onApplicationShutdown() {
    await this.worker?.close();
  }

  /**
   * Fans out every Phase 3 domain event to its contract recipients and channels.
   * Deduplicated per eventId so BullMQ retries or duplicate deliveries emit once.
   */
  async handleDomainEvent(eventType: DomainEventType, payload: BookingEventPayload, eventId?: string): Promise<void> {
    if (!payload?.bookingId) return;

    const { rows } = await this.db.query<BookingAudienceRow>(
      `SELECT id, venue_id, requester_id, sponsor_id FROM bookings WHERE id = $1`,
      [payload.bookingId],
    );
    const booking = rows[0];
    if (!booking) return;

    const dedupeBase = `${eventId || `${eventType}:${payload.bookingId}:${payload.occurredAt}`}:${eventType}`;
    const baseData = {
      bookingId: booking.id,
      venueId: booking.venue_id,
      eventType,
    };

    const sendDual = async (userId: string, template: string, extra: Record<string, unknown> = {}) => {
      const dKey = `${dedupeBase}:${userId}:${template}`;
      await this.notifications.send({
        userId,
        channel: 'IN_APP',
        template,
        payload: { ...baseData, ...extra, dedupeKey: dKey },
      });
      await this.notifications.send({
        userId,
        channel: 'EMAIL',
        template,
        payload: { ...baseData, ...extra, dedupeKey: dKey },
      });
    };

    const approvalNeededKey = (stepOrder: number, approverId: string, round: number) =>
      `approval-needed:${booking.id}:r${round}:s${stepOrder}:${approverId}`;

    switch (eventType) {
      case 'booking.submitted': {
        await sendDual(booking.requester_id, 'booking.submitted');
        const current = await this.getCurrentPendingStep(booking.id);
        if (current?.approver_id) {
          const round = await this.getSubmissionRound(booking.id);
          const dKey = approvalNeededKey(current.step_order, current.approver_id, round);
          for (const ch of ['IN_APP', 'EMAIL'] as const) {
            await this.notifications.send({
              userId: current.approver_id,
              channel: ch,
              template: 'booking.approval_needed',
              payload: {
                ...baseData,
                stepOrder: current.step_order,
                totalSteps: current.total_steps,
                dedupeKey: dKey,
              },
            });
          }
        }
        break;
      }
      case 'booking.approval_needed': {
        const current = await this.getCurrentPendingStep(booking.id);
        if (current?.approver_id) {
          const round = await this.getSubmissionRound(booking.id);
          const dKey = approvalNeededKey(current.step_order, current.approver_id, round);
          for (const ch of ['IN_APP', 'EMAIL'] as const) {
            await this.notifications.send({
              userId: current.approver_id,
              channel: ch,
              template: 'booking.approval_needed',
              payload: {
                ...baseData,
                stepOrder: current.step_order,
                totalSteps: current.total_steps,
                dedupeKey: dKey,
              },
            });
          }
        }
        break;
      }
      case 'booking.approved':
      case 'booking.rejected':
      case 'booking.changes_requested': {
        const lastComment = await this.getLatestDecisionComment(booking.id);
        await sendDual(booking.requester_id, eventType, lastComment ? { comment: lastComment } : {});
        break;
      }
      case 'payment.captured':
      case 'payment.failed':
      case 'refund.processed': {
        const dKey = `${dedupeBase}:${booking.requester_id}`;
        await this.notifications.send({
          userId: booking.requester_id,
          channel: 'EMAIL',
          template: eventType,
          payload: { ...baseData, dedupeKey: dKey },
        });
        await this.notifications.send({
          userId: booking.requester_id,
          channel: 'SMS',
          template: eventType,
          payload: { ...baseData, dedupeKey: dKey },
        });
        break;
      }
      case 'booking.confirmed': {
        const recipients = new Set<string>([booking.requester_id]);
        if (booking.sponsor_id) recipients.add(booking.sponsor_id);
        const mgrs = await this.getVenueManagers(booking.venue_id);
        for (const mgrId of mgrs) recipients.add(mgrId);

        for (const userId of recipients) {
          const dKey = `${dedupeBase}:${userId}`;
          await this.notifications.send({
            userId,
            channel: 'EMAIL',
            template: 'booking.confirmed',
            payload: { ...baseData, dedupeKey: dKey },
          });
        }
        break;
      }
      case 'booking.cancelled':
      case 'booking.expired': {
        await sendDual(booking.requester_id, eventType);
        break;
      }
      default:
        break;
    }
  }

  private async getCurrentPendingStep(bookingId: string): Promise<{
    approver_id: string | null;
    step_order: number;
    total_steps: number;
  } | null> {
    const { rows } = await this.db.query<{
      approver_id: string | null;
      step_order: number;
      total_steps: number;
    }>(
      `SELECT approver_id, step_order,
              (SELECT count(*)::int FROM approvals WHERE booking_id = $1) AS total_steps
         FROM approvals
        WHERE booking_id = $1 AND decision = 'PENDING'
        ORDER BY step_order ASC
        LIMIT 1`,
      [bookingId],
    );
    return rows[0] ?? null;
  }

  private async getLatestDecisionComment(bookingId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ comment: string | null }>(
      `SELECT comment FROM approvals
        WHERE booking_id = $1 AND decision != 'PENDING' AND comment IS NOT NULL
        ORDER BY decided_at DESC NULLS LAST, step_order DESC
        LIMIT 1`,
      [bookingId],
    );
    return rows[0]?.comment ?? null;
  }

  private async getSubmissionRound(bookingId: string): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE entity_type = 'booking' AND entity_id = $1 AND action = 'booking.submitted'`,
      [bookingId],
    );
    return Math.max(1, rows[0]?.n ?? 1);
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
