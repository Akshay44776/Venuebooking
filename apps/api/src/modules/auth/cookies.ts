import { ACCESS_COOKIE, API_PREFIX, CSRF_COOKIE, REFRESH_COOKIE } from '@sjbit/shared';
import type { CookieOptions, Response } from 'express';
import type { AuthConfig } from './auth.config';

export const OAUTH_COOKIE = 'sjbit_oauth';
export const OAUTH_COOKIE_PATH = `${API_PREFIX}/auth/google`;
const REFRESH_COOKIE_PATH = `${API_PREFIX}/auth`;

const base = (cfg: AuthConfig, path: string, maxAgeSeconds: number): CookieOptions => ({
  httpOnly: true,
  secure: cfg.secureCookies,
  sameSite: 'lax',
  path,
  maxAge: maxAgeSeconds * 1000,
  ...(cfg.cookieDomain ? { domain: cfg.cookieDomain } : {}),
});

/** Tokens live only in HttpOnly cookies. The CSRF cookie is readable by the web app on purpose (double submit). */
export const setSessionCookies = (res: Response, cfg: AuthConfig, tokens: { access: string; refresh: string; csrf: string }): void => {
  res.cookie(ACCESS_COOKIE, tokens.access, { ...base(cfg, '/', cfg.accessTtlSeconds), httpOnly: true });
  res.cookie(REFRESH_COOKIE, tokens.refresh, { ...base(cfg, REFRESH_COOKIE_PATH, cfg.refreshTtlSeconds), httpOnly: true });
  res.cookie(CSRF_COOKIE, tokens.csrf, { ...base(cfg, '/', cfg.refreshTtlSeconds), httpOnly: false });
};

export const setAccessCookie = (res: Response, cfg: AuthConfig, access: string): void => {
  res.cookie(ACCESS_COOKIE, access, { ...base(cfg, '/', cfg.accessTtlSeconds), httpOnly: true });
};

export const clearSessionCookies = (res: Response, cfg: AuthConfig): void => {
  const clear = (name: string, path: string, httpOnly = true) => {
    const { maxAge: _maxAge, ...opts } = base(cfg, path, 0);
    res.clearCookie(name, { ...opts, httpOnly });
  };
  clear(ACCESS_COOKIE, '/');
  clear(REFRESH_COOKIE, REFRESH_COOKIE_PATH);
  clear(CSRF_COOKIE, '/', false);
};

export const setOAuthCookie = (res: Response, cfg: AuthConfig, state: string): void => {
  res.cookie(OAUTH_COOKIE, state, { ...base(cfg, OAUTH_COOKIE_PATH, 600), httpOnly: true });
};

export const clearOAuthCookie = (res: Response, cfg: AuthConfig): void => {
  const { maxAge: _maxAge, ...opts } = base(cfg, OAUTH_COOKIE_PATH, 0);
  res.clearCookie(OAUTH_COOKIE, opts);
};
