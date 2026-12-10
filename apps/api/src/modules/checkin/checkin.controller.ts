import { Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { CheckinService } from './checkin.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class CheckinController {
  constructor(private readonly checkin: CheckinService) {}

  @Endpoint('checkin.scan')
  scan(@Input() input: { body: { token: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    return this.checkin.scan(actor, input.body.token, ctxOf(req));
  }
}
