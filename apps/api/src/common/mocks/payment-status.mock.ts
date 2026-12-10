import { Injectable } from '@nestjs/common';
import type { PaymentKind, PaymentStatus, PaymentStatusReader } from '@sjbit/shared';

/** Phase 0 mock payment reader. Phase 4 replaces this with real payments table queries. */
@Injectable()
export class MockPaymentStatusReader implements PaymentStatusReader {
  async forBooking(_bookingId: string): Promise<{ kind: PaymentKind; status: PaymentStatus; amountPaise: number }[]> {
    return [];
  }
}
