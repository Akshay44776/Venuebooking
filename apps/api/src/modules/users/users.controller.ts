import { Controller, Inject, Req } from '@nestjs/common';
import { ACCESS_COOKIE, type UserRole } from '@sjbit/shared';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { AppRequest, Principal } from '../../common/request';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config';
import { readAccessClaims } from '../auth/tokens';
import { UsersService } from './users.service';

@Controller()
export class UsersController {
  constructor(
    private readonly users: UsersService,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  /** The caller's own record, plus the permissions and 2FA state the web app needs. */
  @Endpoint('me.get')
  async me(@CurrentUser() user: Principal, @Req() req: AppRequest) {
    const claims = await readAccessClaims(req.cookies?.[ACCESS_COOKIE], this.cfg.jwtAccessSecret);
    return this.users.getMe(user, claims?.sub === user.id && claims.mfa);
  }

  @Endpoint('adminUsers.list')
  list(@Input() input: { query: { cursor?: string; limit: number; role?: UserRole; q?: string } }) {
    return this.users.list(input.query);
  }

  @Endpoint('adminUsers.update')
  update(
    @Input() input: { params: { id: string }; body: { role?: UserRole; departmentId?: string | null; isActive?: boolean } },
    @CurrentUser() actor: Principal,
    @Req() req: AppRequest,
  ) {
    return this.users.update(actor, input.params.id, input.body, { ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });
  }
}
