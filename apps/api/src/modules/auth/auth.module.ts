import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ENV, type Env } from '../../common/env';
import { AUTH_CONFIG, buildAuthConfig } from './auth.config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LockoutService } from './lockout.service';
import { OidcService } from './oidc.service';
import { SessionsService } from './sessions.service';
import { TurnstileService } from './turnstile.service';
import { TwoFactorInterceptor } from './two-factor.interceptor';
import { TwoFactorService } from './twofactor.service';

/**
 * Phase 1 auth. The global AuthGuard from Phase 0 (common/auth.ts) stays the one place that turns
 * the sjbit_access cookie into a user; this module issues those cookies and adds the 2FA rule
 * through an interceptor registered here, so app.module.ts (frozen) is untouched.
 */
@Module({
  controllers: [AuthController],
  providers: [
    { provide: AUTH_CONFIG, inject: [ENV], useFactory: (env: Env) => buildAuthConfig(env) },
    OidcService,
    SessionsService,
    LockoutService,
    TwoFactorService,
    TurnstileService,
    AuthService,
    { provide: APP_INTERCEPTOR, useClass: TwoFactorInterceptor },
  ],
  exports: [AUTH_CONFIG, SessionsService, TwoFactorService, LockoutService, TurnstileService],
})
export class AuthModule {}
