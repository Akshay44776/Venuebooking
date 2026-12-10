import { Module } from '@nestjs/common';
import { PricingController } from './pricing.controller';
import { PricingEngineService } from './pricing.service';

@Module({
  controllers: [PricingController],
  providers: [PricingEngineService],
  exports: [PricingEngineService],
})
export class PricingModule {}
