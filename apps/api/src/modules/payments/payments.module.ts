import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class PaymentsStubController {
  @Endpoint('payments.order')
  order() { return notImplemented(); }

  @Endpoint('payments.verify')
  verify() { return notImplemented(); }

  @Endpoint('bookings.cancelPreview')
  cancelPreview() { return notImplemented(); }

  @Endpoint('bookings.cancel')
  cancel() { return notImplemented(); }

  @Endpoint('bookings.noShow')
  noShow() { return notImplemented(); }

  @Endpoint('refunds.create')
  refund() { return notImplemented(); }
}

@Module({ controllers: [PaymentsStubController] })
export class PaymentsModule {}
