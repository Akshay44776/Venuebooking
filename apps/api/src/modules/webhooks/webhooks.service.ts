import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  NOTIFICATION_SERVICE,
  type BookingStatus,
  type NotificationService,
  type PaymentKind,
  type PaymentStatus,
} from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import { BookingStateMachine, type SqlExecutor } from '../booking-state/booking-state-machine';
import { verifyRazorpayWebhookSignature } from '../payments/payment-rules';
import { PaymentsService } from '../payments/payments.service';

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        method?: string;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
        status?: string;
      };
    };
  };
}

interface LockedPaymentForWebhook {
  id: string;
  booking_id: string;
  venue_id: string;
  kind: PaymentKind;
  amount_paise: string;
  currency: string;
  status: PaymentStatus;
  booking_status: BookingStatus;
  price_paise: string;
  deposit_paise: string;
}

@Injectable()
export class WebhooksService {
  private readonly log = new Logger('Webhooks');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly stateMachine: BookingStateMachine,
    private readonly payments: PaymentsService,
    @Inject(NOTIFICATION_SERVICE) private readonly notifications: NotificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async handleRazorpayWebhook(input: {
    rawBody: Buffer | undefined;
    signature: string | undefined;
    eventId: string | undefined;
    parsedBody: RazorpayWebhookPayload;
  }): Promise<{ ok: true }> {
    const secret = this.env.RAZORPAY_WEBHOOK_SECRET.trim();
    if (!secret) {
      throw new ApiException('INTERNAL', 'RAZORPAY_WEBHOOK_SECRET is not configured.');
    }

    const raw = input.rawBody && input.rawBody.length > 0 ? input.rawBody : Buffer.from(JSON.stringify(input.parsedBody), 'utf8');
    if (
      !verifyRazorpayWebhookSignature({
        rawBody: raw,
        signature: input.signature ?? '',
        webhookSecret: secret,
      })
    ) {
      throw new ApiException('FORBIDDEN', 'Invalid webhook signature.');
    }

    const eventType = String(input.parsedBody?.event ?? '').trim();
    const resolvedEventId =
      (input.eventId ?? '').trim() || `hash:${createHash('sha256').update(raw).digest('hex')}`;

    const outcome = await this.db.tx(async (tx) => {
      const { rows: inserted } = await tx.query<{ id: string }>(
        `INSERT INTO webhook_events (provider, event_id, payload, status)
         VALUES ('razorpay', $1, $2::jsonb, 'RECEIVED')
         ON CONFLICT (event_id) DO NOTHING
         RETURNING id`,
        [resolvedEventId, JSON.stringify(input.parsedBody)],
      );
      if (inserted.length === 0) {
        return { duplicate: true as const };
      }
      const webhookRowId = inserted[0]!.id;

      let postCommitRefund: {
        refundRowId: string;
        razorpayPaymentId: string;
        amountPaise: number;
        bookingId: string;
        venueId: string;
      } | null = null;

      if (eventType === 'payment.captured') {
        const entity = input.parsedBody?.payload?.payment?.entity;
        if (entity?.order_id && entity?.id) {
          postCommitRefund = await this.applyCapturedPaymentInTx(tx, {
            orderId: entity.order_id,
            razorpayPaymentId: entity.id,
            amountPaise: Number(entity.amount ?? 0),
            currency: String(entity.currency ?? 'INR'),
            method: entity.method ?? null,
          });
        }
      } else if (eventType === 'payment.failed') {
        const entity = input.parsedBody?.payload?.payment?.entity;
        if (entity?.order_id) {
          await this.applyFailedPaymentInTx(tx, {
            orderId: entity.order_id,
            razorpayPaymentId: entity.id ?? null,
          });
        }
      } else if (eventType === 'refund.processed') {
        const entity = input.parsedBody?.payload?.refund?.entity;
        if (entity?.id && entity?.payment_id) {
          await this.applyRefundProcessedInTx(tx, {
            razorpayRefundId: entity.id,
            razorpayPaymentId: entity.payment_id,
            amountPaise: Number(entity.amount ?? 0),
          });
        }
      } else {
        await tx.query(`UPDATE webhook_events SET status = 'IGNORED', processed_at = now() WHERE id = $1`, [
          webhookRowId,
        ]);
        return { duplicate: false as const, postCommitRefund: null };
      }

      await tx.query(`UPDATE webhook_events SET status = 'PROCESSED', processed_at = now() WHERE id = $1`, [
        webhookRowId,
      ]);

      return { duplicate: false as const, postCommitRefund };
    });

    if (outcome.duplicate) {
      this.log.debug(`Ignored duplicate webhook eventId=${resolvedEventId}`);
      return { ok: true };
    }

    if (outcome.postCommitRefund) {
      const r = outcome.postCommitRefund;
      await this.payments.executeGatewayRefund(
        r.refundRowId,
        r.razorpayPaymentId,
        r.amountPaise,
        'Automatic refund for late capture on expired/cancelled booking',
      );
      await this.flagAdminsLateCapture(r.bookingId, r.venueId, r.amountPaise);
    }

    return { ok: true };
  }

  /**
   * Shared transactional handler reused by both WebhooksService and 15-minute ReconciliationService.
   */
  async applyCapturedPaymentInTx(
    tx: SqlExecutor,
    input: {
      orderId: string;
      razorpayPaymentId: string;
      amountPaise: number;
      currency: string;
      method: string | null;
    },
  ): Promise<{
    refundRowId: string;
    razorpayPaymentId: string;
    amountPaise: number;
    bookingId: string;
    venueId: string;
  } | null> {
    const { rows } = await tx.query<LockedPaymentForWebhook>(
      `SELECT p.id, p.booking_id, b.venue_id, p.kind, p.amount_paise::text AS amount_paise, p.currency, p.status,
              b.status AS booking_status, b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
        WHERE p.razorpay_order_id = $1
        FOR UPDATE OF p, b`,
      [input.orderId],
    );
    const payment = rows[0];
    if (!payment) return null;

    // Out-of-order guard: never re-capture refunded/settled payment
    if (payment.status === 'CAPTURED' || payment.status === 'PARTIALLY_REFUNDED' || payment.status === 'REFUNDED') {
      return null;
    }

    const expectedAmount = Number(payment.amount_paise);
    if (input.amountPaise !== expectedAmount || input.currency.toUpperCase() !== payment.currency.toUpperCase()) {
      await this.audit.record(
        {
          actorId: null,
          action: 'payment.amount_currency_mismatch',
          entityType: 'payment',
          entityId: payment.id,
          after: {
            bookingId: payment.booking_id,
            expectedAmount,
            actualAmount: input.amountPaise,
            expectedCurrency: payment.currency,
            actualCurrency: input.currency,
          },
        },
        tx,
      );
      throw new ApiException('VALIDATION_FAILED', 'Captured payment amount or currency does not match order.');
    }

    await tx.query(
      `UPDATE payments
          SET status = 'CAPTURED',
              razorpay_payment_id = $2,
              method = COALESCE($3, method),
              captured_at = COALESCE(captured_at, now())
        WHERE id = $1`,
      [payment.id, input.razorpayPaymentId, input.method],
    );

    await this.audit.record(
      {
        actorId: null,
        action: 'payment.captured',
        entityType: 'payment',
        entityId: payment.id,
        before: { status: payment.status },
        after: {
          bookingId: payment.booking_id,
          kind: payment.kind,
          amountPaise: expectedAmount,
          method: input.method,
        },
      },
      tx,
    );

    await tx.query(`INSERT INTO outbox_events (type, payload) VALUES ('payment.captured', $1::jsonb)`, [
      JSON.stringify({
        bookingId: payment.booking_id,
        venueId: payment.venue_id,
        from: payment.booking_status,
        to: payment.booking_status,
        actorId: null,
        occurredAt: new Date().toISOString(),
      }),
    ]);

    // Late payment after expiry/cancellation -> auto-refund + flag admin
    if (payment.booking_status === 'EXPIRED' || payment.booking_status === 'CANCELLED') {
      const { rows: rIns } = await tx.query<{ id: string }>(
        `INSERT INTO refunds (payment_id, amount_paise, reason, status)
         VALUES ($1, $2, $3, 'PENDING')
         RETURNING id`,
        [payment.id, expectedAmount, `Late payment captured on ${payment.booking_status} booking`],
      );
      await tx.query(`UPDATE payments SET status = 'REFUNDED' WHERE id = $1`, [payment.id]);
      await this.audit.record(
        {
          actorId: null,
          action: 'payment.late_capture_auto_refund',
          entityType: 'booking',
          entityId: payment.booking_id,
          after: {
            paymentId: payment.id,
            refundId: rIns[0]!.id,
            amountPaise: expectedAmount,
            bookingStatus: payment.booking_status,
          },
        },
        tx,
      );
      return {
        refundRowId: rIns[0]!.id,
        razorpayPaymentId: input.razorpayPaymentId,
        amountPaise: expectedAmount,
        bookingId: payment.booking_id,
        venueId: payment.venue_id,
      };
    }

    // Move PAYMENT_PENDING -> CONFIRMED once all due fee & deposit payments are captured
    if (payment.booking_status === 'PAYMENT_PENDING') {
      const { rows: totals } = await tx.query<{ kind: PaymentKind; paid: string }>(
        `SELECT kind, COALESCE(sum(amount_paise), 0)::text AS paid
           FROM payments
          WHERE booking_id = $1 AND status = 'CAPTURED'
          GROUP BY kind`,
        [payment.booking_id],
      );
      let feePaid = 0;
      let depPaid = 0;
      for (const t of totals) {
        if (t.kind === 'FEE') feePaid = Number(t.paid);
        if (t.kind === 'DEPOSIT') depPaid = Number(t.paid);
      }

      if (feePaid >= Number(payment.price_paise) && depPaid >= Number(payment.deposit_paise)) {
        await this.stateMachine.transition(tx, {
          bookingId: payment.booking_id,
          to: 'CONFIRMED',
          actorId: null,
          reason: 'All required fees and deposits captured',
        });
      }
    }

    return null;
  }

  async applyFailedPaymentInTx(
    tx: SqlExecutor,
    input: { orderId: string; razorpayPaymentId: string | null },
  ): Promise<void> {
    const { rows } = await tx.query<LockedPaymentForWebhook>(
      `SELECT p.id, p.booking_id, b.venue_id, p.kind, p.amount_paise::text AS amount_paise, p.currency, p.status,
              b.status AS booking_status, b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
        WHERE p.razorpay_order_id = $1
        FOR UPDATE OF p`,
      [input.orderId],
    );
    const payment = rows[0];
    // Out-of-order guard: failed event arriving after captured does NOT overwrite captured payment
    if (!payment || payment.status === 'CAPTURED' || payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') {
      return;
    }

    await tx.query(
      `UPDATE payments
          SET status = 'FAILED',
              razorpay_payment_id = COALESCE(razorpay_payment_id, $2)
        WHERE id = $1`,
      [payment.id, input.razorpayPaymentId],
    );
    await this.audit.record(
      {
        actorId: null,
        action: 'payment.failed',
        entityType: 'payment',
        entityId: payment.id,
        after: { bookingId: payment.booking_id, orderId: input.orderId },
      },
      tx,
    );
    await tx.query(`INSERT INTO outbox_events (type, payload) VALUES ('payment.failed', $1::jsonb)`, [
      JSON.stringify({
        bookingId: payment.booking_id,
        venueId: payment.venue_id,
        from: payment.booking_status,
        to: payment.booking_status,
        actorId: null,
        occurredAt: new Date().toISOString(),
      }),
    ]);
  }

  private async applyRefundProcessedInTx(
    tx: SqlExecutor,
    input: { razorpayRefundId: string; razorpayPaymentId: string; amountPaise: number },
  ): Promise<void> {
    const { rows: pRows } = await tx.query<{ id: string; booking_id: string; venue_id: string; amount_paise: string; booking_status: BookingStatus }>(
      `SELECT p.id, p.booking_id, b.venue_id, p.amount_paise::text AS amount_paise, b.status AS booking_status
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
        WHERE p.razorpay_payment_id = $1
        FOR UPDATE OF p`,
      [input.razorpayPaymentId],
    );
    const p = pRows[0];
    if (!p) return;

    const { rows: existingRef } = await tx.query<{ id: string }>(
      `SELECT id FROM refunds WHERE razorpay_refund_id = $1 FOR UPDATE`,
      [input.razorpayRefundId],
    );

    let refundId: string;
    if (existingRef[0]) {
      refundId = existingRef[0].id;
      await tx.query(`UPDATE refunds SET status = 'PROCESSED' WHERE id = $1`, [refundId]);
    } else {
      const { rows: pendingRef } = await tx.query<{ id: string }>(
        `SELECT id FROM refunds WHERE payment_id = $1 AND status = 'PENDING' AND razorpay_refund_id IS NULL ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
        [p.id],
      );
      if (pendingRef[0]) {
        refundId = pendingRef[0].id;
        await tx.query(
          `UPDATE refunds SET razorpay_refund_id = $2, status = 'PROCESSED' WHERE id = $1`,
          [refundId, input.razorpayRefundId],
        );
      } else {
        const { rows: ins } = await tx.query<{ id: string }>(
          `INSERT INTO refunds (payment_id, razorpay_refund_id, amount_paise, reason, status)
           VALUES ($1, $2, $3, 'Processed via Razorpay webhook', 'PROCESSED')
           RETURNING id`,
          [p.id, input.razorpayRefundId, input.amountPaise],
        );
        refundId = ins[0]!.id;
      }
    }

    const { rows: sumRows } = await tx.query<{ refunded: string }>(
      `SELECT COALESCE(sum(amount_paise), 0)::text AS refunded FROM refunds WHERE payment_id = $1 AND status = 'PROCESSED'`,
      [p.id],
    );
    const totalRefunded = Number(sumRows[0]?.refunded ?? 0);
    const nextPayStatus: PaymentStatus = totalRefunded >= Number(p.amount_paise) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await tx.query(`UPDATE payments SET status = $2::payment_status WHERE id = $1`, [p.id, nextPayStatus]);

    await this.audit.record(
      {
        actorId: null,
        action: 'refund.processed',
        entityType: 'refund',
        entityId: refundId,
        after: { paymentId: p.id, bookingId: p.booking_id, amountPaise: input.amountPaise },
      },
      tx,
    );

    await tx.query(`INSERT INTO outbox_events (type, payload) VALUES ('refund.processed', $1::jsonb)`, [
      JSON.stringify({
        bookingId: p.booking_id,
        venueId: p.venue_id,
        from: p.booking_status,
        to: p.booking_status,
        actorId: null,
        occurredAt: new Date().toISOString(),
      }),
    ]);
  }

  private async flagAdminsLateCapture(bookingId: string, venueId: string, amountPaise: number): Promise<void> {
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `SELECT id FROM users WHERE role IN ('ADMIN', 'SUPER_ADMIN') AND is_active AND deleted_at IS NULL`,
      );
      for (const admin of rows) {
        await this.notifications.send({
          userId: admin.id,
          channel: 'IN_APP',
          template: 'payment.late_capture_flagged',
          payload: { bookingId, venueId, amountPaise },
        });
      }
    } catch (err) {
      this.log.warn(`Failed to notify admins of late capture bookingId=${bookingId}: ${String(err)}`);
    }
  }
}
