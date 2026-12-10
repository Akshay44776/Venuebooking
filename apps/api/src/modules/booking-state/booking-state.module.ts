import { Global, Module } from '@nestjs/common';
import { BookingStateMachine } from './booking-state-machine';

@Global()
@Module({
  providers: [BookingStateMachine],
  exports: [BookingStateMachine],
})
export class BookingStateModule {}
