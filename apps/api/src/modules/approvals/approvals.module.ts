import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class ApprovalsStubController {
  @Endpoint('approvals.inbox')
  inbox() { return notImplemented(); }

  @Endpoint('approvals.decide')
  decide() { return notImplemented(); }
}

@Module({ controllers: [ApprovalsStubController] })
export class ApprovalsModule {}
