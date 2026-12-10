import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  BookingStatus,
  PaymentKind,
  PaymentStatus,
  PaymentStatusReader,
} from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { assertOwnership, isAdmin } from '../../common/auth';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db, RedisService } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { BookingStateMachine } from '../booking-state/booking-state-machine';
import {
  DEFAULT_CANCELLATION_POLICY,
  computeCancellationRefund,
  verifyRazorpayCheckoutSignature,
  type CancellationPolicyConfig,
  type RefundPreviewResult,
} from './payment-rules';
import { RAZORPAY_GATEWAY, type RazorpayGateway } from './razorpay.gateway';

interface BookingPayRow {
  id: string;
  reference: string;
  venue_id: string;
  requester_id: string;
  status: BookingStatus;
  price_paise: string;
  deposit_paise: string;
  deposit_before_approval: boolean;
  start_iso: string;
}

interface PaymentDbRow {
  id: string;
  booking_id: string;
  kind: PaymentKind;
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  amount_paise: string;
  currency: string;
  status: PaymentStatus;
  method: string | null;
}

@Injectable()
export class PaymentsService implements PaymentStatusReader {
  private readonly log = new Logger('Payments');

  constructor(
    private readonly db: Db,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly stateMachine: BookingStateMachine,
    @Inject(RAZORPAY_GATEWAY) private readonly gateway: RazorpayGateway,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async forBooking(bookingId: string) {
    const { rows } = await this.db.query<{ kind: PaymentKind; status: PaymentStatus; amount_paise: string }>(
      `SELECT kind, status, amount_paise::text AS amount_paise FROM payments WHERE booking_id = $1`,
      [bookingId],
    );
    return rows.map((r) => ({ kind: r.kind, status: r.status, amountPaise: Number(r.amount_paise) }));
  }

  private async checkUserPaymentRateLimit(userId: string, action: string, maxPerMin = 10): Promise<void> {
    try {
      const key = `rl:pay:${action}:${userId}`;
      const res = await this.redis.client.multi().incr(key).expire(key, 60, 'NX').exec();
      const count = Number(res?.[0]?.[1] ?? 0);
      if (count > maxPerMin) {
        throw new ApiException('RATE_LIMITED', 'Too many payment requests. Try again shortly.');
      }
    } catch (err) {
      if (err instanceof ApiException) throw err;
    }
  }

  async createOrder(
    actor: Principal,
    body: { bookingId: string; kind: PaymentKind },
    ctx: RequestContext = {},
  ) {
    await this.checkUserPaymentRateLimit(actor.id, 'order', 10);

    const prep = await this.db.tx(async (tx) => {
      const { rows: bRows } = await tx.query<BookingPayRow>(
        `SELECT b.id, b.reference, b.venue_id, b.requester_id, b.status,
                b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise,
                v.deposit_before_approval,
                to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso
           FROM bookings b
           JOIN venues v ON v.id = b.venue_id
          WHERE b.id = $1
          FOR UPDATE OF b`,
        [body.bookingId],
      );
      const booking = bRows[0];
      if (!booking) throw new ApiException('NOT_FOUND', 'Booking not found');
      assertOwnership(actor, [booking.requester_id]);

      const canPayFee = booking.status === 'PAYMENT_PENDING';
      const canPayDeposit =
        booking.status === 'PAYMENT_PENDING' ||
        (body.kind === 'DEPOSIT' && booking.status === 'SUBMITTED' && booking.deposit_before_approval);

      if ((body.kind === 'FEE' && !canPayFee) || (body.kind === 'DEPOSIT' && !canPayDeposit)) {
        throw new ApiException(
          'INVALID_STATE_TRANSITION',
          `Cannot initiate ${body.kind.toLowerCase()} payment while booking is ${booking.status}.`,
        );
      }

      const { rows: existing } = await tx.query<PaymentDbRow>(
        `SELECT id, booking_id, kind, razorpay_order_id, razorpay_payment_id, amount_paise::text AS amount_paise, currency, status, method
           FROM payments
          WHERE booking_id = $1 AND kind = $2::payment_kind
          ORDER BY created_at DESC
          FOR UPDATE`,
        [booking.id, body.kind],
      );

      // Refuse reopening checkout once an order is already AUTHORIZED (awaiting webhook/reconciliation)
      const authorized = existing.find((p) => p.status === 'AUTHORIZED');
      if (authorized) {
        throw new ApiException(
          'INVALID_STATE_TRANSITION',
          'Payment was already authorized and is awaiting confirmation.',
        );
      }

      // Never create duplicate open orders
      const reusable = existing.find((p) => p.status === 'CREATED');
      if (reusable) {
        return {
          reuseOrder: {
            orderId: reusable.razorpay_order_id,
            amountPaise: Number(reusable.amount_paise),
            currency: 'INR' as const,
            keyId: this.gateway.getPublicKeyId(),
          },
        };
      }

      const alreadyPaid = existing
        .filter((p) => p.status === 'CAPTURED')
        .reduce((sum, p) => sum + Number(p.amount_paise), 0);

      const targetAmount =
        body.kind === 'DEPOSIT' ? Number(booking.deposit_paise) : Number(booking.price_paise);
      const amountDue = Math.max(0, targetAmount - alreadyPaid);

      if (amountDue <= 0) {
        throw new ApiException('INVALID_STATE_TRANSITION', `${body.kind} is already settled.`);
      }

      return { booking, amountDue };
    });

    if ('reuseOrder' in prep && prep.reuseOrder) {
      try {
        const gwPayments = await this.gateway.fetchOrderPayments(prep.reuseOrder.orderId);
        if (gwPayments.some((p) => p.status === 'captured' || p.status === 'authorized')) {
          throw new ApiException(
            'INVALID_STATE_TRANSITION',
            'Payment was already captured by Razorpay and is awaiting server confirmation.',
          );
        }
      } catch (err) {
        if (err instanceof ApiException) throw err;
      }
      return prep.reuseOrder;
    }

    const order = await this.gateway.createOrder({
      amountPaise: prep.amountDue,
      receipt: prep.booking.reference,
      notes: { bookingId: prep.booking.id, kind: body.kind },
    });

    await this.db.tx(async (tx) => {
      const { rows: ins } = await tx.query<{ id: string }>(
        `INSERT INTO payments (booking_id, kind, razorpay_order_id, amount_paise, currency, status)
         VALUES ($1, $2::payment_kind, $3, $4, 'INR', 'CREATED')
         ON CONFLICT (razorpay_order_id) DO NOTHING
         RETURNING id`,
        [prep.booking.id, body.kind, order.id, order.amountPaise],
      );
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'payment.order_created',
          entityType: 'payment',
          entityId: ins[0]?.id ?? order.id,
          after: { bookingId: prep.booking.id, kind: body.kind, orderId: order.id, amountPaise: order.amountPaise },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
        tx,
      );
    });

    return {
      orderId: order.id,
      amountPaise: order.amountPaise,
      currency: 'INR' as const,
      keyId: this.gateway.getPublicKeyId(),
    };
  }

  /**
   * Constant-time HMAC SHA256 checkout verification. Moves CREATED -> AUTHORIZED ("processing")
   * and NEVER confirms the booking directly (webhooks/reconciliation are the source of truth).
   */
  async verifyCheckout(
    actor: Principal,
    body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
    ctx: RequestContext = {},
  ): Promise<{ status: PaymentStatus; bookingStatus: BookingStatus }> {
    await this.checkUserPaymentRateLimit(actor.id, 'verify', 15);

    const keySecret = this.env.RAZORPAY_KEY_SECRET.trim();
    if (!keySecret) {
      throw new ApiException('INTERNAL', 'RAZORPAY_KEY_SECRET is not configured.');
    }

    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<PaymentDbRow & { requester_id: string; booking_status: BookingStatus }>(
        `SELECT p.id, p.booking_id, p.kind, p.razorpay_order_id, p.razorpay_payment_id,
                p.amount_paise::text AS amount_paise, p.currency, p.status, p.method,
                b.requester_id, b.status AS booking_status
           FROM payments p
           JOIN bookings b ON b.id = p.booking_id
          WHERE p.razorpay_order_id = $1
          FOR UPDATE OF p`,
        [body.razorpayOrderId],
      );
      const payment = rows[0];
      if (!payment) throw new ApiException('NOT_FOUND', 'Payment order not found');
      assertOwnership(actor, [payment.requester_id]);

      const valid = verifyRazorpayCheckoutSignature({
        orderId: body.razorpayOrderId,
        paymentId: body.razorpayPaymentId,
        signature: body.razorpaySignature,
        keySecret,
      });

      if (!valid) {
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'payment.verify_failed',
            entityType: 'payment',
            entityId: payment.id,
            after: { bookingId: payment.booking_id, reason: 'Invalid checkout signature' },
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
          tx,
        );
        throw new ApiException('FORBIDDEN', 'Invalid payment verification signature.');
      }

      const canAuthorize = payment.status === 'CREATED' || payment.status === 'FAILED';
      const nextStatus: PaymentStatus = canAuthorize ? 'AUTHORIZED' : payment.status;
      if (canAuthorize) {
        await tx.query(
          `UPDATE payments
              SET status = 'AUTHORIZED',
                  razorpay_payment_id = $2
            WHERE id = $1`,
          [payment.id, body.razorpayPaymentId],
        );
      }

      await this.audit.record(
        {
          actorId: actor.id,
          action: 'payment.checkout_verified',
          entityType: 'payment',
          entityId: payment.id,
          after: { bookingId: payment.booking_id, status: nextStatus },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
        tx,
      );

      return { status: nextStatus, bookingStatus: payment.booking_status };
    });
  }

  private async loadCancellationPolicy(): Promise<CancellationPolicyConfig> {
    try {
      const { rows } = await this.db.query<{ value: unknown }>(
        `SELECT value FROM system_settings WHERE key = 'payments.cancellation_policy'`,
      );
      const v = rows[0]?.value as Partial<CancellationPolicyConfig> | undefined;
      if (v && typeof v === 'object') {
        return {
          fullRefundHours: typeof v.fullRefundHours === 'number' ? v.fullRefundHours : DEFAULT_CANCELLATION_POLICY.fullRefundHours,
          partialRefundHours: typeof v.partialRefundHours === 'number' ? v.partialRefundHours : DEFAULT_CANCELLATION_POLICY.partialRefundHours,
          partialRefundPercent: typeof v.partialRefundPercent === 'number' ? v.partialRefundPercent : DEFAULT_CANCELLATION_POLICY.partialRefundPercent,
        };
      }
    } catch {
      // Fallback to default [CONFIRM] policy
    }
    return DEFAULT_CANCELLATION_POLICY;
  }

  async previewCancellation(actor: Principal, bookingId: string, nowMs = Date.now()): Promise<RefundPreviewResult> {
    const policy = await this.loadCancellationPolicy();
    const { rows: bRows } = await this.db.query<BookingPayRow>(
      `SELECT b.id, b.reference, b.venue_id, b.requester_id, b.status,
              b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise,
              v.deposit_before_approval,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
        WHERE b.id = $1`,
      [bookingId],
    );
    const booking = bRows[0];
    if (!booking) throw new ApiException('NOT_FOUND', 'Booking not found');
    assertOwnership(actor, [booking.requester_id]);

    const sums = await this.capturedAndRefundedByKind(this.db, bookingId);
    return computeCancellationRefund(
      {
        bookingStatus: booking.status,
        startIso: booking.start_iso,
        feeCapturedPaise: sums.feeCaptured,
        feeRefundedPaise: sums.feeRefunded,
        depositCapturedPaise: sums.depositCaptured,
        depositRefundedPaise: sums.depositRefunded,
        policy,
      },
      nowMs,
    );
  }

  async cancelBooking(
    actor: Principal,
    bookingId: string,
    reason: string,
    ctx: RequestContext = {},
    nowMs = Date.now(),
  ): Promise<{ refundPaise: number; depositRefundPaise: number }> {
    const policy = await this.loadCancellationPolicy();

    const pendingGatewayRefunds = await this.db.tx(async (tx) => {
      const { rows: bRows } = await tx.query<BookingPayRow>(
        `SELECT b.id, b.reference, b.venue_id, b.requester_id, b.status,
                b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise,
                v.deposit_before_approval,
                to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso
           FROM bookings b
           JOIN venues v ON v.id = b.venue_id
          WHERE b.id = $1
          FOR UPDATE OF b`,
        [bookingId],
      );
      const booking = bRows[0];
      if (!booking) throw new ApiException('NOT_FOUND', 'Booking not found');
      assertOwnership(actor, [booking.requester_id]);

      if (booking.status === 'CANCELLED') {
        throw new ApiException('INVALID_STATE_TRANSITION', 'Booking is already cancelled.');
      }

      const sums = await this.capturedAndRefundedByKind(tx, bookingId);
      const preview = computeCancellationRefund(
        {
          bookingStatus: booking.status,
          startIso: booking.start_iso,
          feeCapturedPaise: sums.feeCaptured,
          feeRefundedPaise: sums.feeRefunded,
          depositCapturedPaise: sums.depositCaptured,
          depositRefundedPaise: sums.depositRefunded,
          policy,
        },
        nowMs,
      );

      if (!preview.allowed) {
        throw new ApiException('INVALID_STATE_TRANSITION', preview.policyNote);
      }

      await this.stateMachine.transition(tx, {
        bookingId,
        to: 'CANCELLED',
        actorId: actor.id,
        reason,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });

      const refundJobs: Array<{
        refundRowId: string;
        paymentId: string;
        razorpayPaymentId: string;
        amountPaise: number;
      }> = [];

      const queueRefundForKind = async (kind: PaymentKind, targetAmount: number) => {
        if (targetAmount <= 0) return;
        const { rows: pRows } = await tx.query<{
          id: string;
          razorpay_payment_id: string | null;
          amount_paise: string;
          refunded: string;
        }>(
          `SELECT p.id, p.razorpay_payment_id, p.amount_paise::text AS amount_paise,
                  COALESCE((SELECT sum(r.amount_paise) FROM refunds r WHERE r.payment_id = p.id AND r.status != 'FAILED'), 0)::text AS refunded
             FROM payments p
            WHERE p.booking_id = $1 AND p.kind = $2::payment_kind AND p.status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
            ORDER BY p.created_at ASC
            FOR UPDATE OF p`,
          [bookingId, kind],
        );

        let left = targetAmount;
        for (const p of pRows) {
          if (left <= 0) break;
          const avail = Math.max(0, Number(p.amount_paise) - Number(p.refunded));
          const take = Math.min(avail, left);
          if (take <= 0) continue;
          left -= take;

          const { rows: rIns } = await tx.query<{ id: string }>(
            `INSERT INTO refunds (payment_id, amount_paise, reason, status)
             VALUES ($1, $2, $3, 'PENDING')
             RETURNING id`,
            [p.id, take, reason],
          );

          const fullyRefunded = Number(p.refunded) + take >= Number(p.amount_paise);
          await tx.query(`UPDATE payments SET status = $2::payment_status WHERE id = $1`, [
            p.id,
            fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          ]);

          if (p.razorpay_payment_id) {
            refundJobs.push({
              refundRowId: rIns[0]!.id,
              paymentId: p.id,
              razorpayPaymentId: p.razorpay_payment_id,
              amountPaise: take,
            });
          }
        }
      };

      await queueRefundForKind('FEE', preview.refundPaise);
      await queueRefundForKind('DEPOSIT', preview.depositRefundPaise);

      await this.audit.record(
        {
          actorId: actor.id,
          action: 'booking.cancelled_with_refund_policy',
          entityType: 'booking',
          entityId: bookingId,
          after: {
            reason,
            feeRefundPaise: preview.refundPaise,
            depositRefundPaise: preview.depositRefundPaise,
          },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
        tx,
      );

      return {
        refundJobs,
        refundPaise: preview.refundPaise,
        depositRefundPaise: preview.depositRefundPaise,
      };
    });

    for (const job of pendingGatewayRefunds.refundJobs) {
      await this.executeGatewayRefund(job.refundRowId, job.razorpayPaymentId, job.amountPaise, reason);
    }

    return {
      refundPaise: pendingGatewayRefunds.refundPaise,
      depositRefundPaise: pendingGatewayRefunds.depositRefundPaise,
    };
  }

  async createAdminRefund(
    actor: Principal,
    body: { paymentId: string; amountPaise: number; reason: string },
    ctx: RequestContext = {},
  ): Promise<{ id: string; status: 'PENDING' | 'PROCESSED' | 'FAILED' }> {
    const prep = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        booking_id: string;
        razorpay_payment_id: string | null;
        amount_paise: string;
        status: PaymentStatus;
        already_refunded: string;
      }>(
        `SELECT p.id, p.booking_id, p.razorpay_payment_id, p.amount_paise::text AS amount_paise, p.status,
                COALESCE((SELECT sum(r.amount_paise) FROM refunds r WHERE r.payment_id = p.id AND r.status != 'FAILED'), 0)::text AS already_refunded
           FROM payments p
          WHERE p.id = $1
          FOR UPDATE OF p`,
        [body.paymentId],
      );
      const p = rows[0];
      if (!p) throw new ApiException('NOT_FOUND', 'Payment not found');
      if (p.status !== 'CAPTURED' && p.status !== 'PARTIALLY_REFUNDED') {
        throw new ApiException('INVALID_STATE_TRANSITION', 'Only captured payments can be refunded.');
      }

      const refundable = Number(p.amount_paise) - Number(p.already_refunded);
      if (body.amountPaise > refundable) {
        throw new ApiException(
          'VALIDATION_FAILED',
          `Refund exceeds remaining refundable balance (${refundable} paise).`,
          [{ path: 'body.amountPaise', message: 'Exceeds captured balance' }],
        );
      }

      const { rows: ins } = await tx.query<{ id: string }>(
        `INSERT INTO refunds (payment_id, amount_paise, reason, status)
         VALUES ($1, $2, $3, 'PENDING')
         RETURNING id`,
        [p.id, body.amountPaise, body.reason],
      );
      const refundId = ins[0]!.id;

      const nextStatus: PaymentStatus =
        Number(p.already_refunded) + body.amountPaise >= Number(p.amount_paise)
          ? 'REFUNDED'
          : 'PARTIALLY_REFUNDED';
      await tx.query(`UPDATE payments SET status = $2::payment_status WHERE id = $1`, [p.id, nextStatus]);

      await this.audit.record(
        {
          actorId: actor.id,
          action: 'refund.initiated',
          entityType: 'refund',
          entityId: refundId,
          after: { paymentId: p.id, bookingId: p.booking_id, amountPaise: body.amountPaise, reason: body.reason },
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
        tx,
      );

      return { refundId, razorpayPaymentId: p.razorpay_payment_id };
    });

    if (!prep.razorpayPaymentId) {
      return { id: prep.refundId, status: 'PENDING' };
    }
    const status = await this.executeGatewayRefund(
      prep.refundId,
      prep.razorpayPaymentId,
      body.amountPaise,
      body.reason,
    );
    return { id: prep.refundId, status };
  }

  async markNoShow(
    actor: Principal,
    bookingId: string,
    note?: string,
    ctx: RequestContext = {},
  ): Promise<void> {
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ id: string; venue_id: string; status: BookingStatus }>(
        `SELECT id, venue_id, status FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId],
      );
      const b = rows[0];
      if (!b) throw new ApiException('NOT_FOUND', 'Booking not found');

      if (!isAdmin(actor)) {
        const { rows: mgr } = await tx.query(
          `SELECT 1 FROM venue_managers WHERE venue_id = $1 AND user_id = $2`,
          [b.venue_id, actor.id],
        );
        if (mgr.length === 0) {
          throw new ApiException('FORBIDDEN', 'Only assigned venue managers or admins can mark no-show.');
        }
      }

      if (b.status !== 'CONFIRMED') {
        throw new ApiException('INVALID_STATE_TRANSITION', 'Only confirmed bookings can be marked as no-show.');
      }

      await this.stateMachine.transition(tx, {
        bookingId,
        to: 'NO_SHOW',
        actorId: actor.id,
        reason: note?.trim() || 'Marked no-show by venue manager',
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });
    });
  }

  /** Used internally by Webhooks and Reconciliation when a refund is created. */
  async executeGatewayRefund(
    refundRowId: string,
    razorpayPaymentId: string,
    amountPaise: number,
    reason: string,
  ): Promise<'PENDING' | 'PROCESSED' | 'FAILED'> {
    try {
      const res = await this.gateway.createRefund({
        paymentId: razorpayPaymentId,
        amountPaise,
        reason,
      });
      const mapped = res.status === 'processed' ? 'PROCESSED' : res.status === 'failed' ? 'FAILED' : 'PENDING';
      await this.db.query(
        `UPDATE refunds
            SET razorpay_refund_id = COALESCE(razorpay_refund_id, $2),
                status = $3::refund_status
          WHERE id = $1`,
        [refundRowId, res.id, mapped],
      );
      return mapped;
    } catch (err) {
      this.log.warn(`Gateway refund error id=${refundRowId}: ${String(err)}`);
      return 'PENDING';
    }
  }

  private async capturedAndRefundedByKind(
    exec: { query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> },
    bookingId: string,
  ) {
    const { rows } = await exec.query<{ kind: PaymentKind; captured: string; refunded: string }>(
      `SELECT p.kind,
              COALESCE(sum(p.amount_paise) FILTER (WHERE p.status IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')), 0)::text AS captured,
              COALESCE((
                SELECT sum(r.amount_paise)
                  FROM refunds r
                  JOIN payments p2 ON p2.id = r.payment_id
                 WHERE p2.booking_id = $1 AND p2.kind = p.kind AND r.status != 'FAILED'
              ), 0)::text AS refunded
         FROM payments p
        WHERE p.booking_id = $1
        GROUP BY p.kind`,
      [bookingId],
    );
    let feeCaptured = 0;
    let feeRefunded = 0;
    let depositCaptured = 0;
    let depositRefunded = 0;
    for (const r of rows) {
      if (r.kind === 'FEE') {
        feeCaptured = Number(r.captured);
        feeRefunded = Number(r.refunded);
      } else if (r.kind === 'DEPOSIT') {
        depositCaptured = Number(r.captured);
        depositRefunded = Number(r.refunded);
      }
    }
    return { feeCaptured, feeRefunded, depositCaptured, depositRefunded };
  }
}
