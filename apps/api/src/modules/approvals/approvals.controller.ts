import { Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import type { ClientDecisionInput } from './approval-rules';
import { ApprovalsService } from './approvals.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Endpoint('approvals.inbox')
  inbox(@Input() input: { query: { cursor?: string; limit: number } }, @CurrentUser() actor: Principal) {
    return this.approvals.getInbox(actor, input.query);
  }

  @Endpoint('approvals.decide')
  async decide(
    @Input()
    input: {
      params: { id: string };
      body: { decision: ClientDecisionInput; comment?: string; applyToSeries?: boolean };
    },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    await this.approvals.decide(actor, input.params.id, input.body, ctxOf(req));
    return { ok: true as const };
  }
}
