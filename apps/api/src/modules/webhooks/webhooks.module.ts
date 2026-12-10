import { Module } from '@nestjs/common';
import { ReconciliationService } from '../../jobs/reconciliation/reconciliation.service';
import { PaymentsModule } from '../payments/payments.module';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [PaymentsModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, ReconciliationService],
  exports: [WebhooksService, ReconciliationService],
})
export class WebhooksModule {}
