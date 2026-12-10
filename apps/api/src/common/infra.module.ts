import { Global, Inject, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import pg from 'pg';
import type { SqlExecutor } from '../modules/booking-state/booking-state-machine';
import { ENV, type Env, loadEnv } from './env';

/** Runtime database access as the least-privilege role. */
@Injectable()
export class Db implements SqlExecutor, OnApplicationShutdown {
  readonly pool: pg.Pool;
  constructor(@Inject(ENV) env: Env) {
    this.pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });
  }

  async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
    const res = await this.pool.query(sql, params);
    return { rows: res.rows as T[] };
  }

  async tx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client as unknown as SqlExecutor);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;
  constructor(@Inject(ENV) env: Env) {
    this.client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });
    this.client.on('error', () => {}); // surfaced by the failing command instead
  }
  async onApplicationShutdown() {
    this.client.disconnect();
  }
}

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }, Db, RedisService],
  exports: [ENV, Db, RedisService],
})
export class InfraModule {}
