import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { DEV_USER_HEADER } from '@sjbit/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../../src/app.factory';
import { AppModule } from '../../src/app.module';
import { devEmailFor } from '../../src/common/auth';
import { ENV, loadEnv } from '../../src/common/env';
import { OutboxRelay } from '../../src/common/outbox.relay';
import { AttendanceService } from '../../src/jobs/attendance/attendance.service';
import { ReconciliationService } from '../../src/jobs/reconciliation/reconciliation.service';
import { CheckinService } from '../../src/modules/checkin/checkin.service';
import { MEDIA_STORAGE } from '../../src/modules/media/s3.storage';
import {
  RAZORPAY_GATEWAY,
  type GatewayPayment,
  type RazorpayGateway,
} from '../../src/modules/payments/razorpay.gateway';
import { TicketsService } from '../../src/modules/tickets/tickets.service';
import { createVenue, insertBooking, ownerPool, slot } from './helpers';

class FakeRazorpayGateway implements RazorpayGateway {
  orders: Array<{ id: string; amountPaise: number; receipt: string }> = [];
  paymentsByOrder = new Map<string, GatewayPayment[]>();
  refundCalls: Array<{ paymentId: string; amountPaise: number; reason: string }> = [];

  getPublicKeyId() {
    return 'rzp_test_phase4key';
  }
  async createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }) {
    const id = `order_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const ord = { id, amountPaise: input.amountPaise, currency: 'INR' as const, receipt: input.receipt };
    this.orders.push(ord);
    return ord;
  }
  async fetchOrderPayments(orderId: string) {
    return this.paymentsByOrder.get(orderId) ?? [];
  }
  async createRefund(input: { paymentId: string; amountPaise: number; reason: string }) {
    this.refundCalls.push(input);
    return {
      id: `rfnd_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: 'processed' as const,
    };
  }
}

class MemoryMediaStorage {
  readonly priv = new Map<string, { body: Buffer; contentType: string }>();
  async presignUpload(input: { bucket: 'private' | 'public'; key: string; mime: string }) {
    return { uploadUrl: `http://mock/${input.key}`, fields: {}, expiresAt: new Date().toISOString() };
  }
  signedReadUrl(key: string) {
    return Promise.resolve(`http://mock/${key}`);
  }
  publicUrl(key: string) {
    return `http://mock/${key}`;
  }
  async remove(_bucket: 'private' | 'public', key: string) {
    this.priv.delete(key);
  }
  async head(_bucket: 'private' | 'public', key: string) {
    const o = this.priv.get(key);
    return o ? { size: o.body.length, contentType: o.contentType } : null;
  }
  async read(_bucket: 'private' | 'public', key: string) {
    return this.priv.get(key)!.body;
  }
  async write(_bucket: 'private' | 'public', key: string, body: Buffer, contentType: string) {
    this.priv.set(key, { body, contentType });
  }
}

describe('Phase 4 Payments, Webhooks, Reconciliation, Refunds, Tickets & Check-in (Postgres + Redis)', () => {
  let redisContainer: StartedRedisContainer;
  let owner: pg.Pool;
  let app: NestExpressApplication;
  let ticketsService: TicketsService;
  let checkinService: CheckinService;
  let attendanceService: AttendanceService;
  let reconciliationService: ReconciliationService;

  const fakeGateway = new FakeRazorpayGateway();
  const memStorage = new MemoryMediaStorage();
  const KEY_SECRET = 'rzp_test_secret_abc123';
  const WEBHOOK_SECRET = 'whsec_test_xyz789';
  const QR_SECRET = 'c'.repeat(32);

  let studentId: string;
  let otherStudentId: string;
  let clubLeadId: string;
  let venueMgrId: string;

  const signWebhook = (rawJson: string) =>
    createHmac('sha256', WEBHOOK_SECRET).update(Buffer.from(rawJson, 'utf8')).digest('hex');
  const signCheckout = (orderId: string, paymentId: string) =>
    createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');

  beforeAll(async () => {
    owner = ownerPool();
    redisContainer = await new RedisContainer('redis:7-alpine').start();

    const ensureUser = async (role: 'STUDENT' | 'CLUB_LEAD' | 'VENUE_MANAGER' | 'ADMIN', customEmail?: string) => {
      const id = randomUUID();
      const email = customEmail ?? devEmailFor(role);
      await owner.query(
        `INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, $4::user_role)
         ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role`,
        [id, email, `Test ${role}`, role],
      );
      const { rows } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
      return rows[0]!.id;
    };

    studentId = await ensureUser('STUDENT');
    otherStudentId = await ensureUser('STUDENT', `other-${randomUUID()}@sjbit.edu.in`);
    clubLeadId = await ensureUser('CLUB_LEAD');
    venueMgrId = await ensureUser('VENUE_MANAGER');
    await ensureUser('ADMIN');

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
      QR_SIGNING_SECRET: QR_SECRET,
      DATA_ENCRYPTION_KEY: 'd'.repeat(32),
      AUTH_DEV_STUB: 'true',
      RAZORPAY_KEY_ID: 'rzp_test_phase4key',
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(testEnv)
      .overrideProvider(OutboxRelay)
      .useValue({ onModuleInit() {}, onModuleDestroy() {} })
      .overrideProvider(RAZORPAY_GATEWAY)
      .useValue(fakeGateway)
      .overrideProvider(MEDIA_STORAGE)
      .useValue(memStorage)
      .compile();

    app = mod.createNestApplication<NestExpressApplication>({ rawBody: true });
    configureApp(app, testEnv);
    await app.init();

    ticketsService = mod.get(TicketsService);
    checkinService = mod.get(CheckinService);
    attendanceService = mod.get(AttendanceService);
    reconciliationService = mod.get(ReconciliationService);
  });

  beforeEach(() => {
    fakeGateway.orders = [];
    fakeGateway.paymentsByOrder.clear();
    fakeGateway.refundCalls = [];
  });

  afterAll(async () => {
    await app?.close();
    await redisContainer?.stop();
    await owner?.end();
  });

  it('orders once (reuse open order), verifies checkout without confirming, enforces webhook sig/amount/dedupe, then confirms & issues PDF/ICS/QR', async () => {
    const venueId = await createVenue(owner, 0);
    await owner.query(`INSERT INTO venue_managers (venue_id, user_id) VALUES ($1, $2)`, [venueId, venueMgrId]);

    const s = slot(60, 600, 720);
    const bookingId = await insertBooking(owner, {
      venueId,
      requesterId: studentId,
      status: 'PAYMENT_PENDING',
      start: s.start,
      end: s.end,
    });
    await owner.query(`UPDATE bookings SET price_paise = 200000 WHERE id = $1`, [bookingId]);

    // 1. Order creates 200000 paise once and reuses open order on second request
    const ord1 = await request(app.getHttpServer())
      .post('/api/v1/payments/order')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId, kind: 'FEE' });
    expect(ord1.status).toBe(200);
    expect(ord1.body.amountPaise).toBe(200000);
    expect(ord1.body.keyId).toBe('rzp_test_phase4key');

    const ord2 = await request(app.getHttpServer())
      .post('/api/v1/payments/order')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId, kind: 'FEE' });
    expect(ord2.status).toBe(200);
    expect(ord2.body.orderId).toBe(ord1.body.orderId);
    expect(fakeGateway.orders).toHaveLength(1);

    // 2. Forged checkout verify rejected; valid verify sets AUTHORIZED while booking stays PAYMENT_PENDING
    const rzpPayId = `pay_${randomUUID().slice(0, 12)}`;
    const badVerify = await request(app.getHttpServer())
      .post('/api/v1/payments/verify')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ razorpayOrderId: ord1.body.orderId, razorpayPaymentId: rzpPayId, razorpaySignature: '0'.repeat(64) });
    expect(badVerify.status).toBe(403);

    const okVerify = await request(app.getHttpServer())
      .post('/api/v1/payments/verify')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({
        razorpayOrderId: ord1.body.orderId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: signCheckout(ord1.body.orderId, rzpPayId),
      });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body).toEqual({ status: 'AUTHORIZED', bookingStatus: 'PAYMENT_PENDING' });

    // 3. Forged webhook signature -> 403; wrong amount -> 400
    const badWhBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: rzpPayId, order_id: ord1.body.orderId, amount: 200000, currency: 'INR' } } },
    });
    const forgedWh = await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'f'.repeat(64))
      .set('x-razorpay-event-id', 'evt-forged')
      .send(badWhBody);
    expect(forgedWh.status).toBe(403);

    const wrongAmtBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: rzpPayId, order_id: ord1.body.orderId, amount: 100, currency: 'INR' } } },
    });
    const wrongAmt = await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(wrongAmtBody))
      .set('x-razorpay-event-id', 'evt-wrong-amt')
      .send(wrongAmtBody);
    expect(wrongAmt.status).toBe(400);

    // 4. Valid captured webhook confirms booking; duplicate eventId ignored; out-of-order failed ignored
    const capBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: rzpPayId, order_id: ord1.body.orderId, amount: 200000, currency: 'INR', method: 'upi' } },
      },
    });
    const whOk = await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(capBody))
      .set('x-razorpay-event-id', 'evt-cap-1')
      .send(capBody);
    expect(whOk.status).toBe(200);

    const dupWh = await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(capBody))
      .set('x-razorpay-event-id', 'evt-cap-1')
      .send(capBody);
    expect(dupWh.status).toBe(200);

    const { rows: [confirmed] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(confirmed?.status).toBe('CONFIRMED');

    // Out-of-order failed event cannot downgrade CAPTURED payment
    const lateFailBody = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: rzpPayId, order_id: ord1.body.orderId, amount: 200000, currency: 'INR' } } },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(lateFailBody))
      .set('x-razorpay-event-id', 'evt-late-fail')
      .send(lateFailBody);
    const { rows: [payRow] } = await owner.query<{ status: string }>(`SELECT status FROM payments WHERE razorpay_order_id = $1`, [ord1.body.orderId]);
    expect(payRow?.status).toBe('CAPTURED');

    // 5. Binary PDF / Invoice / ICS downloads work for owner and block other student (403)
    const ticketRes = await request(app.getHttpServer())
      .get(`/api/v1/bookings/${bookingId}/ticket.pdf`)
      .set(DEV_USER_HEADER, 'STUDENT');
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.headers['content-type']).toContain('application/pdf');

    const invoiceRes = await request(app.getHttpServer())
      .get(`/api/v1/bookings/${bookingId}/invoice.pdf`)
      .set(DEV_USER_HEADER, 'STUDENT');
    expect(invoiceRes.status).toBe(200);
    expect(invoiceRes.headers['content-type']).toContain('application/pdf');

    const icsRes = await request(app.getHttpServer())
      .get(`/api/v1/bookings/${bookingId}/ics`)
      .set(DEV_USER_HEADER, 'STUDENT');
    expect(icsRes.status).toBe(200);
    expect(icsRes.text).toContain('BEGIN:VCALENDAR');

    await expect(
      ticketsService.getTicketPdf({ id: otherStudentId, role: 'STUDENT', departmentId: null }, bookingId),
    ).rejects.toThrow();

    // 6. Check-in scanner: forged INVALID, WRONG_TIME before window, ADMITTED inside window, ALREADY_CHECKED_IN repeat, COMPLETED after end
    const forgedScan = await request(app.getHttpServer())
      .post('/api/v1/checkin/scan')
      .set(DEV_USER_HEADER, 'VENUE_MANAGER')
      .set('Idempotency-Key', randomUUID())
      .send({ token: 'SJB1.tampered.token123456' });
    expect(forgedScan.status).toBe(200);
    expect(forgedScan.body.result).toBe('INVALID');

    const qrToken = await ticketsService.getSignedQrTokenForBooking(
      { id: studentId, role: 'STUDENT', departmentId: null },
      bookingId,
    );
    const startMs = Date.parse(s.start);
    const endMs = Date.parse(s.end);

    const earlyScan = await checkinService.scan(
      { id: venueMgrId, role: 'VENUE_MANAGER', departmentId: null },
      qrToken,
      {},
      startMs - 180 * 60_000,
    );
    expect(earlyScan.result).toBe('WRONG_TIME');

    const admitted = await checkinService.scan(
      { id: venueMgrId, role: 'VENUE_MANAGER', departmentId: null },
      qrToken,
      {},
      startMs - 15 * 60_000,
    );
    expect(admitted.result).toBe('ADMITTED');

    const duplicate = await checkinService.scan(
      { id: venueMgrId, role: 'VENUE_MANAGER', departmentId: null },
      qrToken,
      {},
      startMs + 5 * 60_000,
    );
    expect(duplicate.result).toBe('ALREADY_CHECKED_IN');

    // Attendance job transitions concluded checked-in booking -> COMPLETED
    const completedCount = await attendanceService.runAttendanceSweep(endMs + 60_000);
    expect(completedCount).toBeGreaterThanOrEqual(1);
    const { rows: [doneBk] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(doneBk?.status).toBe('COMPLETED');
  });

  it('auto-refunds late payment after expiry, repairs dropped webhooks via reconciliation, and enforces refund/cancel rules', async () => {
    const venueId = await createVenue(owner, 0);
    const lateStart = new Date(Date.now() + 100 * 3_600_000).toISOString();
    const lateEnd = new Date(Date.now() + 102 * 3_600_000).toISOString();

    // Case A: Dropped webhook repaired by ReconciliationService
    const droppedBk = await insertBooking(owner, {
      venueId,
      requesterId: studentId,
      status: 'PAYMENT_PENDING',
      start: lateStart,
      end: lateEnd,
    });
    await owner.query(`UPDATE bookings SET price_paise = 120000 WHERE id = $1`, [droppedBk]);
    const droppedOrd = await request(app.getHttpServer())
      .post('/api/v1/payments/order')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: droppedBk, kind: 'FEE' });
    await owner.query(`UPDATE payments SET created_at = now() - interval '10 minutes' WHERE razorpay_order_id = $1`, [
      droppedOrd.body.orderId,
    ]);
    fakeGateway.paymentsByOrder.set(droppedOrd.body.orderId, [
      { id: `pay_rec_${randomUUID().slice(0, 8)}`, orderId: droppedOrd.body.orderId, amountPaise: 120000, currency: 'INR', status: 'captured', method: 'card' },
    ]);

    const recOut = await reconciliationService.runReconciliationSweep();
    expect(recOut.reconciled).toBeGreaterThanOrEqual(1);
    const { rows: [repaired] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [droppedBk]);
    expect(repaired?.status).toBe('CONFIRMED');

    // Case B: Admin partial refund <= captured succeeds; exceeding captured fails (400)
    const { rows: [payRec] } = await owner.query<{ id: string }>(`SELECT id FROM payments WHERE booking_id = $1`, [droppedBk]);
    const partRef = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set(DEV_USER_HEADER, 'ADMIN')
      .set('Idempotency-Key', randomUUID())
      .send({ paymentId: payRec!.id, amountPaise: 40000, reason: 'Partial AC outage' });
    expect(partRef.status).toBe(200);

    const overRef = await request(app.getHttpServer())
      .post('/api/v1/admin/refunds')
      .set(DEV_USER_HEADER, 'ADMIN')
      .set('Idempotency-Key', randomUUID())
      .send({ paymentId: payRec!.id, amountPaise: 90000, reason: 'Exceeds balance' });
    expect(overRef.status).toBe(400);

    // Case C: Owner cancel (> 48h out -> remaining 80000 refunded) + double cancel blocked (409)
    const cancelOk = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${droppedBk}/cancel`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Club rescheduled' });
    expect(cancelOk.status).toBe(200);

    const cancelDup = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${droppedBk}/cancel`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Double cancel' });
    expect(cancelDup.status).toBe(409);

    // Case D: Late capture after EXPIRED triggers automatic refund
    const expBk = await insertBooking(owner, {
      venueId,
      requesterId: studentId,
      status: 'PAYMENT_PENDING',
      start: slot(70, 600, 720).start,
      end: slot(70, 600, 720).end,
    });
    await owner.query(`UPDATE bookings SET price_paise = 50000 WHERE id = $1`, [expBk]);
    const expOrd = await request(app.getHttpServer())
      .post('/api/v1/payments/order')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: expBk, kind: 'FEE' });
    await owner.query(`UPDATE bookings SET status = 'EXPIRED' WHERE id = $1`, [expBk]);

    const lateCapJson = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: `pay_late_${randomUUID().slice(0, 8)}`, order_id: expOrd.body.orderId, amount: 50000, currency: 'INR' } } },
    });
    const lateWh = await request(app.getHttpServer())
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(lateCapJson))
      .set('x-razorpay-event-id', `evt-late-${randomUUID()}`)
      .send(lateCapJson);
    expect(lateWh.status).toBe(200);
    expect(fakeGateway.refundCalls.some((r) => r.amountPaise === 50000)).toBe(true);

    // Case E: CLUB_LEAD group invoice + NO_SHOW marking
    const noShowBk = await insertBooking(owner, {
      venueId,
      requesterId: clubLeadId,
      status: 'CONFIRMED',
      start: slot(71, 600, 720).start,
      end: slot(71, 600, 720).end,
    });
    const clubInv = await request(app.getHttpServer())
      .get(`/api/v1/bookings/${noShowBk}/invoice.pdf`)
      .set(DEV_USER_HEADER, 'CLUB_LEAD');
    expect(clubInv.status).toBe(200);

    const noShowRes = await request(app.getHttpServer())
      .post(`/api/v1/bookings/${noShowBk}/no-show`)
      .set(DEV_USER_HEADER, 'ADMIN')
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Organiser did not arrive' });
    expect(noShowRes.status).toBe(200);
    const { rows: [nsRow] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [noShowBk]);
    expect(nsRow?.status).toBe('NO_SHOW');
  });
});
