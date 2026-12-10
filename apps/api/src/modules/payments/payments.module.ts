import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { EnvRazorpayGateway, RAZORPAY_GATEWAY } from './razorpay.gateway';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, { provide: RAZORPAY_GATEWAY, useClass: EnvRazorpayGateway }],
  exports: [PaymentsService, RAZORPAY_GATEWAY],
})
export class PaymentsModule {}
