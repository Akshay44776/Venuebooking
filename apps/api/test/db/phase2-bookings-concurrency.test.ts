import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { DEV_USER_HEADER, NOTIFICATION_SERVICE, PAYMENT_STATUS_READER } from '@sjbit/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../../src/app.factory';
import { AppModule } from '../../src/app.module';
import { devEmailFor } from '../../src/common/auth';
import { ENV, loadEnv } from '../../src/common/env';
import { OutboxRelay } from '../../src/common/outbox.relay';
import { AntivirusService } from '../../src/jobs/antivirus/antivirus.service';
import { ExpiryService } from '../../src/jobs/expiry/expiry.service';
import { SlotConflictError } from '../../src/modules/booking-state/booking-state-machine';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { DocumentsService } from '../../src/modules/documents/documents.service';
import { MEDIA_STORAGE } from '../../src/modules/media/s3.storage';
import { WaitlistService } from '../../src/modules/waitlist/waitlist.service';
import { createVenue, ownerPool } from './helpers';

class MemoryMediaStorage {
  readonly priv = new Map<string, { body: Buffer; contentType: string }>();
  readonly pub = new Map<string, { body: Buffer; contentType: string }>();

  async presignUpload(input: { bucket: 'private' | 'public'; key: string; mime: string }) {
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

/** Deterministic future IST daytime slot helper (10:00..12:00 IST = 04:30..06:30 UTC). */
function futureIstSlot(daysAhead: number, startHourUtc = 4, startMinUtc = 30, durationMin = 60) {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + daysAhead);
  base.setUTCHours(startHourUtc, startMinUtc, 0, 0);
  return {
    start: base.toISOString(),
    end: new Date(base.getTime() + durationMin * 60_000).toISOString(),
  };
}

describe('Phase 2 Booking Engine — Concurrency, Pricing, Waitlist, Expiry & Document AV', () => {
  let redisContainer: StartedRedisContainer;
  let owner: pg.Pool;
  let app: NestExpressApplication;
  let bookingsService: BookingsService;
  let expiryService: ExpiryService;
  let waitlistService: WaitlistService;
  let documentsService: DocumentsService;
  let antivirusService: AntivirusService;

  const memStorage = new MemoryMediaStorage();
  let capturedPaidBookingIds = new Set<string>();
  const sentNotifications: Array<{ userId: string; channel?: string; template?: string; payload?: Record<string, unknown> }> = [];

  let studentId: string;
  let otherStudentId: string;
  let facultyId: string;
  let adminId: string;

  beforeAll(async () => {
    owner = ownerPool();
    redisContainer = await new RedisContainer('redis:7-alpine').start();

    studentId = randomUUID();
    otherStudentId = randomUUID();
    facultyId = randomUUID();
    adminId = randomUUID();

    await owner.query(
      `INSERT INTO users (id, email, name, role) VALUES
         ($1, $5, 'Dev Student', 'STUDENT'),
         ($2, $6, 'Other Student', 'STUDENT'),
         ($3, $7, 'Faculty Sponsor', 'FACULTY'),
         ($4, $8, 'Dev Admin', 'ADMIN')
       ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role`,
      [
        studentId,
        otherStudentId,
        facultyId,
        adminId,
        devEmailFor('STUDENT'),
        `other-${otherStudentId}@sjbit.edu.in`,
        devEmailFor('FACULTY'),
        devEmailFor('ADMIN'),
      ],
    );

    const { rows: [resolvedFaculty] } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      devEmailFor('FACULTY'),
    ]);
    facultyId = resolvedFaculty!.id;

    const { rows: [resolvedStudent] } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      devEmailFor('STUDENT'),
    ]);
    const { rows: [resolvedAdmin] } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      devEmailFor('ADMIN'),
    ]);
    studentId = resolvedStudent!.id;
    adminId = resolvedAdmin!.id;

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
      .overrideProvider(PAYMENT_STATUS_READER)
      .useValue({
        async forBooking(bookingId: string) {
          return capturedPaidBookingIds.has(bookingId)
            ? [{ kind: 'DEPOSIT', status: 'CAPTURED', amountPaise: 50000 }]
            : [];
        },
      })
      .overrideProvider(NOTIFICATION_SERVICE)
      .useValue({
        async send(input: { userId: string; channel?: string; template?: string; payload?: Record<string, unknown> }) {
          sentNotifications.push(input);
        },
      })
      .compile();

    app = mod.createNestApplication<NestExpressApplication>();
    configureApp(app, testEnv);
    await app.init();

    bookingsService = mod.get(BookingsService);
    expiryService = mod.get(ExpiryService);
    waitlistService = mod.get(WaitlistService);
    documentsService = mod.get(DocumentsService);
    antivirusService = mod.get(AntivirusService);
  });

  beforeEach(async () => {
    capturedPaidBookingIds = new Set();
    sentNotifications.length = 0;
    await owner.query(`UPDATE bookings SET status = 'EXPIRED', hold_expires_at = NULL WHERE status = 'HELD' AND requester_id = $1`, [
      studentId,
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await redisContainer?.stop();
    await owner?.end();
  });

  it('allows only 1 of 50 parallel hold attempts to succeed; 49 fail with 409 SlotConflictError', async () => {
    const venueId = await createVenue(owner, 15);
    const s = futureIstSlot(10, 4, 30, 60);

    // Create 50 distinct users so per-user hold cap (3) does not interfere with concurrency test
    const userIds = Array.from({ length: 50 }, () => randomUUID());
    for (let i = 0; i < userIds.length; i++) {
      await owner.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, 'STUDENT')`, [
        userIds[i],
        `race-${i}-${userIds[i]}@sjbit.edu.in`,
        `Racer ${i}`,
      ]);
    }

    const attempts = await Promise.allSettled(
      userIds.map((id) =>
        bookingsService.hold(
          {
            id,
            role: 'STUDENT',
            departmentId: null,
          },
          { venueId, time: s },
          { ip: '127.0.0.1', userAgent: 'vitest' },
        ),
      ),
    );

    const fulfilled = attempts.filter((r) => r.status === 'fulfilled');
    const rejected = attempts.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(49);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(SlotConflictError);
    }

    // Subsequent HTTP hold attempt receives HTTP 409 SLOT_CONFLICT
    const conflictRes = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: s });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('SLOT_CONFLICT');
  });

  it('enforces max 3 active holds per user, expires holds, and notifies waitlist FIFO without auto-booking', async () => {
    const venueId = await createVenue(owner, 0);
    // Clean any active holds for the dev STUDENT
    await owner.query(`DELETE FROM bookings WHERE requester_id = $1 AND status = 'HELD'`, [studentId]);

    const holdIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/bookings/hold')
        .set(DEV_USER_HEADER, 'STUDENT')
        .set('Idempotency-Key', randomUUID())
        .send({ venueId, time: futureIstSlot(12 + i, 5, 0, 60) });
      expect(res.status).toBe(200);
      holdIds.push(res.body.bookingId);
    }

    const fourth = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: futureIstSlot(16, 5, 0, 60) });
    expect(fourth.status).toBe(403);

    // Other student joins waitlist for hold #1's slot
    const heldSlot = futureIstSlot(12, 5, 0, 60);
    const wlRes = await waitlistService.join(
      {
        id: otherStudentId,
        role: 'STUDENT',
        departmentId: null,
      },
      { venueId, time: heldSlot },
      { ip: null, userAgent: null },
    );
    expect(wlRes.id).toBeTruthy();

    // Backdate hold #1 expiration and run ExpiryService sweep
    await owner.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [holdIds[0]]);
    const swept = await expiryService.runExpirySweep();
    expect(swept).toBeGreaterThanOrEqual(1);

    const { rows: [expiredRow] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [holdIds[0]]);
    expect(expiredRow?.status).toBe('EXPIRED');

    // Notification from ExpiryService's waitlist dispatch reached waiting user without auto-booking
    expect(sentNotifications.some((n) => n.userId === otherStudentId && n.template === 'waitlist.slot_released')).toBe(true);

    const { rows: otherBookings } = await owner.query(`SELECT id FROM bookings WHERE requester_id = $1 AND venue_id = $2`, [
      otherStudentId,
      venueId,
    ]);
    expect(otherBookings).toHaveLength(0);

    // Release remaining dev STUDENT holds
    for (const id of holdIds.slice(1)) {
      await owner.query(`UPDATE bookings SET status = 'EXPIRED', hold_expires_at = NULL WHERE id = $1`, [id]);
    }
  });

  it('rejects blackout windows and partial weekly recurrence conflicts atomically', async () => {
    const venueId = await createVenue(owner, 15);
    const week1 = futureIstSlot(20, 4, 30, 60);
    const week2 = futureIstSlot(27, 4, 30, 60);

    // Blackout week2 so 3-week series fails completely on week 2
    await owner.query(
      `INSERT INTO blackout_dates (venue_id, starts_at, ends_at, reason)
       VALUES ($1, $2::timestamptz, $3::timestamptz, 'Exam week')`,
      [venueId, week2.start, week2.end],
    );

    const blackoutRes = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: week2 });
    expect(blackoutRes.status).toBe(409);

    // Hold week1 cleanly
    const holdRes = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: week1 });
    expect(holdRes.status).toBe(200);
    const holdId = holdRes.body.bookingId as string;

    // Submitting a 3-week recurring booking must fail with 409 because week 2 is blacked out (no partial rows created)
    const seriesFail = await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({
        holdId,
        sponsorId: facultyId,
        title: 'Weekly Club Sync',
        recurrenceRule: 'FREQ=WEEKLY;COUNT=3',
      });
    expect(seriesFail.status).toBe(409);

    const { rows: partialRows } = await owner.query(`SELECT id FROM bookings WHERE venue_id = $1 AND status != 'HELD'`, [venueId]);
    expect(partialRows).toHaveLength(0);

    // Delete blackout and resubmit: all 3 weekly occurrences create cleanly under one series
    await owner.query(`DELETE FROM blackout_dates WHERE venue_id = $1`, [venueId]);
    const seriesOk = await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({
        holdId,
        sponsorId: facultyId,
        title: 'Weekly Club Sync',
        recurrenceRule: 'FREQ=WEEKLY;COUNT=3',
      });
    expect(seriesOk.status).toBe(200);

    const { rows: seriesRows } = await owner.query<{ series_id: string }>(
      `SELECT series_id FROM bookings WHERE venue_id = $1 AND status = 'SUBMITTED'`,
      [venueId],
    );
    expect(seriesRows).toHaveLength(3);
    expect(new Set(seriesRows.map((r) => r.series_id)).size).toBe(1);
  });

  it('freezes tariff price on submit, allows unpaid reschedule, blocks paid reschedule, and enforces IDOR', async () => {
    const venueId = await createVenue(owner, 0);
    await owner.query(`UPDATE venues SET base_price_paise = 250000, deposit_paise = 50000 WHERE id = $1`, [venueId]);

    const s1 = futureIstSlot(35, 5, 0, 60);
    const s2 = futureIstSlot(36, 5, 0, 60);

    const est = await request(app.getHttpServer())
      .get(`/api/v1/pricing/estimate?venueId=${venueId}&start=${encodeURIComponent(s1.start)}&end=${encodeURIComponent(s1.end)}`)
      .set(DEV_USER_HEADER, 'STUDENT');
    expect(est.status).toBe(200);
    expect(est.body.totalPaise).toBe(250000);

    const holdRes = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: s1 });
    expect(holdRes.status).toBe(200);

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ holdId: holdRes.body.bookingId, sponsorId: facultyId, title: 'Department Tech Talk' });
    expect(createRes.status).toBe(200);
    expect(createRes.body.pricePaise).toBe(250000);
    const bookingId = createRes.body.id as string;

    // IDOR: Other student cannot read or reschedule another user's booking
    await expect(
      bookingsService.reschedule(
        {
          id: otherStudentId,
          role: 'STUDENT',
          departmentId: null,
        },
        bookingId,
        { time: s2 },
        { ip: null, userAgent: null },
      ),
    ).rejects.toThrow();

    // Unpaid reschedule succeeds and clears hold/keeps SUBMITTED
    const reschedOk = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/reschedule`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ time: s2, reason: 'Speaker delayed' });
    expect(reschedOk.status).toBe(200);
    expect(reschedOk.body.time.start).toBe(s2.start);

    // Once payment is captured, reschedule must fail with 409
    capturedPaidBookingIds.add(bookingId);
    const reschedBlocked = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/reschedule`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ time: s1 });
    expect(reschedBlocked.status).toBe(409);
  });

  it('gates document presign (type/size), verifies magic bytes + SHA-256, and enforces ClamAV CLEAN before download', async () => {
    const venueId = await createVenue(owner, 0);
    const s = futureIstSlot(40, 5, 0, 60);
    const hold = await request(app.getHttpServer())
      .post('/api/v1/bookings/hold')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ venueId, time: s });
    const booking = await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ holdId: hold.body.bookingId, sponsorId: facultyId, title: 'Letter Upload Check' });
    expect(booking.status).toBe(200);
    const bookingId = booking.body.id as string;

    // SVG rejected by schema validation (HTTP 400 VALIDATION_FAILED)
    const svgReject = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/documents/presign`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ fileName: 'bad.svg', mime: 'image/svg+xml', sizeBytes: 120, sha256: 'a'.repeat(64) });
    expect(svgReject.status).toBe(400);

    // Valid PDF presign + INFECTED verdict deletes file & blocks signed URL
    const pdfBytes = Buffer.from('%PDF-1.7\n1 0 obj\n%%EOF');
    const pdfSha = createHash('sha256').update(pdfBytes).digest('hex');

    const badPresign = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/documents/presign`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ fileName: 'infected.pdf', mime: 'application/pdf', sizeBytes: pdfBytes.length, sha256: pdfSha });
    expect(badPresign.status).toBe(200);
    const infectedKey = badPresign.body.storageKey as string;
    const { rows: [badDocRow] } = await owner.query<{ id: string }>(
      `SELECT id FROM booking_documents WHERE storage_key = $1`,
      [infectedKey],
    );
    await memStorage.write('private', infectedKey, pdfBytes, 'application/pdf');

    expect(await antivirusService.scanDocument(badDocRow!.id, async () => 'INFECTED')).toBe('INFECTED');
    expect(await memStorage.head('private', infectedKey)).toBeNull();
    await expect(
      documentsService.getSignedDownloadUrl(
        { id: studentId, role: 'STUDENT', departmentId: null },
        bookingId,
        badDocRow!.id,
      ),
    ).rejects.toThrow();

    // Valid PDF presign + CLEAN verdict grants signed URL
    const okPresign = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/documents/presign`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ fileName: 'permission.pdf', mime: 'application/pdf', sizeBytes: pdfBytes.length, sha256: pdfSha });
    expect(okPresign.status).toBe(200);
    const cleanKey = okPresign.body.storageKey as string;
    const { rows: [cleanDocRow] } = await owner.query<{ id: string }>(
      `SELECT id FROM booking_documents WHERE storage_key = $1`,
      [cleanKey],
    );
    await memStorage.write('private', cleanKey, pdfBytes, 'application/pdf');

    expect(await antivirusService.scanDocument(cleanDocRow!.id, async () => 'OK')).toBe('CLEAN');
    const url = await documentsService.getSignedDownloadUrl(
      { id: studentId, role: 'STUDENT', departmentId: null },
      bookingId,
      cleanDocRow!.id,
    );
    expect(url).toContain(cleanKey);
  });
});
