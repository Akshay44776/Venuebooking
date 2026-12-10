import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { IDEMPOTENCY_HEADER } from '@sjbit/shared';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { catchError, from, mergeMap, of, switchMap, throwError } from 'rxjs';
import { ApiException } from './errors';
import { SAFE_METHODS } from './guards';
import { Db } from './infra.module';
import type { AppRequest } from './request';

/**
 * Replays the stored response when a signed-in client retries a write with the same Idempotency-Key.
 * Anonymous writes are skipped (the webhook has its own replay protection in webhook_events).
 * A failed request releases the key so the client may retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly db: Db) {}

  async intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const key = req.header(IDEMPOTENCY_HEADER);
    const userId = req.user?.id;
    if (!key || !userId || SAFE_METHODS.has(req.method)) return next.handle();
    if (key.length > 200) throw new ApiException('VALIDATION_FAILED', 'Idempotency-Key is too long');

    const hash = createHash('sha256').update(JSON.stringify([req.method, req.path, req.body ?? null])).digest('hex');
    await this.db.query('DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2 AND expires_at < now()', [userId, key]);
    const claimed = await this.db.query(
      `INSERT INTO idempotency_keys (key, user_id, request_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '24 hours') ON CONFLICT DO NOTHING RETURNING key`,
      [key, userId, hash],
    );

    const res = ctx.switchToHttp().getResponse<Response>();
    if (!claimed.rows.length) {
      const { rows } = await this.db.query<{ request_hash: string; response: { body: unknown } | null; status_code: number | null }>(
        'SELECT request_hash, response, status_code FROM idempotency_keys WHERE user_id = $1 AND key = $2',
        [userId, key],
      );
      const prior = rows[0];
      if (prior && prior.request_hash !== hash) throw new ApiException('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request');
      if (!prior?.response) throw new ApiException('IDEMPOTENCY_IN_PROGRESS', 'The original request is still running');
      res.status(prior.status_code ?? 200);
      return of(prior.response.body);
    }

    const release = () => this.db.query('DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
    return next.handle().pipe(
      catchError((err) => from(release()).pipe(switchMap(() => throwError(() => err)))),
      mergeMap(async (body) => {
        await this.db.query(
          'UPDATE idempotency_keys SET response = $3::jsonb, status_code = $4 WHERE user_id = $1 AND key = $2',
          [userId, key, JSON.stringify({ body: body ?? null }), res.statusCode],
        );
        return body;
      }),
    );
  }
}
