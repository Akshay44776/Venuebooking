import { Controller, Inject, Req, Res } from '@nestjs/common';
import { CSRF_COOKIE, REFRESH_COOKIE, ACCESS_COOKIE } from '@sjbit/shared';
import type { Response } from 'express';
import { AuditService } from '../../common/audit.service';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { AppRequest, Principal } from '../../common/request';
import { AUTH_CONFIG, type AuthConfig, requiresTwoFactor } from './auth.config';
import { AuthService } from './auth.service';
import { clearOAuthCookie, clearSessionCookies, OAUTH_COOKIE, setAccessCookie, setOAuthCookie, setSessionCookies } from './cookies';
import { randomToken } from './crypto';
import { IdentityRejected, LOGIN_ERROR_FOR } from './identity-policy';
import { OidcError, type OidcFailure, OidcService } from './oidc.service';
import { safeReturnTo } from './return-to';
import { SessionsService } from './sessions.service';
import { readAccessClaims, signSessionAccessToken } from './tokens';
import { TwoFactorService } from './twofactor.service';

/** Codes the sign-in page understands. They never carry an email address or Google's own error text. */
const OIDC_LOGIN_ERROR: Record<OidcFailure, string> = {
  STATE_MISMATCH: 'state_invalid',
  STATE_EXPIRED: 'state_invalid',
  DISCOVERY_FAILED: 'provider_unavailable',
  TOKEN_EXCHANGE_FAILED: 'sign_in_failed',
  ID_TOKEN_INVALID: 'sign_in_failed',
  NONCE_MISMATCH: 'sign_in_failed',
  CLAIMS_INVALID: 'sign_in_failed',
};

const ctxOf = (req: AppRequest) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class AuthController {
  constructor(
    private readonly oidc: OidcService,
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly twoFactor: TwoFactorService,
    private readonly audit: AuditService,
    private readonly db: Db,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  /** Redirects are always built from APP_URL + a checked path, never from a user-supplied URL. */
  private appRedirect(path: string, params?: Record<string, string>): string {
    const url = new URL(path, this.cfg.appUrl);
    for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v);
    return url.toString();
  }

  private loginError(code: string): string {
    return this.appRedirect('/login', { error: code });
  }

  @Endpoint('auth.googleStart')
  async googleStart(@Input() input: { query: { returnTo?: string } }, @Req() req: AppRequest, @Res() res: Response): Promise<void> {
    if (!this.oidc.isConfigured()) {
      res.redirect(302, this.loginError('not_configured'));
      return;
    }
    try {
      await this.auth.assertClientNotLocked(req.ip);
      const { url, state } = await this.oidc.begin(input.query.returnTo);
      setOAuthCookie(res, this.cfg, state);
      res.redirect(302, url);
    } catch (err) {
      if (err instanceof OidcError) res.redirect(302, this.loginError(OIDC_LOGIN_ERROR[err.code]));
      else if (err instanceof ApiException && err.code === 'RATE_LIMITED') res.redirect(302, this.loginError('rate_limited'));
      else throw err;
    }
  }

  @Endpoint('auth.googleCallback')
  async googleCallback(@Input() input: { query: { code: string; state: string } }, @Req() req: AppRequest, @Res() res: Response): Promise<void> {
    const cookieState: unknown = req.cookies?.[OAUTH_COOKIE];
    clearOAuthCookie(res, this.cfg);
    try {
      await this.auth.assertClientNotLocked(req.ip);
      const { identity, returnTo } = await this.oidc.complete({
        code: input.query.code,
        state: input.query.state,
        cookieState: typeof cookieState === 'string' ? cookieState : undefined,
      });
      const result = await this.auth.signIn(identity, ctxOf(req));
      setSessionCookies(res, this.cfg, { access: result.access, refresh: result.refresh, csrf: result.csrf });
      const target = safeReturnTo(returnTo);
      res.redirect(302, result.mfaRequired ? this.appRedirect('/login/two-factor', { returnTo: target }) : this.appRedirect(target));
    } catch (err) {
      if (err instanceof OidcError) {
        await this.auth.recordClientFailure(req.ip).catch(() => undefined);
        res.redirect(302, this.loginError(OIDC_LOGIN_ERROR[err.code]));
      } else if (err instanceof IdentityRejected) {
        res.redirect(302, this.loginError(LOGIN_ERROR_FOR[err.reason]));
      } else if (err instanceof ApiException && err.code === 'RATE_LIMITED') {
        res.redirect(302, this.loginError('rate_limited'));
      } else {
        throw err;
      }
    }
  }

  @Endpoint('auth.refresh')
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string' || token.length === 0 || token.length > 200) {
      throw new ApiException('UNAUTHENTICATED', 'Sign in required');
    }
    let rotated: { userId: string; family: string; refreshToken: string };
    try {
      rotated = await this.sessions.rotate(token, ctxOf(req));
    } catch (err) {
      clearSessionCookies(res, this.cfg);
      throw err;
    }
    const access = await this.auth.accessTokenFor(rotated.userId, rotated.family);
    const existingCsrf: unknown = req.cookies?.[CSRF_COOKIE];
    setSessionCookies(res, this.cfg, {
      access,
      refresh: rotated.refreshToken,
      csrf: typeof existingCsrf === 'string' && existingCsrf.length > 0 ? existingCsrf : randomToken(24),
    });
    return { ok: true as const };
  }

  @Endpoint('auth.logout')
  async logout(@CurrentUser() user: Principal, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const refresh: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof refresh === 'string' && refresh.length > 0) await this.sessions.revokeByRefreshToken(refresh);
    const claims = await readAccessClaims(req.cookies?.[ACCESS_COOKIE], this.cfg.jwtAccessSecret);
    if (claims?.fam) await this.sessions.revokeFamily(claims.fam);
    clearSessionCookies(res, this.cfg);
    await this.audit.record({ actorId: user.id, action: 'auth.logout', entityType: 'user', entityId: user.id, ...ctxOf(req) });
    return { ok: true as const };
  }

  @Endpoint('auth.twoFactorSetup')
  async twoFactorSetup(@CurrentUser() user: Principal) {
    if (!requiresTwoFactor(user.role)) {
      throw new ApiException('FORBIDDEN', 'Two-factor authentication is not used for your role.', { reason: 'TWO_FACTOR_NOT_REQUIRED' });
    }
    const { rows } = await this.db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [user.id]);
    const email = rows[0]?.email;
    if (!email) throw new ApiException('UNAUTHENTICATED', 'Sign in required');
    // recoveryCodes are shown exactly once (only keyed hashes are stored). The frozen response
    // schema lists only otpauthUrl; docs/contract-requests/phase-1.md asks for the extra field.
    const { otpauthUrl, recoveryCodes } = await this.twoFactor.beginEnrollment(user.id, email);
    return { otpauthUrl, recoveryCodes };
  }

  @Endpoint('auth.twoFactorVerify')
  async twoFactorVerify(@Input() input: { body: { code: string } }, @CurrentUser() user: Principal, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const outcome = await this.twoFactor.verify(user.id, input.body.code);
    const claims = await readAccessClaims(req.cookies?.[ACCESS_COOKIE], this.cfg.jwtAccessSecret);
    if (claims?.fam && claims.sub === user.id) {
      await this.sessions.markMfaVerified(claims.fam);
      const access = await signSessionAccessToken({ userId: user.id, family: claims.fam, mfa: true }, this.cfg.jwtAccessSecret, this.cfg.accessTtlSeconds);
      setAccessCookie(res, this.cfg, access);
    }
    return { ok: true as const, method: outcome.method, recoveryRemaining: outcome.recoveryRemaining };
  }
}
