import { EventEmitter } from 'node:events';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../../common/env';
import { RedisService } from '../../common/infra.module';

export interface SlotStreamPayload {
  type: 'slot.held' | 'slot.booked' | 'slot.released';
  venueId: string;
  start: string;
  end: string;
}

const CHANNEL = 'sjbit:slot-events';

@Injectable()
export class SlotEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('SlotEvents');
  private readonly emitter = new EventEmitter();
  private subscriber?: Redis;

  constructor(
    private readonly redis: RedisService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.emitter.setMaxListeners(500);
  }

  onModuleInit() {
    if (this.env.NODE_ENV === 'test') return;
    try {
      const sub = this.redis.client.duplicate({ lazyConnect: true });
      sub.on('error', (err: Error) => this.log.debug(`Redis sub warning: ${err.message}`));
      sub.on('message', (_chan: string, message: string) => {
        try {
          const parsed = JSON.parse(message) as SlotStreamPayload;
          this.emitter.emit('slot', parsed);
        } catch {
          // Ignore malformed pubsub payload.
        }
      });
      void sub.connect().then(() => sub.subscribe(CHANNEL)).catch(() => undefined);
      this.subscriber = sub;
    } catch {
      // Fall back to local EventEmitter cleanly in environments without Redis duplicate().
    }
  }

  onModuleDestroy() {
    this.subscriber?.disconnect();
    this.emitter.removeAllListeners('slot');
  }

  async publish(event: SlotStreamPayload): Promise<void> {
    this.emitter.emit('slot', event);
    try {
      if (typeof (this.redis.client as { publish?: unknown }).publish === 'function') {
        await this.redis.client.publish(CHANNEL, JSON.stringify(event));
      }
    } catch {
      // Best-effort real-time broadcast; Postgres truth + query fallback remains intact.
    }
  }

  subscribe(listener: (event: SlotStreamPayload) => void): () => void {
    this.emitter.on('slot', listener);
    return () => {
      this.emitter.off('slot', listener);
    };
  }
}
