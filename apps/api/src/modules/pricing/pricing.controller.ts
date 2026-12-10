import { Controller } from '@nestjs/common';
import { Endpoint, Input } from '../../common/endpoint';
import { parseAddonsParam } from './pricing-rules';
import { PricingEngineService } from './pricing.service';

@Controller()
export class PricingController {
  constructor(private readonly pricing: PricingEngineService) {}

  @Endpoint('pricing.estimate')
  estimate(@Input() input: { query: { venueId: string; start: string; end: string; addons?: string } }) {
    const addons = parseAddonsParam(input.query.addons);
    return this.pricing.estimate({
      venueId: input.query.venueId,
      start: input.query.start,
      end: input.query.end,
      addons,
    });
  }
}
