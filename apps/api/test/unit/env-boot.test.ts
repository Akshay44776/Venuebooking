import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/common/env';

const VALID_ENV: Record<string, string> = {
  NODE_ENV: 'development',
  PORT: '4000',
  APP_URL: 'http://localhost:3000',
  API_URL: 'http://localhost:4000',
  DATABASE_URL: 'postgres://venue_app:app_pw@localhost:5432/venue',
  REDIS_URL: 'redis://localhost:6379',
  ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  QR_SIGNING_SECRET: 'c'.repeat(32),
  DATA_ENCRYPTION_KEY: 'd'.repeat(32),
  AUTH_DEV_STUB: 'false',
};

describe('loadEnv boot guard', () => {
  it('refuses to boot when AUTH_DEV_STUB=true and NODE_ENV=production', () => {
    expect(() =>
      loadEnv({
        ...VALID_ENV,
        NODE_ENV: 'production',
        AUTH_DEV_STUB: 'true',
      }),
    ).toThrow(/AUTH_DEV_STUB=true is not allowed when NODE_ENV=production/);
  });

  it('refuses to boot when required secrets are missing or too short', () => {
    expect(() =>
      loadEnv({
        ...VALID_ENV,
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/Invalid environment: JWT_ACCESS_SECRET/);
  });

  it('boots cleanly in development with AUTH_DEV_STUB=true', () => {
    const env = loadEnv({
      ...VALID_ENV,
      NODE_ENV: 'development',
      AUTH_DEV_STUB: 'true',
    });
    expect(env.AUTH_DEV_STUB).toBe(true);
    expect(env.NODE_ENV).toBe('development');
  });

  it('boots cleanly in production with AUTH_DEV_STUB=false', () => {
    const env = loadEnv({
      ...VALID_ENV,
      NODE_ENV: 'production',
      AUTH_DEV_STUB: 'false',
    });
    expect(env.AUTH_DEV_STUB).toBe(false);
    expect(env.NODE_ENV).toBe('production');
  });
});
