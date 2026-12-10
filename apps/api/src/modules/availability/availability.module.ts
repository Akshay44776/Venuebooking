import { Module } from '@nestjs/common';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { SlotEventsService } from './slot-events.service';

@Module({
  controllers: [AvailabilityController],
  providers: [AvailabilityService, SlotEventsService],
  exports: [AvailabilityService, SlotEventsService],
})
export class AvailabilityModule {}
