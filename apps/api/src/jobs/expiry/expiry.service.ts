import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QUEUES, type BookingEventPayload } from '@sjbit/shared';
import { Worker } from 'bullmq';
import { ENV, type Env } from '../../common/env';
import { Db, RedisService } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import { SlotEventsService } from '../../modules/availability/slot-events.service';
import { BookingStateMachine } from '../../modules/booking-state/booking-state-machine';
import { WaitlistService } from '../../modules/waitlist/waitlist.service';

interface ExpiredCandidate {
  id: string;
  venue_id: string;
  start_iso: string;
  end_iso: string;
  reason: string;
}

@Injectable()
export class ExpiryService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('ExpiryJob');
  private timer?: NodeJS.Timeout;
  private waitlistWorker?: Worker<BookingEventPayload>;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly redis: RedisService,
    private readonly stateMachine: BookingStateMachine,
    private readonly events: SlotEventsService,
    private readonly waitlist: WaitlistService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runExpirySweep().catch((e) => this.log.error(String(e))), 30_000);
    this.timer.unref?.();

    try {
      this.waitlistWorker = new Worker<BookingEventPayload>(
        QUEUES.waitlist,
        async (job) => {
          if (job.name !== 'slot.released' || !job.data?.bookingId) return;
          const { rows } = await this.db.query<{ venue_id: string; start_iso: string; end_iso: string }>(
            `SELECT venue_id,
                    to_char(lower(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
                    to_char(upper(time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
               FROM bookings WHERE id = $1`,
            [job.data.bookingId],
          );
          const slot = rows[0];
          if (slot) await this.waitlist.notifyForReleasedSlot(slot.venue_id, slot.start_iso, slot.end_iso);
        },
        { connection: redisConnection(this.env.REDIS_URL) },
      );
      this.waitlistWorker.on('error', (err) => this.log.warn(`Waitlist worker error: ${err.message}`));
    } catch (err) {
      this.log.warn(`Waitlist worker startup skipped: ${String(err)}`);
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.waitlistWorker?.close();
  }

  /** Transitions lapsed HELD (10m) and CHANGES_REQUESTED (72h) bookings to EXPIRED and releases slots. */
  async runExpirySweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const expired = await this.db.tx(async (tx) => {
        const { rows } = await tx.query<ExpiredCandidate>(
          `SELECT b.id, b.venue_id,
                  to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
                  to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
                  CASE
                    WHEN b.status = 'HELD' THEN '10 minute hold expired'
                    ELSE 'No requester update within 72 hours'
                  END AS reason
             FROM bookings b
            WHERE (b.status = 'HELD' AND b.hold_expires_at <= now())
               OR (b.status = 'CHANGES_REQUESTED' AND b.updated_at <= now() - interval '72 hours')
               OR (b.status = 'PAYMENT_PENDING' AND b.updated_at <= now() - interval '24 hours')
            ORDER BY b.updated_at ASC
            LIMIT 100
            FOR UPDATE OF b SKIP LOCKED`,
        );

        for (const item of rows) {
          await this.stateMachine.transition(tx, {
            bookingId: item.id,
            to: 'EXPIRED',
            actorId: null,
            reason: item.reason,
            patch: { hold_expires_at: null },
          });
        }
        return rows;
      });

      for (const item of expired) {
        try {
          await this.redis.client.del?.(`hold:${item.id}`);
        } catch {
          // Ignore Redis key cleanup error.
        }
        await this.events.publish({ type: 'slot.released', venueId: item.venue_id, start: item.start_iso, end: item.end_iso });
        await this.waitlist.notifyForReleasedSlot(item.venue_id, item.start_iso, item.end_iso);
      }

      return expired.length;
    } finally {
      this.running = false;
    }
  }
}
