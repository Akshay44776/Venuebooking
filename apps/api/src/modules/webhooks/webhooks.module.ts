import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class WebhooksStubController {
  @Endpoint('webhooks.razorpay')
  razorpay() { return notImplemented(); }
}

@Module({ controllers: [WebhooksStubController] })
export class WebhooksModule {}
