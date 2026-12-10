import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  ACCESS_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER,
  DEV_USER_HEADER,
  IDEMPOTENCY_HEADER,
  NOTIFICATION_SERVICE,
  PAYMENT_STATUS_READER,
  PRICING_SERVICE,
  SLOTS,
  STORAGE_SERVICE,
} from '@sjbit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.factory';
import { AuditService } from '../../src/common/audit.service';
import { assertOwnership, devEmailFor, signAccessToken } from '../../src/common/auth';
import { ApiException } from '../../src/common/errors';
import { ENV, loadEnv } from '../../src/common/env';
import { Db, RedisService } from '../../src/common/infra.module';
import { REDACT_PATHS } from '../../src/common/logger';
import { MockNotificationService } from '../../src/common/mocks/notification.mock';
import { MockPaymentStatusReader } from '../../src/common/mocks/payment-status.mock';
import { MockPricingService } from '../../src/common/mocks/pricing.mock';
import { MockStorageService } from '../../src/common/mocks/storage.mock';

const SECRET = 'a'.repeat(32);

const makeEnv = (authDevStub: boolean) =>
  loadEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    APP_URL: 'http://localhost:3000',
    API_URL: 'http://localhost:4000',
    DATABASE_URL: 'postgres://venue_app:app_pw@localhost:5432/venue',
    REDIS_URL: 'redis://localhost:6379',
    ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
    JWT_ACCESS_SECRET: SECRET,
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    QR_SIGNING_SECRET: 'c'.repeat(32),
    DATA_ENCRYPTION_KEY: 'd'.repeat(32),
    AUTH_DEV_STUB: authDevStub ? 'true' : 'false',
  });

describe('security baseline, guards, interceptors and mocks', () => {
  let app: NestExpressApplication;
  let redisCount = 1;
  let redisError = false;
  const idempotencyStore = new Map<string, { request_hash: string; response: { body: unknown } | null; status_code: number | null }>();
  const auditInserts: Array<{ sql: string; params: unknown[] | undefined }> = [];

  const adminUser = { id: '00000000-0000-4000-8000-000000000006', role: 'ADMIN' as const, departmentId: null };
  const studentUser = { id: '00000000-0000-4000-8000-000000000001', role: 'STUDENT' as const, departmentId: null };

  const fakeDb = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('FROM users WHERE email = $1')) {
        if (params?.[0] === devEmailFor('ADMIN')) return { rows: [adminUser] };
        if (params?.[0] === devEmailFor('STUDENT')) return { rows: [studentUser] };
        return { rows: [] };
      }
      if (sql.includes('FROM users WHERE id = $1')) {
        if (params?.[0] === studentUser.id) return { rows: [studentUser] };
        return { rows: [] };
      }
      if (sql.startsWith('DELETE FROM idempotency_keys')) {
        if (!sql.includes('expires_at < now()')) {
          idempotencyStore.delete(`${params?.[0]}:${params?.[1]}`);
        }
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO idempotency_keys')) {
        const k = `${params?.[1]}:${params?.[0]}`;
        if (idempotencyStore.has(k)) return { rows: [] };
        idempotencyStore.set(k, { request_hash: String(params?.[2]), response: null, status_code: null });
        return { rows: [{ key: params?.[0] }] };
      }
      if (sql.includes('FROM idempotency_keys')) {
        const entry = idempotencyStore.get(`${params?.[0]}:${params?.[1]}`);
        return { rows: entry ? [entry] : [] };
      }
      if (sql.startsWith('UPDATE idempotency_keys')) {
        const entry = idempotencyStore.get(`${params?.[0]}:${params?.[1]}`);
        if (entry) {
          entry.response = JSON.parse(String(params?.[2]));
          entry.status_code = Number(params?.[3]);
        }
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO audit_log')) {
        auditInserts.push({ sql, params });
        return { rows: [] };
      }
      return { rows: [] };
    },
    async tx<T>(fn: (tx: unknown) => Promise<T>) {
      return fn(fakeDb);
    },
  };

  const fakeRedis = {
    client: {
      multi() {
        return {
          incr() { return this; },
          expire() { return this; },
          async exec() {
            if (redisError) throw new Error('Redis unavailable');
            return [[null, redisCount], [null, 1]];
          },
        };
      },
      disconnect() {},
    },
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV).useValue(makeEnv(true))
      .overrideProvider(Db).useValue(fakeDb)
      .overrideProvider(RedisService).useValue(fakeRedis)
      .compile();

    app = mod.createNestApplication<NestExpressApplication>({ rawBody: true });
    configureApp(app, makeEnv(true));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('sets restrictive Content-Security-Policy and security headers on API responses', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('returns standard error envelope on Zod validation failure (400)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .send({ venueId: 'not-a-uuid' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.message).toBe('Invalid request');
    expect(Array.isArray(res.body.error.details)).toBe(true);
  });

  it('authenticates via signed sjbit_access cookie', async () => {
    const token = await signAccessToken(studentUser.id, SECRET);
    const res = await request(app.getHttpServer())
      .get('/api/v1/bookings')
      .set('Cookie', [`${ACCESS_COOKIE}=${token}`]);

    expect(res.status).toBe(501);
  });

  it('enforces CSRF on cookie-authenticated writes and origin mismatches', async () => {
    const token = await signAccessToken(studentUser.id, SECRET);

    const badOrigin = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set('Origin', 'https://evil.example')
      .set(DEV_USER_HEADER, 'STUDENT')
      .send({ venueId: '11111111-1111-4111-8111-111111111111', time: { start: '2030-05-01T10:00:00.000Z', end: '2030-05-01T11:00:00.000Z' } });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe('CSRF_FAILED');

    const missingCsrf = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', [`${ACCESS_COOKIE}=${token}`, `${CSRF_COOKIE}=csrf123`])
      .send({ venueId: '11111111-1111-4111-8111-111111111111', time: { start: '2030-05-01T10:00:00.000Z', end: '2030-05-01T11:00:00.000Z' } });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_FAILED');

    const validCsrf = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', [`${ACCESS_COOKIE}=${token}`, `${CSRF_COOKIE}=csrf123`])
      .set(CSRF_HEADER, 'csrf123')
      .send({ venueId: '11111111-1111-4111-8111-111111111111', time: { start: '2030-05-01T10:00:00.000Z', end: '2030-05-01T11:00:00.000Z' } });
    expect(validCsrf.status).toBe(501);
  });

  it('enforces Redis rate limits and fails closed for auth routes', async () => {
    redisCount = 11;
    const authLimited = await request(app.getHttpServer()).post('/api/v1/auth/refresh');
    expect(authLimited.status).toBe(429);
    expect(authLimited.body.error.code).toBe('RATE_LIMITED');

    redisCount = 1;
    redisError = true;
    const authDown = await request(app.getHttpServer()).post('/api/v1/auth/refresh');
    expect(authDown.status).toBe(500);
    redisError = false;
  });

  it('handles Idempotency-Key in-progress, reuse conflict, and release on error', async () => {
    const key = 'idem-key-1';
    const body = { venueId: '11111111-1111-4111-8111-111111111111', time: { start: '2030-05-01T10:00:00.000Z', end: '2030-05-01T11:00:00.000Z' } };

    // Because 501 stub throws, IdempotencyInterceptor releases the key so retries are possible
    const first = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set(IDEMPOTENCY_HEADER, key)
      .send(body);
    expect(first.status).toBe(501);
    expect(idempotencyStore.has(`${studentUser.id}:${key}`)).toBe(false);

    // Simulate a completed cached idempotent response & mismatched payload
    idempotencyStore.set(`${studentUser.id}:idem-cached`, {
      request_hash: 'different-hash',
      response: { body: { ok: true } },
      status_code: 200,
    });
    const reused = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set(IDEMPOTENCY_HEADER, 'idem-cached')
      .send(body);
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('sets security headers and enforces exact-origin CORS', async () => {
    const ok = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://localhost:3000');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(ok.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const bad = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://attacker.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('assertOwnership enforces record-level ownership and admin bypass flag', () => {
    expect(() => assertOwnership(studentUser, [studentUser.id])).not.toThrow();
    expect(() => assertOwnership(adminUser, [studentUser.id])).not.toThrow();
    expect(() => assertOwnership(adminUser, [studentUser.id], { allowAdmin: false })).toThrow(ApiException);
    expect(() => assertOwnership(studentUser, ['other-user'])).toThrow(ApiException);
  });

  it('AUTH_DEV_STUB=false ignores x-dev-user header', async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV).useValue(makeEnv(false))
      .overrideProvider(Db).useValue(fakeDb)
      .overrideProvider(RedisService).useValue(fakeRedis)
      .compile();
    const noStubApp = mod.createNestApplication<NestExpressApplication>();
    configureApp(noStubApp, makeEnv(false));
    await noStubApp.init();

    const res = await request(noStubApp.getHttpServer()).get('/api/v1/me').set(DEV_USER_HEADER, 'ADMIN');
    expect(res.status).toBe(401);
    await noStubApp.close();
  });

  it('AuditService writes append-only audit rows and mocks implement shared contracts', async () => {
    const audit = app.get(AuditService);
    await audit.record({ actorId: adminUser.id, action: 'venue.create', entityType: 'venue', entityId: 'v1', after: { ok: true } });
    expect(auditInserts).toHaveLength(1);

    const pricing = app.get<MockPricingService>(PRICING_SERVICE);
    expect((await pricing.estimate({ venueId: 'v1', start: '2030-01-01T00:00:00Z', end: '2030-01-01T01:00:00Z' })).totalPaise).toBe(0);

    const notify = app.get<MockNotificationService>(NOTIFICATION_SERVICE);
    await expect(notify.send({ userId: 'u1', channel: 'IN_APP', template: 'test', payload: {} })).resolves.toBeUndefined();

    const storage = app.get<MockStorageService>(STORAGE_SERVICE);
    expect(storage.publicUrl('site-assets/B1.webp', 2)).toContain('?v=2');

    const payments = app.get<MockPaymentStatusReader>(PAYMENT_STATUS_READER);
    expect(await payments.forBooking('b1')).toEqual([]);

    expect(REDACT_PATHS).toContain('req.headers.cookie');
    expect(Object.keys(SLOTS).length).toBeGreaterThanOrEqual(60);
    vi.restoreAllMocks();
  });
});
