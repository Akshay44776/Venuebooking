import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { type DomainEventType, EVENT_ROUTES, type QueueName, QUEUES } from '@sjbit/shared';
import { Queue } from 'bullmq';
import { ENV, type Env } from './env';
import { Db } from './infra.module';

export const redisConnection = (url: string) => {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    ...(u.protocol === 'rediss:' ? { tls: {} } : {}),
  };
};

/** Publishes committed outbox rows to BullMQ. Safe to run in several instances. */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Outbox');
  private readonly queues = new Map<QueueName, Queue>();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly db: Db, @Inject(ENV) private readonly env: Env) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.drain().catch((e) => this.log.error(String(e))), 1000);
  }

  private queue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: redisConnection(this.env.REDIS_URL) });
      q.on('error', (e) => this.log.warn(e.message));
      this.queues.set(name, q);
    }
    return q;
  }

  /** Returns the number of events published. */
  async drain(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.db.tx(async (tx) => {
        const { rows } = await tx.query<{ id: string; type: DomainEventType; payload: unknown }>(
          `SELECT id, type, payload FROM outbox_events WHERE published_at IS NULL
           ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED`,
        );
        for (const row of rows) {
          for (const name of EVENT_ROUTES[row.type] ?? []) {
            // jobId makes a re-publish after a crash a no-op.
            await this.queue(QUEUES[name as keyof typeof QUEUES] ?? name).add(row.type, row.payload, {
              jobId: row.id, attempts: 5, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000, removeOnFail: false,
            });
          }
          await tx.query('UPDATE outbox_events SET published_at = now(), attempts = attempts + 1 WHERE id = $1', [row.id]);
        }
        return rows.length;
      });
    } finally {
      this.running = false;
    }
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
