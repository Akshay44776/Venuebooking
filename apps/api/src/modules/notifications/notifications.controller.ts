import { Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { NotificationsService } from './notifications.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Endpoint('notifications.list')
  list(@Input() input: { query: { cursor?: string; limit: number } }, @CurrentUser() actor: Principal) {
    return this.notifications.listForUser(actor, input.query);
  }

  @Endpoint('notifications.read')
  async read(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.notifications.markRead(actor, input.params.id, ctxOf(req));
    return { ok: true as const };
  }

  @Endpoint('push.subscribe')
  async subscribe(
    @Input() input: { body: { endpoint: string; keys: { p256dh: string; auth: string } } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    await this.notifications.subscribePush(actor, input.body, ctxOf(req));
    return { ok: true as const };
  }
}
