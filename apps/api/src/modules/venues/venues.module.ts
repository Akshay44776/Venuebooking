import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class VenuesStubController {
  @Endpoint('venues.list')
  list() { return notImplemented(); }

  @Endpoint('venues.get')
  get() { return notImplemented(); }

  @Endpoint('adminVenues.create')
  create() { return notImplemented(); }

  @Endpoint('adminVenues.update')
  update() { return notImplemented(); }

  @Endpoint('adminVenues.delete')
  remove() { return notImplemented(); }
}

@Module({ controllers: [VenuesStubController] })
export class VenuesModule {}
