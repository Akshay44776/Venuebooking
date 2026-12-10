import { Controller, Req } from '@nestjs/common';
import type { PaymentKind } from '@sjbit/shared';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { PaymentsService } from './payments.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Endpoint('payments.order')
  order(
    @Input() input: { body: { bookingId: string; kind: PaymentKind } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.payments.createOrder(actor, input.body, ctxOf(req));
  }

  @Endpoint('payments.verify')
  verify(
    @Input()
    input: {
      body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string };
    },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.payments.verifyCheckout(actor, input.body, ctxOf(req));
  }

  @Endpoint('bookings.cancelPreview')
  cancelPreview(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal) {
    return this.payments.previewCancellation(actor, input.params.id);
  }

  @Endpoint('bookings.cancel')
  async cancel(
    @Input() input: { params: { id: string }; body: { reason: string } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    await this.payments.cancelBooking(actor, input.params.id, input.body.reason, ctxOf(req));
    return { ok: true as const };
  }

  @Endpoint('bookings.noShow')
  async noShow(
    @Input() input: { params: { id: string }; body: { note?: string } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    await this.payments.markNoShow(actor, input.params.id, input.body.note, ctxOf(req));
    return { ok: true as const };
  }

  @Endpoint('refunds.create')
  refund(
    @Input() input: { body: { paymentId: string; amountPaise: number; reason: string } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.payments.createAdminRefund(actor, input.body, ctxOf(req));
  }
}
