import { Injectable } from '@nestjs/common';
import type { PriceEstimate, PricingService } from '@sjbit/shared';

/** Phase 0 mock pricing service. Phase 2 replaces this with real rule evaluation. */
@Injectable()
export class MockPricingService implements PricingService {
  async estimate(_input: {
    venueId: string;
    start: string;
    end: string;
    addons?: { code: string; quantity: number }[];
  }): Promise<PriceEstimate> {
    return {
      lines: [{ label: 'Base venue tariff [PLACEHOLDER]', amountPaise: 0 }],
      totalPaise: 0,
      depositPaise: 0,
      depositBeforeApproval: false,
    };
  }
}
