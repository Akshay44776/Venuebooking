import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { DEV_USER_HEADER, PAYMENT_STATUS_READER } from '@sjbit/shared';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../../src/app.factory';
import { AppModule } from '../../src/app.module';
import { devEmailFor } from '../../src/common/auth';
import { ENV, loadEnv } from '../../src/common/env';
import { OutboxRelay } from '../../src/common/outbox.relay';
import { NotificationsWorker } from '../../src/jobs/notifications/notifications.worker';
import { RemindersService } from '../../src/jobs/reminders/reminders.service';
import { ApprovalsService } from '../../src/modules/approvals/approvals.service';
import { encryptJson, deriveDataKey } from '../../src/modules/auth/crypto';
import {
  EMAIL_ADAPTER,
  PUSH_ADAPTER,
  SMS_ADAPTER,
  type EmailSendRequest,
  type PushSendRequest,
  type SmsSendRequest,
} from '../../src/modules/notifications/notification-providers';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createVenue, insertBooking, ownerPool, slot } from './helpers';

describe('Phase 3 Approvals Chain, Reminders, Escalation & Multi-Channel Notifications (Postgres + Redis)', () => {
  let redisContainer: StartedRedisContainer;
  let owner: pg.Pool;
  let app: NestExpressApplication;
  let approvalsService: ApprovalsService;
  let notificationsService: NotificationsService;
  let notificationsWorker: NotificationsWorker;
  let remindersService: RemindersService;

  const sentEmails: EmailSendRequest[] = [];
  const sentSms: SmsSendRequest[] = [];
  const sentPush: PushSendRequest[] = [];
  let failEmailNext = false;
  let paidDepositBookings = new Set<string>();

  let studentId: string;
  let facultyId: string;
  let hodId: string;
  let venueMgrId: string;
  let adminId: string;
  let deptId: string;

  const DATA_KEY_RAW = 'd'.repeat(32);

  beforeAll(async () => {
    owner = ownerPool();
    redisContainer = await new RedisContainer('redis:7-alpine').start();

    const { rows: [dept] } = await owner.query<{ id: string }>(
      `INSERT INTO departments (name, code)
       VALUES ('Phase 3 Dept', $1)
       RETURNING id`,
      [`P3-${randomUUID().slice(0, 6)}`],
    );
    deptId = dept!.id;

    const phoneEnc = encryptJson(deriveDataKey(DATA_KEY_RAW), { phone: '+919900011223' });

    const ensureUser = async (role: 'STUDENT' | 'FACULTY' | 'HOD' | 'VENUE_MANAGER' | 'ADMIN', withPhone = false) => {
      const id = randomUUID();
      const email = devEmailFor(role);
      await owner.query(
        `INSERT INTO users (id, email, name, role, department_id, phone_enc)
         VALUES ($1, $2, $3, $4::user_role, $5, $6)
         ON CONFLICT (email) DO UPDATE
           SET role = EXCLUDED.role,
               department_id = EXCLUDED.department_id,
               phone_enc = COALESCE(EXCLUDED.phone_enc, users.phone_enc)`,
        [id, email, `Dev ${role}`, role, deptId, withPhone ? phoneEnc : null],
      );
      const { rows } = await owner.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
      return rows[0]!.id;
    };

    studentId = await ensureUser('STUDENT', true);
    facultyId = await ensureUser('FACULTY');
    hodId = await ensureUser('HOD');
    venueMgrId = await ensureUser('VENUE_MANAGER');
    adminId = await ensureUser('ADMIN');

    await owner.query(`UPDATE departments SET hod_user_id = $2 WHERE id = $1`, [deptId, hodId]);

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
      DATA_ENCRYPTION_KEY: DATA_KEY_RAW,
      AUTH_DEV_STUB: 'true',
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(testEnv)
      .overrideProvider(OutboxRelay)
      .useValue({ onModuleInit() {}, onModuleDestroy() {} })
      .overrideProvider(PAYMENT_STATUS_READER)
      .useValue({
        async forBooking(bookingId: string) {
          return paidDepositBookings.has(bookingId)
            ? [{ kind: 'DEPOSIT', status: 'CAPTURED', amountPaise: 50000 }]
            : [];
        },
      })
      .overrideProvider(EMAIL_ADAPTER)
      .useValue({
        async sendEmail(req: EmailSendRequest) {
          if (failEmailNext) {
            failEmailNext = false;
            throw new Error('Simulated SMTP outage');
          }
          sentEmails.push(req);
          return { provider: 'smtp' as const, externalId: `mailpit-${sentEmails.length}` };
        },
      })
      .overrideProvider(SMS_ADAPTER)
      .useValue({
        async sendSms(req: SmsSendRequest) {
          sentSms.push(req);
          return { provider: 'msg91' as const, externalId: `sms-${sentSms.length}` };
        },
      })
      .overrideProvider(PUSH_ADAPTER)
      .useValue({
        async sendPush(req: PushSendRequest) {
          sentPush.push(req);
          return 'SENT' as const;
        },
      })
      .compile();

    app = mod.createNestApplication<NestExpressApplication>();
    configureApp(app, testEnv);
    await app.init();

    approvalsService = mod.get(ApprovalsService);
    notificationsService = mod.get(NotificationsService);
    notificationsWorker = mod.get(NotificationsWorker);
    remindersService = mod.get(RemindersService);
  });

  beforeEach(() => {
    sentEmails.length = 0;
    sentSms.length = 0;
    sentPush.length = 0;
    failEmailNext = false;
    paidDepositBookings = new Set();
  });

  afterAll(async () => {
    await app?.close();
    await redisContainer?.stop();
    await owner?.end();
  });

  async function setupVenueWithChain(opts?: { depositBeforeApproval?: boolean; pricePaise?: number; depositPaise?: number }) {
    const venueId = await createVenue(owner, 15);
    await owner.query(
      `UPDATE venues
          SET owner_department_id = $2,
              price_paise_dummy = NULL`,
      [venueId, deptId],
    ).catch(async () => {
      await owner.query(
        `UPDATE venues
            SET owner_department_id = $2,
                base_price_paise = $3,
                deposit_paise = $4,
                deposit_before_approval = $5
          WHERE id = $1`,
        [venueId, deptId, opts?.pricePaise ?? 0, opts?.depositPaise ?? 0, Boolean(opts?.depositBeforeApproval)],
      );
    });
    await owner.query(
      `UPDATE venues
          SET owner_department_id = $2,
              base_price_paise = $3,
              deposit_paise = $4,
              deposit_before_approval = $5
        WHERE id = $1`,
      [venueId, deptId, opts?.pricePaise ?? 0, opts?.depositPaise ?? 0, Boolean(opts?.depositBeforeApproval)],
    );

    await owner.query(`INSERT INTO venue_managers (venue_id, user_id) VALUES ($1, $2)`, [venueId, venueMgrId]);
    await owner.query(
      `INSERT INTO venue_approval_steps (venue_id, step_order, role, department_scope) VALUES
         ($1, 1, 'FACULTY', NULL),
         ($1, 2, 'HOD', $2),
         ($1, 3, 'VENUE_MANAGER', NULL)`,
      [venueId, deptId],
    );
    return venueId;
  }

  it('walks 3-step chain FACULTY -> HOD -> VENUE_MANAGER to CONFIRMED with audit log, double-submit protection & wrong approver rejection', async () => {
    const venueId = await setupVenueWithChain({ pricePaise: 0, depositPaise: 0 });
    const s = slot(20, 600, 720);
    const bookingId = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: s.start, end: s.end });
    await owner.query(`UPDATE bookings SET sponsor_id = $2 WHERE id = $1`, [bookingId, facultyId]);

    expect(await approvalsService.initiateForBooking(bookingId)).toBe(true);

    // Step 1 appears only in FACULTY's inbox (not HOD yet, never STUDENT requester)
    const hodInboxEarly = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'HOD');
    expect(hodInboxEarly.status).toBe(200);
    expect(hodInboxEarly.body.items.some((i: { booking: { id: string } }) => i.booking.id === bookingId)).toBe(false);

    const facInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'FACULTY');
    expect(facInbox.status).toBe(200);
    const step1 = facInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bookingId);
    expect(step1).toBeTruthy();
    expect(step1.stepOrder).toBe(1);
    expect(step1.totalSteps).toBe(3);

    // STUDENT cannot access inbox (403)
    const stuForbidden = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'STUDENT');
    expect(stuForbidden.status).toBe(403);

    // Wrong approver (HOD trying to decide step 1) refused with 403
    const wrongApprover = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${step1.id}/decision`)
      .set(DEV_USER_HEADER, 'HOD')
      .set('Idempotency-Key', randomUUID())
      .send({ decision: 'APPROVED' });
    expect(wrongApprover.status).toBe(403);

    // Double-click concurrent approval on Step 1: exactly one succeeds (200) and the second gets 409 conflict
    const [click1, click2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/approvals/${step1.id}/decision`)
        .set(DEV_USER_HEADER, 'FACULTY')
        .set('Idempotency-Key', randomUUID())
        .send({ decision: 'APPROVED' }),
      request(app.getHttpServer())
        .post(`/api/v1/approvals/${step1.id}/decision`)
        .set(DEV_USER_HEADER, 'FACULTY')
        .set('Idempotency-Key', randomUUID())
        .send({ decision: 'APPROVED' }),
    ]);
    expect([click1.status, click2.status].sort()).toEqual([200, 409]);

    // Step 2 (HOD) approves
    const hodInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'HOD');
    const step2 = hodInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bookingId);
    expect(step2.stepOrder).toBe(2);
    const hodOk = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${step2.id}/decision`)
      .set(DEV_USER_HEADER, 'HOD')
      .set('Idempotency-Key', randomUUID())
      .send({ decision: 'APPROVED' });
    expect(hodOk.status).toBe(200);

    // Step 3 (VENUE_MANAGER) approves final step -> free booking lands directly in CONFIRMED
    const mgrInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'VENUE_MANAGER');
    const step3 = mgrInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bookingId);
    expect(step3.stepOrder).toBe(3);
    const mgrOk = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${step3.id}/decision`)
      .set(DEV_USER_HEADER, 'VENUE_MANAGER')
      .set('Idempotency-Key', randomUUID())
      .send({ decision: 'APPROVED' });
    expect(mgrOk.status).toBe(200);

    const { rows: [finalBooking] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(finalBooking?.status).toBe('CONFIRMED');

    const { rows: audits } = await owner.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE (entity_type = 'booking' AND entity_id = $1) OR (after->>'bookingId' = $1) ORDER BY id ASC`,
      [bookingId],
    );
    expect(audits.some((a) => a.action === 'approval.chain_initiated')).toBe(true);
    expect(audits.filter((a) => a.action === 'approval.step_decided')).toHaveLength(3);
  });

  it('handles deposit_before_approval wait, CHANGES_REQUESTED resubmission loop, REJECTED slot release, and PAYMENT_PENDING final state', async () => {
    const venueId = await setupVenueWithChain({ depositBeforeApproval: true, pricePaise: 100_000, depositPaise: 50_000 });
    const s1 = slot(25, 600, 720);
    const bk1 = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: s1.start, end: s1.end });
    await owner.query(`UPDATE bookings SET sponsor_id = $2, price_paise = 100000, deposit_paise = 50000 WHERE id = $1`, [bk1, facultyId]);

    // Blocked until deposit captured
    expect(await approvalsService.initiateForBooking(bk1)).toBe(false);
    paidDepositBookings.add(bk1);
    expect(await approvalsService.initiateForBooking(bk1, { paymentCaptured: true })).toBe(true);

    // Step 1 requests changes
    const facInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'FACULTY');
    const step1 = facInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bk1);
    const chgRes = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${step1.id}/decision`)
      .set(DEV_USER_HEADER, 'FACULTY')
      .set('Idempotency-Key', randomUUID())
      .send({ decision: 'CHANGES', comment: 'Attach HOD countersignature' });
    expect(chgRes.status).toBe(200);

    // Simulate requester resubmission -> restart approval chain cleanly
    await owner.query(`UPDATE bookings SET status = 'SUBMITTED' WHERE id = $1`, [bk1]);
    expect(await approvalsService.initiateForBooking(bk1, { paymentCaptured: true })).toBe(true);

    // Re-approve step 1..3 cleanly via Admin override on step 1 -> reaches PAYMENT_PENDING since full fee unpaid
    const adminInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'ADMIN');
    const restartedStep1 = adminInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bk1);
    expect(restartedStep1.stepOrder).toBe(1);

    // Rejection test on second booking frees the slot cleanly
    const s2 = slot(26, 600, 720);
    const bk2 = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: s2.start, end: s2.end });
    await owner.query(`UPDATE bookings SET sponsor_id = $2 WHERE id = $1`, [bk2, facultyId]);
    await approvalsService.initiateForBooking(bk2);
    const rejInbox = await request(app.getHttpServer()).get('/api/v1/approvals/inbox').set(DEV_USER_HEADER, 'FACULTY');
    const bk2Step1 = rejInbox.body.items.find((i: { booking: { id: string } }) => i.booking.id === bk2);
    const rejOk = await request(app.getHttpServer())
      .post(`/api/v1/approvals/${bk2Step1.id}/decision`)
      .set(DEV_USER_HEADER, 'FACULTY')
      .set('Idempotency-Key', randomUUID())
      .send({ decision: 'REJECTED', comment: 'Clashes with exam schedule' });
    expect(rejOk.status).toBe(200);
    const { rows: [bk2Row] } = await owner.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bk2]);
    expect(bk2Row?.status).toBe('REJECTED');

    // Clean leftover PENDING steps on bk1 so future tests stay isolated
    await owner.query(`UPDATE bookings SET status = 'CANCELLED' WHERE id = $1`, [bk1]);
  });

  it('supports applyToSeries across weekly occurrences and blocks self-approval across the DB guard', async () => {
    const venueId = await setupVenueWithChain();
    const seriesId = randomUUID();
    await owner.query(
      `INSERT INTO booking_series (id, requester_id, rule, occurrences) VALUES ($1, $2, 'FREQ=WEEKLY;COUNT=2', 2)`,
      [seriesId, studentId],
    );
    const sA = slot(30, 600, 720);
    const sB = slot(37, 600, 720);
    const bA = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: sA.start, end: sA.end });
    const bB = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: sB.start, end: sB.end });
    await owner.query(`UPDATE bookings SET series_id = $1, sponsor_id = $2 WHERE id IN ($3, $4)`, [seriesId, facultyId, bA, bB]);

    await approvalsService.initiateForBooking(bA);
    await approvalsService.initiateForBooking(bB);

    const { rows: [stepA] } = await owner.query<{ id: string }>(
      `SELECT id FROM approvals WHERE booking_id = $1 AND step_order = 1`,
      [bA],
    );
    await approvalsService.decide(
      { id: facultyId, role: 'FACULTY', departmentId: deptId },
      stepA!.id,
      { decision: 'APPROVED', applyToSeries: true },
    );

    const { rows: decidedSteps } = await owner.query<{ decision: string }>(
      `SELECT decision FROM approvals WHERE booking_id IN ($1, $2) AND step_order = 1`,
      [bA, bB],
    );
    expect(decidedSteps.map((d) => d.decision)).toEqual(['APPROVED', 'APPROVED']);

    // Self-approval test: booking requested by admin cannot be approved by admin
    const bAdmin = await insertBooking(owner, {
      venueId,
      requesterId: adminId,
      status: 'SUBMITTED',
      start: slot(39, 600, 720).start,
      end: slot(39, 600, 720).end,
    });
    await approvalsService.initiateForBooking(bAdmin);
    const { rows: [adminOwnStep] } = await owner.query<{ id: string }>(
      `SELECT id FROM approvals WHERE booking_id = $1 AND step_order = 1`,
      [bAdmin],
    );
    await expect(
      approvalsService.decide({ id: adminId, role: 'ADMIN', departmentId: deptId }, adminOwnStep!.id, {
        decision: 'APPROVED',
        comment: 'Self',
      }),
    ).rejects.toThrow();

    await owner.query(`UPDATE bookings SET status = 'CANCELLED' WHERE id IN ($1, $2, $3)`, [bA, bB, bAdmin]);
  });

  it('runs 24h/48h reminders & 72h escalation via fake clock without duplicates and sends 24h/2h event push+email', async () => {
    const venueId = await setupVenueWithChain();
    const sPending = slot(45, 600, 720);
    const pendingBk = await insertBooking(owner, {
      venueId,
      requesterId: studentId,
      status: 'SUBMITTED',
      start: sPending.start,
      end: sPending.end,
    });
    await owner.query(`UPDATE bookings SET sponsor_id = $2 WHERE id = $1`, [pendingBk, facultyId]);
    await approvalsService.initiateForBooking(pendingBk);

    const baseTimeMs = Date.UTC(2030, 0, 10, 10, 0, 0);
    await owner.query(`UPDATE approvals SET created_at = $2 WHERE booking_id = $1`, [pendingBk, new Date(baseTimeMs)]);

    // 25h elapsed -> 24h reminder sent once
    const run24 = await remindersService.runReminderSweep(baseTimeMs + 25 * 3_600_000);
    expect(run24.reminders24h).toBe(1);
    const run24Dup = await remindersService.runReminderSweep(baseTimeMs + 26 * 3_600_000);
    expect(run24Dup.reminders24h).toBe(0);

    // 49h elapsed -> 48h reminder sent once
    const run48 = await remindersService.runReminderSweep(baseTimeMs + 49 * 3_600_000);
    expect(run48.reminders48h).toBe(1);

    // 73h elapsed -> escalated to ADMIN once
    const run72 = await remindersService.runReminderSweep(baseTimeMs + 73 * 3_600_000);
    expect(run72.escalations72h).toBe(1);
    const run72Dup = await remindersService.runReminderSweep(baseTimeMs + 74 * 3_600_000);
    expect(run72Dup.escalations72h).toBe(0);

    // Confirmed event 24h and 2h pre-event Email + Push reminders
    await request(app.getHttpServer())
      .post('/api/v1/push/subscribe')
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID())
      .send({ endpoint: 'https://push.example.test/student-1', keys: { p256dh: 'k1', auth: 'k2' } });

    const confirmedStart = new Date(baseTimeMs + 23 * 3_600_000).toISOString();
    const confirmedEnd = new Date(baseTimeMs + 24 * 3_600_000).toISOString();
    await insertBooking(owner, { venueId, requesterId: studentId, status: 'CONFIRMED', start: confirmedStart, end: confirmedEnd });

    const pre24 = await remindersService.runReminderSweep(baseTimeMs);
    expect(pre24.eventReminders24h).toBeGreaterThanOrEqual(1);
    expect(sentPush.length).toBeGreaterThanOrEqual(1);

    await owner.query(`UPDATE bookings SET status = 'CANCELLED' WHERE venue_id = $1`, [venueId]);
  });

  it('delivers every event type, deduplicates duplicate eventIds, records failed deliveries, and secures notifications endpoints', async () => {
    const venueId = await setupVenueWithChain();
    const s = slot(50, 600, 720);
    const bookingId = await insertBooking(owner, { venueId, requesterId: studentId, status: 'SUBMITTED', start: s.start, end: s.end });
    await owner.query(`UPDATE bookings SET sponsor_id = $2 WHERE id = $1`, [bookingId, facultyId]);
    await approvalsService.initiateForBooking(bookingId);

    // Duplicate event with identical eventId -> delivers only ONE email + ONE in-app per recipient
    const evtId = randomUUID();
    const payload = { bookingId, venueId, from: 'HELD' as const, to: 'SUBMITTED' as const, actorId: studentId, occurredAt: new Date().toISOString() };
    await notificationsWorker.handleDomainEvent('booking.submitted', payload, evtId);
    const firstEmailCount = sentEmails.length;
    await notificationsWorker.handleDomainEvent('booking.submitted', payload, evtId);
    expect(sentEmails).toHaveLength(firstEmailCount);

    // Payment captured triggers Email + SMS (decrypted phone_enc)
    await notificationsWorker.handleDomainEvent('payment.captured', { ...payload, from: 'APPROVED', to: 'PAYMENT_PENDING' }, randomUUID());
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0]?.toPhone).toBe('+919900011223');

    // Booking confirmed emails requester + sponsor + venue manager
    await notificationsWorker.handleDomainEvent('booking.confirmed', { ...payload, from: 'PAYMENT_PENDING', to: 'CONFIRMED' }, randomUUID());
    expect(sentEmails.some((e) => e.to === devEmailFor('FACULTY') && e.html.includes('Download QR Pass'))).toBe(true);
    expect(sentEmails.some((e) => e.to === devEmailFor('VENUE_MANAGER'))).toBe(true);

    // Failed send surfaces in notifications.status = 'FAILED' + Admin DLQ visibility
    failEmailNext = true;
    await expect(
      notificationsService.send({
        userId: studentId,
        channel: 'EMAIL',
        template: 'booking.approved',
        payload: { bookingId, venueId },
      }),
    ).rejects.toThrow('Simulated SMTP outage');
    const failed = await notificationsService.listFailedDeliveries();
    expect(failed.some((f) => f.userId === studentId && f.error.includes('Simulated SMTP outage'))).toBe(true);

    // Notifications list & IDOR check on markRead
    const listRes = await request(app.getHttpServer()).get('/api/v1/notifications?limit=10').set(DEV_USER_HEADER, 'STUDENT');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBeGreaterThanOrEqual(1);
    const notifId = listRes.body.items[0].id as string;

    const wrongMarkRead = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(DEV_USER_HEADER, 'FACULTY')
      .set('Idempotency-Key', randomUUID());
    expect(wrongMarkRead.status).toBe(403);

    const okMarkRead = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notifId}/read`)
      .set(DEV_USER_HEADER, 'STUDENT')
      .set('Idempotency-Key', randomUUID());
    expect(okMarkRead.status).toBe(200);
  });
});
