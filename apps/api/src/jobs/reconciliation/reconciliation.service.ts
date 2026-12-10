import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { BookingStateMachine } from '../../modules/booking-state/booking-state-machine';
import { PaymentsService } from '../../modules/payments/payments.service';
import { RAZORPAY_GATEWAY, type RazorpayGateway } from '../../modules/payments/razorpay.gateway';
import { WebhooksService } from '../../modules/webhooks/webhooks.service';

interface OpenOrderRow {
  id: string;
  booking_id: string;
  razorpay_order_id: string;
}

interface UnpaidExpiredCandidate {
  id: string;
  status: 'PAYMENT_PENDING' | 'SUBMITTED';
}

const FIFTEEN_MIN_MS = 15 * 60_000;
const AUTHORIZED_POLL_MS = 4_000;

@Injectable()
export class ReconciliationService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Reconciliation');
  private timer?: NodeJS.Timeout;
  private authTimer?: NodeJS.Timeout;
  private running = false;
  private authRunning = false;

  constructor(
    private readonly db: Db,
    private readonly stateMachine: BookingStateMachine,
    private readonly webhooks: WebhooksService,
    private readonly payments: PaymentsService,
    @Inject(RAZORPAY_GATEWAY) private readonly gateway: RazorpayGateway,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.runReconciliationSweep().catch((e) => this.log.error(String(e))), FIFTEEN_MIN_MS);
    this.timer.unref?.();
    this.authTimer = setInterval(
      () => void this.runAuthorizedOrdersSweep().catch((e) => this.log.error(String(e))),
      AUTHORIZED_POLL_MS,
    );
    this.authTimer.unref?.();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
    clearInterval(this.authTimer);
  }

  /**
   * Fast server-to-server verification for orders already AUTHORIZED at checkout
   * or CREATED within the last 30 minutes (>15s old): catches payments even when
   * both the webhook and the client verify callback were interrupted.
   */
  async runAuthorizedOrdersSweep(): Promise<number> {
    if (this.authRunning || this.running) return 0;
    this.authRunning = true;
    let settled = 0;
    try {
      const { rows } = await this.db.query<{ razorpay_order_id: string }>(
        `SELECT razorpay_order_id
           FROM payments
          WHERE status = 'AUTHORIZED'
             OR (
               status IN ('CREATED', 'FAILED')
               AND created_at <= now() - interval '15 seconds'
               AND created_at >= now() - interval '30 minutes'
             )
          ORDER BY created_at DESC
          LIMIT 10`,
      );
      for (const row of rows) {
        if (await this.reconcileOrderWithGateway(row.razorpay_order_id, false)) {
          settled += 1;
        }
      }
      return settled;
    } finally {
      this.authRunning = false;
    }
  }

  /**
   * 15-minute repair job:
   * 1) Polls open CREATED/AUTHORIZED Razorpay orders older than 5 minutes to catch dropped webhooks.
   * 2) Expires 24h unpaid PAYMENT_PENDING (and unpaid deposit-first SUBMITTED) bookings AFTER checking Razorpay.
   */
  async runReconciliationSweep(nowMs = Date.now()): Promise<{ reconciled: number; expired: number }> {
    if (this.running) return { reconciled: 0, expired: 0 };
    this.running = true;
    const nowDate = new Date(nowMs);
    let reconciled = 0;
    let expired = 0;

    try {
      const fiveMinsAgo = new Date(nowMs - 5 * 60_000).toISOString();
      const { rows: openOrders } = await this.db.query<OpenOrderRow>(
        `SELECT id, booking_id, razorpay_order_id
           FROM payments
          WHERE status IN ('CREATED', 'AUTHORIZED')
            AND created_at <= $1::timestamptz
          ORDER BY created_at ASC
          LIMIT 50`,
        [fiveMinsAgo],
      );

      for (const order of openOrders) {
        if (await this.reconcileOrderWithGateway(order.razorpay_order_id)) {
          reconciled += 1;
        }
      }

      const twentyFourHoursAgo = new Date(nowMs - 24 * 3_600_000).toISOString();
      const { rows: staleBookings } = await this.db.query<UnpaidExpiredCandidate>(
        `SELECT b.id, b.status
           FROM bookings b
           JOIN venues v ON v.id = b.venue_id
          WHERE b.updated_at <= $1::timestamptz
            AND (
              b.status = 'PAYMENT_PENDING'
              OR (b.status = 'SUBMITTED' AND v.deposit_before_approval = true AND b.deposit_paise > 0)
            )
          ORDER BY b.updated_at ASC
          LIMIT 50`,
        [twentyFourHoursAgo],
      );

      for (const bk of staleBookings) {
        // Brief rule: check with Razorpay first before expiring an unpaid booking
        const { rows: orders } = await this.db.query<{ razorpay_order_id: string }>(
          `SELECT razorpay_order_id FROM payments WHERE booking_id = $1 AND status IN ('CREATED', 'AUTHORIZED')`,
          [bk.id],
        );
        let settledNow = false;
        for (const o of orders) {
          if (await this.reconcileOrderWithGateway(o.razorpay_order_id)) {
            reconciled += 1;
            settledNow = true;
          }
        }
        if (settledNow) continue;

        const transitioned = await this.db.tx(async (tx) => {
          const { rows: recheck } = await tx.query<{ status: string }>(
            `SELECT status FROM bookings WHERE id = $1 FOR UPDATE`,
            [bk.id],
          );
          if (recheck[0]?.status !== bk.status) return false;
          await this.stateMachine.transition(tx, {
            bookingId: bk.id,
            to: 'EXPIRED',
            actorId: null,
            reason: `Unpaid for over 24 hours (${nowDate.toISOString()})`,
          });
          return true;
        });
        if (transitioned) expired += 1;
      }

      return { reconciled, expired };
    } finally {
      this.running = false;
    }
  }

  private async reconcileOrderWithGateway(orderId: string, markFailed = true): Promise<boolean> {
    try {
      const gatewayPayments = await this.gateway.fetchOrderPayments(orderId);
      const captured = gatewayPayments.find((p) => p.status === 'captured');
      if (captured) {
        const autoRefund = await this.db.tx((tx) =>
          this.webhooks.applyCapturedPaymentInTx(tx, {
            orderId,
            razorpayPaymentId: captured.id,
            amountPaise: captured.amountPaise,
            currency: captured.currency,
            method: captured.method,
          }),
        );
        if (autoRefund) {
          await this.payments.executeGatewayRefund(
            autoRefund.refundRowId,
            autoRefund.razorpayPaymentId,
            autoRefund.amountPaise,
            'Reconciliation late-capture auto refund',
          );
        }
        return true;
      }

      const allFailed = markFailed && gatewayPayments.length > 0 && gatewayPayments.every((p) => p.status === 'failed');
      if (allFailed) {
        await this.db.tx((tx) =>
          this.webhooks.applyFailedPaymentInTx(tx, {
            orderId,
            razorpayPaymentId: gatewayPayments[0]!.id,
          }),
        );
      }
    } catch (err) {
      this.log.warn(`Reconciliation gateway check failed orderId=${orderId}: ${String(err)}`);
    }
    return false;
  }
}
