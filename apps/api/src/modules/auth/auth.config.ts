import type { Env } from '../../common/env';

export const AUTH_CONFIG = 'AUTH_CONFIG';
export const GOOGLE_ISSUER = 'https://accounts.google.com';

/** Roles that must complete TOTP before any non-exempt endpoint works. */
export const MFA_ROLES = ['ADMIN', 'SUPER_ADMIN', 'VENUE_MANAGER'] as const;
export const requiresTwoFactor = (role: string): boolean => (MFA_ROLES as readonly string[]).includes(role);

/** Bump when the consent / purpose notice text changes. [CONFIRM legal] */
export const PRIVACY_NOTICE_VERSION = '2026-12-draft';

export interface AuthConfig {
  nodeEnv: Env['NODE_ENV'];
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  appUrl: string;
  apiUrl: string;
  allowedDomain: string;
  cookieDomain: string | undefined;
  secureCookies: boolean;
  allowInsecureIssuer: boolean;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  /** A token family is never allowed to live longer than this, however often it rotates. */
  familyMaxSeconds: number;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  dataEncryptionKey: string;
  turnstileSecret: string;
}

const DAY = 86_400;

/**
 * Settings that the frozen Phase 0 env schema does not know about (OIDC_ISSUER, COOKIE_DOMAIN) are
 * read from process.env here. docs/contract-requests/phase-1.md asks for them to be added to env.ts.
 */
export const buildAuthConfig = (env: Env, extra: Record<string, string | undefined> = process.env): AuthConfig => {
  const issuer = (extra.OIDC_ISSUER || GOOGLE_ISSUER).replace(/\/$/, '');
  const insecure = issuer.startsWith('http://');
  if (insecure && env.NODE_ENV === 'production') throw new Error('OIDC_ISSUER must use https in production');

  const appUrl = new URL(env.APP_URL).origin;
  const apiUrl = new URL(env.API_URL).origin;
  const rawDomain = (extra.COOKIE_DOMAIN ?? '').trim();
  if (rawDomain && !/^\.?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(rawDomain)) throw new Error('COOKIE_DOMAIN is not a valid domain');

  return {
    nodeEnv: env.NODE_ENV,
    issuer,
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: extra.OIDC_REDIRECT_URI || `${apiUrl}/api/v1/auth/google/callback`,
    appUrl,
    apiUrl,
    allowedDomain: env.ALLOWED_EMAIL_DOMAIN.toLowerCase(),
    cookieDomain: rawDomain || undefined,
    secureCookies: env.NODE_ENV === 'production' || appUrl.startsWith('https://'),
    allowInsecureIssuer: insecure,
    accessTtlSeconds: 15 * 60,
    refreshTtlSeconds: 14 * DAY,
    familyMaxSeconds: 30 * DAY,
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    jwtRefreshSecret: env.JWT_REFRESH_SECRET,
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
    turnstileSecret: env.TURNSTILE_SECRET,
  };
};
