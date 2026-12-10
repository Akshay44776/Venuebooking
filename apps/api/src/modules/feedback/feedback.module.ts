import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class FeedbackStubController {
  @Endpoint('feedback.create')
  createFeedback() { return notImplemented(); }

  @Endpoint('damageReports.create')
  createDamageReport() { return notImplemented(); }
}

@Module({ controllers: [FeedbackStubController] })
export class FeedbackModule {}
