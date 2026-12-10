import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class AvailabilityStubController {
  @Endpoint('availability.get')
  get() { return notImplemented(); }

  @Endpoint('events.stream')
  stream() { return notImplemented(); }
}

@Module({ controllers: [AvailabilityStubController] })
export class AvailabilityModule {}
