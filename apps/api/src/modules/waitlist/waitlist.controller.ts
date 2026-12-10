import { Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { WaitlistService } from './waitlist.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Endpoint('waitlist.join')
  join(
    @Input() input: { body: { venueId: string; time: { start: string; end: string } } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.waitlist.join(actor, input.body, ctxOf(req));
  }

  @Endpoint('waitlist.leave')
  async leave(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.waitlist.leave(actor, input.params.id, ctxOf(req));
    return { ok: true as const };
  }
}
