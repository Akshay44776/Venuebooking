import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEV_USER_HEADER, ENDPOINTS, type EndpointDef, type EndpointKey, USER_ROLES, type UserRole } from '@sjbit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.factory';
import { devEmailFor } from '../../src/common/auth';
import { ENV, loadEnv } from '../../src/common/env';
import { Db, RedisService } from '../../src/common/infra.module';

const TEST_ENV = loadEnv({
  NODE_ENV: 'test',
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
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'venue-private',
  S3_PUBLIC_BUCKET: 'venue-public',
  S3_ACCESS_KEY: 'minioadmin',
  S3_SECRET_KEY: 'minioadmin',
  AUTH_DEV_STUB: 'true',
});

const UUID = '11111111-1111-4111-8111-111111111111';
const ISO_START = '2030-05-01T10:00:00.000Z';
const ISO_END = '2030-05-01T11:00:00.000Z';

const seededUsers = new Map(
  USER_ROLES.map((role, i) => [
    devEmailFor(role),
    { id: `00000000-0000-4000-8000-00000000000${i + 1}`, role, departmentId: null },
  ]),
);

const fakeDb = {
  async query(sql: string, params?: unknown[]) {
    if (sql.includes('FROM users WHERE email = $1')) {
      const user = seededUsers.get(String(params?.[0] ?? ''));
      return { rows: user ? [user] : [] };
    }
    if (sql.includes('INSERT INTO idempotency_keys')) {
      return { rows: [{ key: params?.[0] }] };
    }
    return { rows: [] };
  },
  async tx<T>(fn: (tx: unknown) => Promise<T>) {
    return fn(fakeDb);
  },
};

const fakeRedis = {
  client: {
    async exists() { return 0; },
    async get() { return null; },
    async getdel() { return null; },
    async set() { return 'OK'; },
    async del() { return 1; },
    multi() {
      const ops: unknown[] = [];
      return {
        incr() { ops.push('incr'); return this; },
        expire() { ops.push('expire'); return this; },
        async exec() { return [[null, 1], [null, 1]]; },
      };
    },
    disconnect() {},
  },
};

const SAMPLE_BODY: Partial<Record<EndpointKey, Record<string, unknown>>> = {
  'media.presign': { purpose: 'venue', fileName: 'stage.webp', mime: 'image/webp', sizeBytes: 1024 },
  'media.finalize': { storageKey: 'venues/stage.webp' },
  'siteAssets.put': { storageKey: 'site-assets/B1.webp' },
  'venueMedia.create': { storageKey: 'venues/1.webp', kind: 'PHOTO', alt: 'Stage view' },
  'venueMedia.update': { mediaId: UUID, alt: 'Updated view' },
  'auth.twoFactorVerify': { code: '123456' },
  'adminVenues.create': {
    slug: 'main-auditorium',
    name: 'Main Auditorium',
    type: 'AUDITORIUM',
    capacity: 500,
    description: null,
    amenities: ['Projector'],
    rules: null,
    floorPlan: null,
    ownerDepartmentId: null,
    owningInstitutions: [],
    basePricePaise: 0,
    depositPaise: 0,
    depositBeforeApproval: false,
    openTime: '08:00',
    closeTime: '20:00',
    bufferMinutes: 15,
    minMinutes: 30,
    maxMinutes: 480,
    advanceDays: 60,
    isActive: true,
  },
  'adminVenues.update': { name: 'Main Auditorium Updated' },
  'adminUsers.update': { role: 'FACULTY' },
  'bookings.hold': { venueId: UUID, time: { start: ISO_START, end: ISO_END } },
  'bookings.create': { holdId: UUID, title: 'Tech Symposium' },
  'bookings.update': { title: 'Updated Tech Symposium' },
  'bookings.reschedule': { time: { start: ISO_START, end: ISO_END }, reason: 'Reschedule' },
  'documents.presign': { fileName: 'approval.pdf', mime: 'application/pdf', sizeBytes: 2048, sha256: 'a'.repeat(64) },
  'waitlist.join': { venueId: UUID, time: { start: ISO_START, end: ISO_END } },
  'approvals.decide': { decision: 'APPROVED' },
  'push.subscribe': { endpoint: 'https://push.example.test/sub/1', keys: { p256dh: 'k1', auth: 'k2' } },
  'bookings.cancel': { reason: 'Event postponed' },
  'bookings.noShow': { note: 'Did not arrive' },
  'payments.order': { bookingId: UUID, kind: 'FEE' },
  'payments.verify': { razorpayOrderId: 'order_123', razorpayPaymentId: 'pay_123', razorpaySignature: 'sig_123' },
  'webhooks.razorpay': { event: 'payment.captured', payload: {} },
  'checkin.scan': { token: 'signed-qr-token-123456' },
  'refunds.create': { paymentId: UUID, amountPaise: 1000, reason: 'Cancelled within window' },
  'externalApprovers.create': { email: 'guest@example.org', venueId: null, expiresAt: ISO_END },
  'externalApprovers.update': { email: 'guest2@example.org' },
  'pricingRules.create': {
    venueId: UUID,
    appliesTo: 'INTERNAL',
    dayType: 'ANY',
    unit: 'HOUR',
    amountPaise: 0,
    addonCode: null,
    validFrom: '2030-01-01',
    validTo: null,
  },
  'pricingRules.update': { amountPaise: 100 },
  'blackouts.create': { venueId: null, startsAt: ISO_START, endsAt: ISO_END, reason: 'Maintenance' },
  'blackouts.update': { reason: 'Updated reason' },
  'settings.create': { key: 'booking.max_hold_minutes', value: 10 },
  'settings.update': { value: 15 },
  'feedback.create': { bookingId: UUID, rating: 5, comment: 'Great hall' },
  'damageReports.create': { bookingId: UUID, description: 'Mic stand damaged', photoKeys: [] },
};

const SAMPLE_QUERY: Partial<Record<EndpointKey, Record<string, string>>> = {
  'venueMedia.delete': { mediaId: UUID },
  'auth.googleCallback': { code: 'abc', state: 'xyz' },
  'availability.get': { from: ISO_START, to: ISO_END },
  'pricing.estimate': { venueId: UUID, start: ISO_START, end: ISO_END },
  'reports.utilisation': { from: '2030-01-01', to: '2030-01-31' },
  'reports.revenue': { from: '2030-01-01', to: '2030-01-31' },
};

const buildUrl = (key: EndpointKey, def: EndpointDef) => {
  let path = `/api/v1${def.path}`;
  path = path.replace(':id', UUID).replace(':slug', 'main-auditorium').replace(':slot', 'B1').replace(':key', 'booking.max_hold_minutes');
  const query = SAMPLE_QUERY[key];
  if (query) {
    path += `?${new URLSearchParams(query).toString()}`;
  }
  return path;
};

describe('API contract coverage & 501 stubs', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV).useValue(TEST_ENV)
      .overrideProvider(Db).useValue(fakeDb)
      .overrideProvider(RedisService).useValue(fakeRedis)
      .compile();

    app = mod.createNestApplication<NestExpressApplication>({ rawBody: true });
    configureApp(app, TEST_ENV);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /health and /openapi.json with every contract operationId', async () => {
    const health = await request(app.getHttpServer()).get('/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true, status: 'up' });

    const doc = await request(app.getHttpServer()).get('/openapi.json');
    expect(doc.status).toBe(200);
    expect(doc.body.openapi).toBe('3.1.0');
    const ops = new Set<string>();
    for (const methods of Object.values(doc.body.paths as Record<string, Record<string, { operationId: string }>>)) {
      for (const op of Object.values(methods)) ops.add(op.operationId);
    }
    expect(ops.size).toBe(Object.keys(ENDPOINTS).length);
    for (const key of Object.keys(ENDPOINTS)) expect(ops.has(key)).toBe(true);
  });

  const entries = Object.entries(ENDPOINTS) as [EndpointKey, EndpointDef][];

  it.each(entries)('endpoint %s enforces auth/RBAC and stub/handler contract', async (key, def) => {
    const server = app.getHttpServer();
    const url = buildUrl(key, def);
    const method = def.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    const body = SAMPLE_BODY[key];
    const isImplemented = def.owner === 1 || def.owner === 2 || def.owner === 3 || def.owner === 4;

    const send = (role?: UserRole) => {
      let req = request(server)[method](url);
      if (role) req = req.set(DEV_USER_HEADER, role);
      if (body) req = req.send(body);
      return req;
    };

    if (def.access === 'public') {
      const res = await send();
      if (isImplemented) {
        expect(res.status).not.toBe(501);
      } else {
        expect(res.status).toBe(501);
        expect(res.body).toMatchObject({ error: { code: 'NOT_IMPLEMENTED' } });
      }
      return;
    }

    // 1. Unauthenticated must fail with 401
    const unauth = await send();
    expect(unauth.status).toBe(401);
    expect(unauth.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    // 2. Disallowed role (if any exists) must fail with 403
    const disallowed = USER_ROLES.find((r) => !def.access.includes(r));
    if (disallowed) {
      const forbidden = await send(disallowed);
      expect(forbidden.status).toBe(403);
      expect(forbidden.body).toMatchObject({ error: { code: 'FORBIDDEN' } });
    }

    // 3. Allowed role reaches the handler (implemented for owner 1 & 2, 501 stub for later phases)
    const allowedRole = def.access[0];
    if (key === 'events.stream') {
      const status = await new Promise<number>((resolve, reject) => {
        const req = request(server).get(url).set(DEV_USER_HEADER, allowedRole);
        req.buffer(false).parse((res, cb) => {
          const code = res.statusCode ?? 0;
          (res as unknown as { destroy?: () => void }).destroy?.();
          cb(null, '');
          resolve(code);
        });
        req.end((err) => {
          if (err && (err as { code?: string }).code !== 'ECONNRESET') reject(err);
        });
      });
      expect(status).toBe(200);
      return;
    }

    const res = await send(allowedRole);
    if (isImplemented) {
      expect(res.status).not.toBe(501);
      if (res.status === 404) {
        expect(res.body).toMatchObject({ error: { code: 'NOT_FOUND' } });
        expect(res.body.error.message).not.toBe('Not found');
      }
    } else {
      expect(res.status).toBe(501);
      expect(res.body).toEqual({
        error: { code: 'NOT_IMPLEMENTED', message: 'This endpoint is not built yet', details: null },
      });
    }
  });
});
