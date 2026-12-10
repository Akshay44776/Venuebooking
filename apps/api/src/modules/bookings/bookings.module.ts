import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class BookingsStubController {
  @Endpoint('bookings.hold')
  hold() { return notImplemented(); }

  @Endpoint('bookings.releaseHold')
  releaseHold() { return notImplemented(); }

  @Endpoint('bookings.list')
  list() { return notImplemented(); }

  @Endpoint('bookings.get')
  get() { return notImplemented(); }

  @Endpoint('bookings.create')
  create() { return notImplemented(); }

  @Endpoint('bookings.update')
  update() { return notImplemented(); }

  @Endpoint('bookings.reschedule')
  reschedule() { return notImplemented(); }
}

@Module({ controllers: [BookingsStubController] })
export class BookingsModule {}
