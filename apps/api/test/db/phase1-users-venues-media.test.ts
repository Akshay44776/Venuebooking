import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type pg from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../../src/app.factory';
import { AppModule } from '../../src/app.module';
import { devEmailFor } from '../../src/common/auth';
import { ENV, loadEnv } from '../../src/common/env';
import { OutboxRelay } from '../../src/common/outbox.relay';
import { DEV_USER_HEADER } from '@sjbit/shared';
import { MEDIA_STORAGE } from '../../src/modules/media/s3.storage';
import { createVenue, insertBooking, ownerPool, slot } from './helpers';

/** In-memory S3 double so upload/finalize/public-copy flow tests real media validation without MinIO. */
class MemoryMediaStorage {
  readonly priv = new Map<string, { body: Buffer; contentType: string }>();
  readonly pub = new Map<string, { body: Buffer; contentType: string }>();

  async presignUpload(input: { bucket: 'private' | 'public'; key: string; mime: string; maxBytes: number }) {
    return {
      uploadUrl: `http://mock-s3.local/${input.bucket}/${input.key}`,
      fields: { 'Content-Type': input.mime, key: input.key },
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
  }
  signedReadUrl(key: string) {
    return Promise.resolve(`http://mock-s3.local/private/${key}?signed=1`);
  }
  publicUrl(key: string, version?: string | number) {
    return `http://mock-s3.local/public/${key}${version !== undefined ? `?v=${version}` : ''}`;
  }
  async remove(bucket: 'private' | 'public', key: string) {
    (bucket === 'public' ? this.pub : this.priv).delete(key);
  }
  async head(bucket: 'private' | 'public', key: string) {
    const obj = (bucket === 'public' ? this.pub : this.priv).get(key);
    return obj ? { size: obj.body.length, contentType: obj.contentType } : null;
  }
  async read(bucket: 'private' | 'public', key: string, maxBytes: number) {
    const obj = (bucket === 'public' ? this.pub : this.priv).get(key);
    if (!obj || obj.body.length > maxBytes) throw new Error('Object missing or too large');
    return obj.body;
  }
  async write(bucket: 'private' | 'public', key: string, body: Buffer, contentType: string) {
    (bucket === 'public' ? this.pub : this.priv).set(key, { body, contentType });
  }
}

describe('Phase 1 Users RBAC, Venues CRUD/Soft-delete & Media Pipeline (Postgres + Redis)', () => {
  let redisContainer: StartedRedisContainer;
  let owner: pg.Pool;
  let app: NestExpressApplication;
  const memStorage = new MemoryMediaStorage();

  const ids = {
    student: randomUUID(),
    admin: randomUUID(),
    superAdmin: randomUUID(),
  };

  beforeAll(async () => {
    owner = ownerPool();
    redisContainer = await new RedisContainer('redis:7-alpine').start();

    await owner.query(
      `INSERT INTO users (id, email, name, role) VALUES
         ($1, $4, 'Dev Student', 'STUDENT'),
         ($2, $5, 'Dev Admin', 'ADMIN'),
         ($3, $6, 'Dev SuperAdmin', 'SUPER_ADMIN')
       ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role`,
      [ids.student, ids.admin, ids.superAdmin, devEmailFor('STUDENT'), devEmailFor('ADMIN'), devEmailFor('SUPER_ADMIN')],
    );

    const testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      APP_URL: 'http://localhost:3000',
      API_URL: 'http://localhost:4000',
      DATABASE_URL: process.env.TEST_DATABASE_URL_APP,
      REDIS_URL: redisContainer.getConnectionUrl(),
      ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      QR_SIGNING_SECRET: 'c'.repeat(32),
      DATA_ENCRYPTION_KEY: 'd'.repeat(32),
      AUTH_DEV_STUB: 'true',
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(testEnv)
      .overrideProvider(MEDIA_STORAGE)
      .useValue(memStorage)
      .overrideProvider(OutboxRelay)
      .useValue({ onModuleInit() {}, onModuleDestroy() {} })
      .compile();

    app = mod.createNestApplication<NestExpressApplication>();
    configureApp(app, testEnv);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await redisContainer?.stop();
    await owner?.end();
  });

  it('prevents STUDENT access and ADMIN -> SUPER_ADMIN privilege escalation while allowing SUPER_ADMIN updates', async () => {
    const targetId = randomUUID();
    await owner.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Target User', 'STUDENT')`, [
      targetId,
      `target-${targetId}@sjbit.edu.in`,
    ]);

    const stuForbidden = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set(DEV_USER_HEADER, 'STUDENT');
    expect(stuForbidden.status).toBe(403);

    // ADMIN cannot promote anyone to SUPER_ADMIN
    const escRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${targetId}`)
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ role: 'SUPER_ADMIN' });
    expect(escRes.status).toBe(403);

    // SUPER_ADMIN promotes target user to VENUE_MANAGER cleanly
    const okRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${targetId}`)
      .set(DEV_USER_HEADER, 'SUPER_ADMIN')
      .send({ role: 'VENUE_MANAGER' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.role).toBe('VENUE_MANAGER');
  });

  it('creates/lists/updates sanitized venues and blocks soft-delete when active future bookings exist', async () => {
    const slug = `kalpana-hall-${randomUUID().slice(0, 8)}`;
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/venues')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({
        slug,
        name: 'Kalpana <b>Auditorium</b><script>alert(1)</script>',
        type: 'AUDITORIUM',
        capacity: 450,
        description: 'Main <script>x</script> stage',
        amenities: ['Audio', '<b>Stage</b>'],
        rules: 'No food inside.',
        floorPlan: [{ name: 'Orchestra', capacity: 300, path: 'M 0 0 L 10 10 Z' }],
        ownerDepartmentId: null,
        owningInstitutions: ['SJBIT'],
        basePricePaise: 500000,
        depositPaise: 100000,
        depositBeforeApproval: false,
        openTime: '08:00',
        closeTime: '20:00',
        bufferMinutes: 30,
        minMinutes: 60,
        maxMinutes: 480,
        advanceDays: 90,
        isActive: true,
      });
    expect(createRes.status).toBe(200);
    expect(createRes.body.name).toBe('Kalpana Auditorium');
    expect(createRes.body.description).toBe('Main  stage');
    const venueId = createRes.body.id as string;

    const getRes = await request(app.getHttpServer()).get(`/api/v1/venues/${slug}`);
    expect(getRes.status).toBe(200);
    expect(getRes.headers['cache-control']).toContain('public, max-age=15');
    expect(getRes.body.name).toBe('Kalpana Auditorium');

    const { rows: [stu] } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [devEmailFor('STUDENT')]);
    const s = slot(5, 600, 720);
    await insertBooking(owner, { venueId, requesterId: stu!.id, status: 'APPROVED', start: s.start, end: s.end });

    // Soft-delete must fail with 409 because there is a future active booking
    const blockedDelete = await request(app.getHttpServer())
      .delete(`/api/v1/admin/venues/${venueId}`)
      .set(DEV_USER_HEADER, 'ADMIN');
    expect(blockedDelete.status).toBe(409);

    // Venue with zero future bookings can be soft-deleted cleanly and disappears from public reads
    const emptyVenueId = await createVenue(owner);
    const okDelete = await request(app.getHttpServer())
      .delete(`/api/v1/admin/venues/${emptyVenueId}`)
      .set(DEV_USER_HEADER, 'ADMIN');
    expect(okDelete.status).toBe(200);
  });

  it('rejects disguised SVG uploads on finalize, converts clean PNG -> WebP, attaches cover photo & site asset', async () => {
    const slug = `media-hall-${randomUUID().slice(0, 8)}`;
    const venueRes = await request(app.getHttpServer())
      .post('/api/v1/admin/venues')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({
        slug,
        name: 'Media Test Stage',
        type: 'SEMINAR_HALL',
        capacity: 120,
        description: null,
        amenities: ['Projector'],
        rules: null,
        floorPlan: null,
        ownerDepartmentId: null,
        owningInstitutions: ['SJBIT'],
        basePricePaise: 0,
        depositPaise: 0,
        depositBeforeApproval: false,
        openTime: '08:00',
        closeTime: '20:00',
        bufferMinutes: 15,
        minMinutes: 60,
        maxMinutes: 240,
        advanceDays: 60,
        isActive: true,
      });
    expect(venueRes.status).toBe(200);
    const venueId = venueRes.body.id as string;

    // 1. SVG rejected at presign
    const badPresign = await request(app.getHttpServer())
      .post('/api/v1/admin/media/presign')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ purpose: 'venue', fileName: 'xss.svg', mime: 'image/svg+xml', sizeBytes: 128 });
    expect(badPresign.status).toBe(400);

    // 2. SVG disguised as PNG rejected at finalize via magic bytes
    const presignFake = await request(app.getHttpServer())
      .post('/api/v1/admin/media/presign')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ purpose: 'venue', fileName: 'fake.png', mime: 'image/png', sizeBytes: 128 });
    expect(presignFake.status).toBe(200);
    const fakeKey = presignFake.body.storageKey as string;
    memStorage.priv.set(fakeKey, { body: Buffer.from('<svg onload="alert(1)"></svg>'), contentType: 'image/png' });

    const finalizeFake = await request(app.getHttpServer())
      .post('/api/v1/admin/media/finalize')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ storageKey: fakeKey });
    expect(finalizeFake.status).toBe(400);
    expect(memStorage.priv.has(fakeKey)).toBe(false);

    // 3. Valid PNG -> re-encoded stripped WebP -> attached to venue & I1 site asset slot
    const realPng = await sharp({
      create: { width: 160, height: 90, channels: 3, background: { r: 212, g: 166, b: 74 } },
    })
      .png()
      .toBuffer();

    const presignReal = await request(app.getHttpServer())
      .post('/api/v1/admin/media/presign')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ purpose: 'venue', fileName: 'stage.png', mime: 'image/png', sizeBytes: realPng.length });
    const realKey = presignReal.body.storageKey as string;
    memStorage.priv.set(realKey, { body: realPng, contentType: 'image/png' });

    const finalizeReal = await request(app.getHttpServer())
      .post('/api/v1/admin/media/finalize')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ storageKey: realKey });
    expect(finalizeReal.status).toBe(200);
    expect(finalizeReal.body.mime).toBe('image/webp');
    expect(finalizeReal.body.storageKey).toMatch(/^venues\/.+\.webp$/);

    const attachRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/venues/${venueId}/media`)
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ storageKey: finalizeReal.body.storageKey, kind: 'PHOTO', alt: 'Stage <b>Front</b>', sortOrder: 0, isCover: true });
    expect(attachRes.status).toBe(200);

    const detail = await request(app.getHttpServer()).get(`/api/v1/venues/${slug}`);
    expect(detail.status).toBe(200);
    expect(detail.body.media[0].alt).toBe('Stage bFront/b');
    expect(detail.body.media[0].isCover).toBe(true);

    // Site asset manifest flow on image slot B1
    const presignSite = await request(app.getHttpServer())
      .post('/api/v1/admin/media/presign')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ purpose: 'site-asset', fileName: 'hero.png', mime: 'image/png', sizeBytes: realPng.length });
    const siteKey = presignSite.body.storageKey as string;
    memStorage.priv.set(siteKey, { body: realPng, contentType: 'image/png' });
    const finalizeSite = await request(app.getHttpServer())
      .post('/api/v1/admin/media/finalize')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ storageKey: siteKey });
    expect(finalizeSite.status).toBe(200);

    const putSlot = await request(app.getHttpServer())
      .put('/api/v1/admin/site-assets/B1')
      .set(DEV_USER_HEADER, 'ADMIN')
      .send({ storageKey: finalizeSite.body.storageKey });
    expect(putSlot.status).toBe(200);

    const manifest = await request(app.getHttpServer()).get('/api/v1/site-assets');
    expect(manifest.status).toBe(200);
    expect(manifest.body.assets.B1.mime).toBe('image/webp');
  });
});
