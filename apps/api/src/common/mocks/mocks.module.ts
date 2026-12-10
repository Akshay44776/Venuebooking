import { Global, Module } from '@nestjs/common';
import {
  NOTIFICATION_SERVICE,
  PAYMENT_STATUS_READER,
  PRICING_SERVICE,
  STORAGE_SERVICE,
} from '@sjbit/shared';
import { MockNotificationService } from './notification.mock';
import { MockPaymentStatusReader } from './payment-status.mock';
import { MockPricingService } from './pricing.mock';
import { MockStorageService } from './storage.mock';

@Global()
@Module({
  providers: [
    { provide: PRICING_SERVICE, useClass: MockPricingService },
    { provide: NOTIFICATION_SERVICE, useClass: MockNotificationService },
    { provide: STORAGE_SERVICE, useClass: MockStorageService },
    { provide: PAYMENT_STATUS_READER, useClass: MockPaymentStatusReader },
  ],
  exports: [PRICING_SERVICE, NOTIFICATION_SERVICE, STORAGE_SERVICE, PAYMENT_STATUS_READER],
})
export class MocksModule {}
