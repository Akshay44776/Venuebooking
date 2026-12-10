import { Module } from '@nestjs/common';
import { ExpiryService } from '../../jobs/expiry/expiry.service';
import { AvailabilityModule } from '../availability/availability.module';
import { PricingModule } from '../pricing/pricing.module';
import { WaitlistModule } from '../waitlist/waitlist.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [PricingModule, AvailabilityModule, WaitlistModule],
  controllers: [BookingsController],
  providers: [BookingsService, ExpiryService],
  exports: [BookingsService, ExpiryService],
})
export class BookingsModule {}
