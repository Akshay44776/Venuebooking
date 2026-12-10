/** Rate limiting and CSRF protection. */
import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_HEADER, REFRESH_COOKIE } from '@sjbit/shared';
import { timingSafeEqual } from 'node:crypto';
import { endpointOf } from './endpoint';
import { ENV, type Env } from './env';
import { ApiException } from './errors';
import { RedisService } from './infra.module';
import type { AppRequest } from './request';

const WINDOW_SECONDS = 60;
export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Fixed window per client IP and endpoint. Sign-in endpoints fail closed if Redis is down. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly redis: RedisService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const endpoint = endpointOf(this.reflector, ctx);
    if (!endpoint || endpoint.key === 'webhooks.razorpay') return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const isAuth = endpoint.key.startsWith('auth.');
    const max = isAuth ? 10 : SAFE_METHODS.has(req.method) ? 120 : 30;
    const bucket = `rl:${endpoint.key}:${req.ip}`;
    let count: number;
    try {
      const res = await this.redis.client.multi().incr(bucket).expire(bucket, WINDOW_SECONDS, 'NX').exec();
      count = Number(res?.[0]?.[1] ?? 0);
    } catch (err) {
      if (isAuth) throw err;
      return true;
    }
    if (count > max) throw new ApiException('RATE_LIMITED', 'Too many requests. Try again shortly.');
    return true;
  }
}

const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Writes must come from our own web origin, and requests that carry a session cookie must also
 * echo the CSRF cookie in the x-csrf-token header. The webhook is authenticated by signature.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly origin: string;
  constructor(private readonly reflector: Reflector, @Inject(ENV) env: Env) {
    this.origin = new URL(env.APP_URL).origin;
  }

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (SAFE_METHODS.has(req.method) || endpointOf(this.reflector, ctx)?.key === 'webhooks.razorpay') return true;
    const fail = () => {
      throw new ApiException('CSRF_FAILED', 'Request could not be verified');
    };
    const origin = req.header('origin');
    if (origin && origin !== this.origin) fail();
    const cookies = (req.cookies ?? {}) as Record<string, string>;
    if (cookies[ACCESS_COOKIE] || cookies[REFRESH_COOKIE]) {
      const cookie = cookies[CSRF_COOKIE];
      const header = req.header(CSRF_HEADER);
      if (!cookie || !header || !equal(cookie, header)) fail();
    }
    return true;
  }
}
