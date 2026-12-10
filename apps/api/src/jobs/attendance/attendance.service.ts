import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { BookingStateMachine } from '../../modules/booking-state/booking-state-machine';

@Injectable()
export class AttendanceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Attendance');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly stateMachine: BookingStateMachine,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runAttendanceSweep().catch((e) => this.log.error(String(e))), 300_000);
    this.timer.unref?.();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  /** Marks ended CONFIRMED bookings that had at least one check-in as COMPLETED. */
  async runAttendanceSweep(nowMs = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const nowIso = new Date(nowMs).toISOString();
      const completed = await this.db.tx(async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `SELECT b.id
             FROM bookings b
            WHERE b.status = 'CONFIRMED'
              AND upper(b.time_range) <= $1::timestamptz
              AND EXISTS (SELECT 1 FROM checkins c WHERE c.booking_id = b.id)
            ORDER BY upper(b.time_range) ASC
            LIMIT 100
            FOR UPDATE OF b SKIP LOCKED`,
          [nowIso],
        );

        for (const r of rows) {
          await this.stateMachine.transition(tx, {
            bookingId: r.id,
            to: 'COMPLETED',
            actorId: null,
            reason: 'Event concluded after checked-in admission',
          });
        }
        return rows.length;
      });
      return completed;
    } finally {
      this.running = false;
    }
  }
}
