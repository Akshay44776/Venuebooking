import { Injectable } from '@nestjs/common';
import type { User, UserRole } from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import { PRIVACY_NOTICE_VERSION, requiresTwoFactor } from '../auth/auth.config';
import { type RequestContext, SessionsService } from '../auth/sessions.service';
import { TwoFactorService } from '../auth/twofactor.service';
import type { SqlExecutor } from '../booking-state/booking-state-machine';
import { decodeCursor, encodeCursor, likePattern } from './cursor';
import { permissionsFor } from './permissions';
import { assertUserChangeAllowed } from './user-rules';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department_id: string | null;
  usn: string | null;
  is_active: boolean;
  cursor_ts?: string;
}

const COLUMNS = 'id, email, name, role, department_id, usn, is_active';

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  departmentId: r.department_id,
  usn: r.usn,
  isActive: r.is_active,
});

export interface MeResponse extends User {
  permissions: string[];
  twoFactor: { required: boolean; enrolled: boolean; verified: boolean };
  /** Set when this person signed in through an ADMIN invite; they may act on this one venue only. */
  externalVenueId: string | null;
  privacyNoticeVersion: string;
}

export interface ListUsersQuery {
  cursor?: string;
  limit: number;
  role?: UserRole;
  q?: string;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionsService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async getMe(principal: Principal, mfaVerified: boolean): Promise<MeResponse> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL`, [principal.id]);
    const row = rows[0];
    if (!row) throw new ApiException('UNAUTHENTICATED', 'Sign in required');
    const required = requiresTwoFactor(row.role);
    const enrolled = required ? await this.twoFactor.isEnrolled(row.id) : false;
    const invite = await this.db.query<{ venue_id: string | null }>(
      'SELECT venue_id FROM external_approvers WHERE lower(email) = lower($1) AND expires_at > now()',
      [row.email],
    );
    return {
      ...toUser(row),
      permissions: permissionsFor(row.role),
      twoFactor: { required, enrolled, verified: !required || mfaVerified },
      externalVenueId: invite.rows[0]?.venue_id ?? null,
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    };
  }

  async list(query: ListUsersQuery): Promise<{ items: User[]; nextCursor: string | null }> {
    const params: unknown[] = [];
    const where: string[] = ['deleted_at IS NULL'];
    if (query.role) {
      params.push(query.role);
      where.push(`role = $${params.length}::user_role`);
    }
    if (query.q?.trim()) {
      params.push(likePattern(query.q.trim()));
      where.push(`(name ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }
    const cursor = decodeCursor(query.cursor, 2);
    if (cursor) {
      params.push(String(cursor[0]), String(cursor[1]));
      where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(query.limit + 1);
    const { rows } = await this.db.query<UserRow>(
      `SELECT ${COLUMNS}, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
         FROM users WHERE ${where.join(' AND ')}
        ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const hasMore = rows.length > query.limit && last !== undefined;
    return { items: page.map(toUser), nextCursor: hasMore ? encodeCursor([last.cursor_ts as string, last.id]) : null };
  }

  /** Role changes, department changes and (de)activation. Everything is audited; deactivation revokes sessions. */
  async update(
    actor: Principal,
    id: string,
    body: { role?: UserRole; departmentId?: string | null; isActive?: boolean },
    ctx: RequestContext = {},
  ): Promise<User> {
    if (body.role === undefined && body.departmentId === undefined && body.isActive === undefined) {
      throw new ApiException('VALIDATION_FAILED', 'Nothing to change', [{ path: 'body', message: 'Provide role, departmentId or isActive' }]);
    }
    try {
      return await this.db.tx(async (tx) => {
        const found = await tx.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
        const target = found.rows[0];
        if (!target) throw new ApiException('NOT_FOUND', 'User not found');

        const others = await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM users WHERE role = 'SUPER_ADMIN' AND is_active AND deleted_at IS NULL AND id <> $1`,
          [id],
        );
        assertUserChangeAllowed(
          { id: actor.id, role: actor.role },
          { id: target.id, role: target.role, isActive: target.is_active },
          { role: body.role, isActive: body.isActive },
          others.rows[0]?.n ?? 0,
        );

        const sets: string[] = [];
        const params: unknown[] = [id];
        if (body.role !== undefined) {
          params.push(body.role);
          sets.push(`role = $${params.length}::user_role`);
        }
        if (body.departmentId !== undefined) {
          params.push(body.departmentId);
          sets.push(`department_id = $${params.length}`);
        }
        if (body.isActive !== undefined) {
          params.push(body.isActive);
          sets.push(`is_active = $${params.length}`);
        }
        sets.push('updated_at = now()');
        const updated = await tx.query<UserRow>(`UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`, params);
        const next = updated.rows[0] as UserRow;

        const base = { actorId: actor.id, entityType: 'user', entityId: id, ip: ctx.ip, userAgent: ctx.userAgent };
        if (next.role !== target.role) {
          await this.audit.record({ ...base, action: 'admin.user_role_changed', before: { role: target.role }, after: { role: next.role } }, tx);
        }
        if (next.department_id !== target.department_id) {
          await this.audit.record({ ...base, action: 'admin.user_department_changed', before: { departmentId: target.department_id }, after: { departmentId: next.department_id } }, tx);
        }
        if (next.is_active !== target.is_active) {
          await this.audit.record({ ...base, action: next.is_active ? 'admin.user_reactivated' : 'admin.user_deactivated', before: { isActive: target.is_active }, after: { isActive: next.is_active } }, tx);
          if (!next.is_active) await this.sessions.revokeAllForUser(id, tx);
        }
        return toUser(next);
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23503') {
        throw new ApiException('VALIDATION_FAILED', 'That department does not exist', [{ path: 'body.departmentId', message: 'Unknown department' }]);
      }
      throw err;
    }
  }

  /** Administrator reset of a lost authenticator. The user enrols again at next sign-in. */
  async resetTwoFactor(actor: Principal, userId: string): Promise<void> {
    await this.twoFactor.reset(userId, actor.id);
    await this.sessions.revokeAllForUser(userId);
  }

  /** A user asks to be forgotten. Recorded for an ADMIN to act on (see anonymise). */
  async requestDeletion(userId: string, ctx: RequestContext = {}): Promise<void> {
    await this.audit.record({ actorId: userId, action: 'privacy.deletion_requested', entityType: 'user', entityId: userId, ip: ctx.ip, userAgent: ctx.userAgent });
  }

  /**
   * Erases personal fields but keeps the row, so bookings, payments and the audit log still point at
   * a valid user id. The email is replaced with a unique reserved address so it can never sign in.
   */
  async anonymise(actor: Principal, userId: string, ctx: RequestContext = {}): Promise<void> {
    await this.db.tx(async (tx: SqlExecutor) => {
      const found = await tx.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [userId]);
      const target = found.rows[0];
      if (!target) throw new ApiException('NOT_FOUND', 'User not found');
      if (target.id === actor.id) throw new ApiException('FORBIDDEN', 'You cannot anonymise your own account.', { reason: 'SELF_ANONYMISE' });
      if (target.role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN') {
        throw new ApiException('FORBIDDEN', 'Only a super admin can change a super admin account.', { reason: 'SUPER_ADMIN_TARGET' });
      }
      await tx.query(
        `UPDATE users
            SET email = 'anonymised+' || id::text || '@anonymised.invalid', name = 'Deleted user', usn = NULL,
                phone_enc = NULL, totp_secret_enc = NULL, is_active = false, deleted_at = now(), updated_at = now()
          WHERE id = $1`,
        [userId],
      );
      await tx.query('DELETE FROM external_approvers WHERE lower(email) = lower($1)', [target.email]);
      await tx.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
      await this.sessions.revokeAllForUser(userId, tx);
      await this.audit.record(
        { actorId: actor.id, action: 'admin.user_anonymised', entityType: 'user', entityId: userId, before: { role: target.role }, ip: ctx.ip, userAgent: ctx.userAgent },
        tx,
      );
    });
  }
}
