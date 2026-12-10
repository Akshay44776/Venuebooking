import { z } from 'zod';

const bool = z.enum(['true', 'false', '']).default('false').transform((v) => v === 'true');
const opt = z.string().default('');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  APP_URL: z.url(),
  API_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ALLOWED_EMAIL_DOMAIN: z.string().min(3),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  QR_SIGNING_SECRET: z.string().min(32),
  DATA_ENCRYPTION_KEY: z.string().min(32),
  AUTH_DEV_STUB: bool,
  /** Number of reverse proxies in front of the API (0 = none). Needed for correct client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  GOOGLE_CLIENT_ID: opt, GOOGLE_CLIENT_SECRET: opt,
  RAZORPAY_KEY_ID: opt, RAZORPAY_KEY_SECRET: opt, RAZORPAY_WEBHOOK_SECRET: opt,
  S3_ENDPOINT: opt, S3_BUCKET: opt, S3_PUBLIC_BUCKET: opt, S3_ACCESS_KEY: opt, S3_SECRET_KEY: opt, MEDIA_BASE_URL: opt,
  EMAIL_PROVIDER_API_KEY: opt, EMAIL_FROM: opt, SMS_API_KEY: opt, SENTRY_DSN: opt, TURNSTILE_SECRET: opt,
  CLAMAV_HOST: opt, VAPID_PUBLIC_KEY: opt, VAPID_PRIVATE_KEY: opt,
});

export type Env = z.infer<typeof EnvSchema>;

export const loadEnv = (source: Record<string, string | undefined> = process.env): Env => {
  // Checked first, so this is reported even when other settings are wrong too.
  if (source.NODE_ENV === 'production' && source.AUTH_DEV_STUB === 'true') {
    throw new Error('Refusing to start: AUTH_DEV_STUB=true is not allowed when NODE_ENV=production');
  }
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    // Names only: values may be secrets.
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return parsed.data;
};

export const ENV = 'ENV';
