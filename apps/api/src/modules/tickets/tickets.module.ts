import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class TicketsStubController {
  @Endpoint('tickets.pdf')
  pdf() { return notImplemented(); }

  @Endpoint('tickets.invoice')
  invoice() { return notImplemented(); }

  @Endpoint('tickets.ics')
  ics() { return notImplemented(); }
}

@Module({ controllers: [TicketsStubController] })
export class TicketsModule {}
