import { CanActivate, createParamDecorator, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_COOKIE, DEV_USER_HEADER, USER_ROLES, type UserRole } from '@sjbit/shared';
import { jwtVerify, SignJWT } from 'jose';
import { endpointOf } from './endpoint';
import { ENV, type Env } from './env';
import { ApiException } from './errors';
import { Db } from './infra.module';
import type { AppRequest, Principal } from './request';

const ALG = 'HS256';
const AUDIENCE = 'sjbit-api';
const key = (secret: string) => new TextEncoder().encode(secret);

/** Access token format (Phase 1 issues it, in the sjbit_access httpOnly cookie). */
export const signAccessToken = (userId: string, secret: string, ttl = '15m') =>
  new SignJWT().setProtectedHeader({ alg: ALG }).setSubject(userId).setAudience(AUDIENCE).setIssuedAt().setExpirationTime(ttl).sign(key(secret));

export const devEmailFor = (role: UserRole) => `dev-${role.toLowerCase().replace('_', '-')}@example.test`;

/**
 * Deny by default. A route is reachable only if it is declared in the contract, and unless its
 * access is 'public' the caller must be an active user holding one of the listed roles. The role is
 * always read from the database, never from the token or the client.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(INFRA_ROUTE, [ctx.getHandler(), ctx.getClass()])) return true;
    const endpoint = endpointOf(this.reflector, ctx);
    if (!endpoint) throw new ApiException('FORBIDDEN', 'Not allowed');
    if (endpoint.def.access === 'public') return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const user = await this.authenticate(req);
    if (!user) throw new ApiException('UNAUTHENTICATED', 'Sign in required');
    if (!endpoint.def.access.includes(user.role)) throw new ApiException('FORBIDDEN', 'Your role cannot do this');
    req.user = user;
    return true;
  }

  private async authenticate(req: AppRequest): Promise<Principal | undefined> {
    const dev = req.header(DEV_USER_HEADER);
    if (this.env.AUTH_DEV_STUB && this.env.NODE_ENV !== 'production' && dev) {
      return USER_ROLES.includes(dev as UserRole) ? this.load('email = $1', devEmailFor(dev as UserRole)) : undefined;
    }
    const token: unknown = req.cookies?.[ACCESS_COOKIE];
    if (typeof token !== 'string') return undefined;
    try {
      const { payload } = await jwtVerify(token, key(this.env.JWT_ACCESS_SECRET), { algorithms: [ALG], audience: AUDIENCE });
      return payload.sub ? await this.load('id = $1', payload.sub) : undefined;
    } catch {
      return undefined;
    }
  }

  private async load(where: 'id = $1' | 'email = $1', value: string): Promise<Principal | undefined> {
    const { rows } = await this.db.query<Principal>(
      `SELECT id, role, department_id AS "departmentId" FROM users WHERE ${where} AND is_active AND deleted_at IS NULL`,
      [value],
    );
    return rows[0];
  }
}

/** Marks non-contract infrastructure routes (health, OpenAPI). Never use it for features. */
export const INFRA_ROUTE = 'sjbit:infra';

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().user);

export const isAdmin = (user: Principal): boolean => user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';

/**
 * The record-level check every handler must do after the role guard.
 * Pass every user id that may touch the record; admins pass unless allowAdmin is false.
 */
export const assertOwnership = (user: Principal, ownerIds: ReadonlyArray<string | null | undefined>, { allowAdmin = true } = {}): void => {
  if (allowAdmin && isAdmin(user)) return;
  if (!ownerIds.includes(user.id)) throw new ApiException('FORBIDDEN', 'You do not have access to this record');
};
