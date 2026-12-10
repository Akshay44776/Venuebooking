import { Module } from '@nestjs/common';
import { VenueAccessService } from './venue-access.service';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

/**
 * Provides the venue read service (VenuesService.findById / getBySlug / list) and VenueAccessService
 * (who may edit which venue) to other modules.
 */
@Module({
  controllers: [VenuesController],
  providers: [VenuesService, VenueAccessService],
  exports: [VenuesService, VenueAccessService],
})
export class VenuesModule {}
