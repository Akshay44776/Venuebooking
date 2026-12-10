import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { RedisService } from '../../common/infra.module';
import { AUTH_CONFIG, type AuthConfig, GOOGLE_ISSUER } from './auth.config';
import { randomToken, safeEqual } from './crypto';
import type { GoogleIdentity } from './identity-policy';
import { safeReturnTo } from './return-to';

export type OidcFailure =
  | 'STATE_MISMATCH'
  | 'STATE_EXPIRED'
  | 'DISCOVERY_FAILED'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'ID_TOKEN_INVALID'
  | 'NONCE_MISMATCH'
  | 'CLAIMS_INVALID';

export class OidcError extends Error {
  constructor(readonly code: OidcFailure) {
    super(code);
    this.name = 'OidcError';
  }
}

interface Provider {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwks: JWTVerifyGetKey;
}

interface Pending {
  nonce: string;
  verifier: string;
  returnTo: string;
}

const PENDING_TTL_SECONDS = 600;
const HTTP_TIMEOUT_MS = 10_000;

/**
 * Authorization-code flow with PKCE, verified on the server. Checks: state (bound to the browser by
 * a cookie AND to a one-time Redis record), ID token signature (provider JWKS), issuer, audience,
 * expiry, nonce, and authorized-party. email_verified, hd and the email domain are checked by
 * identity-policy.ts on the claims this returns.
 */
@Injectable()
export class OidcService {
  private provider?: Promise<Provider>;

  constructor(
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
    private readonly redis: RedisService,
  ) {}

  isConfigured(): boolean {
    return this.cfg.clientId.length > 0;
  }

  async begin(returnTo: unknown): Promise<{ url: string; state: string }> {
    const provider = await this.load();
    const state = randomToken(24);
    const nonce = randomToken(24);
    const verifier = randomToken(48);
    const pending: Pending = { nonce, verifier, returnTo: safeReturnTo(returnTo) };
    await this.redis.client.set(`oauth:${state}`, JSON.stringify(pending), 'EX', PENDING_TTL_SECONDS);

    const url = new URL(provider.authorizationEndpoint);
    // Omit `hd` from the authorize hint so invited external approvers (external_approvers) can
    // select their non-college account; identity-policy.ts enforces `hd` on the verified ID token.
    url.search = new URLSearchParams({
      client_id: this.cfg.clientId,
      redirect_uri: this.cfg.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { url: url.toString(), state };
  }

  async complete(input: { code: string; state: string; cookieState: string | undefined }): Promise<{ identity: GoogleIdentity; returnTo: string }> {
    if (!input.cookieState || !safeEqual(input.cookieState, input.state)) throw new OidcError('STATE_MISMATCH');
    const raw = await this.redis.client.getdel(`oauth:${input.state}`);
    if (!raw) throw new OidcError('STATE_EXPIRED');
    const pending = JSON.parse(raw) as Pending;

    const provider = await this.load();
    const idToken = await this.exchange(provider, input.code, pending.verifier);
    const payload = await this.verifyIdToken(provider, idToken);

    if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, pending.nonce)) throw new OidcError('NONCE_MISMATCH');

    const { sub, email, name, hd } = payload;
    if (typeof sub !== 'string' || typeof email !== 'string' || email.length === 0) throw new OidcError('CLAIMS_INVALID');
    const verified = payload.email_verified === true || payload.email_verified === 'true';
    return {
      identity: {
        sub,
        email: email.trim().toLowerCase(),
        emailVerified: verified,
        hd: typeof hd === 'string' ? hd : undefined,
        name: typeof name === 'string' ? name : undefined,
      },
      returnTo: safeReturnTo(pending.returnTo),
    };
  }

  private async exchange(provider: Provider, code: string, verifier: string): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.cfg.redirectUri,
      client_id: this.cfg.clientId,
      code_verifier: verifier,
    });
    if (this.cfg.clientSecret) body.set('client_secret', this.cfg.clientSecret);
    let res: Response;
    try {
      res = await fetch(provider.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      throw new OidcError('TOKEN_EXCHANGE_FAILED');
    }
    if (!res.ok) throw new OidcError('TOKEN_EXCHANGE_FAILED');
    const json = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
    if (!json || typeof json.id_token !== 'string') throw new OidcError('TOKEN_EXCHANGE_FAILED');
    return json.id_token;
  }

  private async verifyIdToken(provider: Provider, idToken: string) {
    const issuers = this.cfg.issuer === GOOGLE_ISSUER ? [GOOGLE_ISSUER, 'accounts.google.com'] : [provider.issuer];
    try {
      const { payload } = await jwtVerify(idToken, provider.jwks, {
        issuer: issuers,
        audience: this.cfg.clientId,
        algorithms: ['RS256'],
        clockTolerance: 5,
        requiredClaims: ['exp', 'iat', 'sub'],
      });
      if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== this.cfg.clientId) {
        throw new OidcError('ID_TOKEN_INVALID');
      }
      return payload;
    } catch (err) {
      if (err instanceof OidcError) throw err;
      throw new OidcError('ID_TOKEN_INVALID');
    }
  }

  private load(): Promise<Provider> {
    this.provider ??= this.discover().catch((err: unknown) => {
      this.provider = undefined; // let the next request retry instead of caching a failure
      throw err;
    });
    return this.provider;
  }

  private async discover(): Promise<Provider> {
    let doc: Record<string, unknown>;
    try {
      const res = await fetch(`${this.cfg.issuer}/.well-known/openid-configuration`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error('bad status');
      doc = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new OidcError('DISCOVERY_FAILED');
    }
    const str = (k: string) => (typeof doc[k] === 'string' ? (doc[k] as string) : '');
    const issuer = str('issuer').replace(/\/$/, '');
    const endpoints = [str('authorization_endpoint'), str('token_endpoint'), str('jwks_uri')];
    const schemeOk = (u: string) => u.startsWith('https://') || (this.cfg.allowInsecureIssuer && u.startsWith('http://'));
    if (issuer !== this.cfg.issuer || endpoints.some((e) => !e || !schemeOk(e))) throw new OidcError('DISCOVERY_FAILED');
    return {
      issuer,
      authorizationEndpoint: str('authorization_endpoint'),
      tokenEndpoint: str('token_endpoint'),
      jwks: createRemoteJWKSet(new URL(str('jwks_uri')), { timeoutDuration: 5000 }),
    };
  }
}
