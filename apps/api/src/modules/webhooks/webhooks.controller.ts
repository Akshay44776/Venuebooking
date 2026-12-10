import { Controller, Req } from '@nestjs/common';
import { Endpoint, Input } from '../../common/endpoint';
import type { AppRequest } from '../../common/request';
import { WebhooksService } from './webhooks.service';

@Controller()
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Endpoint('webhooks.razorpay')
  razorpay(@Input() input: { body: Record<string, unknown> }, @Req() req: AppRequest) {
    return this.webhooks.handleRazorpayWebhook({
      rawBody: req.rawBody,
      signature: req.header('x-razorpay-signature'),
      eventId: req.header('x-razorpay-event-id'),
      parsedBody: input.body as Parameters<WebhooksService['handleRazorpayWebhook']>[0]['parsedBody'],
    });
  }
}
