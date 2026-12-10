import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class WaitlistStubController {
  @Endpoint('waitlist.join')
  join() { return notImplemented(); }

  @Endpoint('waitlist.leave')
  leave() { return notImplemented(); }
}

@Module({ controllers: [WaitlistStubController] })
export class WaitlistModule {}
