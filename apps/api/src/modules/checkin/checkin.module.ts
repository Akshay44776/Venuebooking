import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class CheckinStubController {
  @Endpoint('checkin.scan')
  scan() { return notImplemented(); }
}

@Module({ controllers: [CheckinStubController] })
export class CheckinModule {}
