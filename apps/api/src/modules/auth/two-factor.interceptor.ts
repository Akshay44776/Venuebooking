import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_COOKIE, DEV_USER_HEADER, type EndpointKey } from '@sjbit/shared';
import { from, mergeMap } from 'rxjs';
import { endpointOf } from '../../common/endpoint';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import type { AppRequest } from '../../common/request';
import { AUTH_CONFIG, type AuthConfig, requiresTwoFactor } from './auth.config';
import { readAccessClaims } from './tokens';

/**
 * Endpoints a signed-in staff member can still reach before finishing 2FA. Everything else answers
 * 403 { reason: 'TWO_FACTOR_REQUIRED' } until the session has completed a TOTP or recovery code.
 */
export const TWO_FACTOR_EXEMPT: ReadonlySet<EndpointKey> = new Set<EndpointKey>([
  'auth.logout',
  'auth.twoFactorSetup',
  'auth.twoFactorVerify',
  'me.get',
]);

/**
 * Interceptors run after every guard, so `req.user` (role loaded from the database by Phase 0's
 * AuthGuard on this very request) is already set. That means a user promoted to ADMIN in the middle
 * of a session is blocked immediately: the `mfa` claim is only ever true after a real code.
 */
@Injectable()
export class TwoFactorInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const endpoint = endpointOf(this.reflector, ctx);
    if (!endpoint || endpoint.def.access === 'public' || TWO_FACTOR_EXEMPT.has(endpoint.key)) return next.handle();

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const user = req.user;
    if (!user || !requiresTwoFactor(user.role)) return next.handle();
    // The dev stub (never allowed in production, see loadEnv) has no real session to verify.
    if (this.env.AUTH_DEV_STUB && this.env.NODE_ENV !== 'production' && req.header(DEV_USER_HEADER)) return next.handle();

    const token: unknown = req.cookies?.[ACCESS_COOKIE];
    return from(readAccessClaims(token, this.cfg.jwtAccessSecret)).pipe(
      mergeMap((claims) => {
        if (!claims || claims.sub !== user.id || !claims.mfa) {
          throw new ApiException('FORBIDDEN', 'Two-factor authentication is required for your role.', { reason: 'TWO_FACTOR_REQUIRED' });
        }
        return next.handle();
      }),
    );
  }
}
