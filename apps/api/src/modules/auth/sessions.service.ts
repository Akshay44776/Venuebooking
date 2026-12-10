import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit.service';
import { ApiException } from '../../common/errors';
import { Db, RedisService } from '../../common/infra.module';
import type { SqlExecutor } from '../booking-state/booking-state-machine';
import { AUTH_CONFIG, type AuthConfig } from './auth.config';
import { hmacHex, randomToken } from './crypto';

export interface RequestContext {
  ip?: string | null;
  userAgent?: string | null;
}

interface SessionRow {
  id: string;
  user_id: string;
  token_family: string;
  revoked_at: Date | null;
  expired: boolean;
  is_active: boolean;
  deleted: boolean;
  family_too_old: boolean;
}

type Rotation =
  | { kind: 'ok'; userId: string; family: string; refreshToken: string }
  | { kind: 'reuse'; family: string }
  | { kind: 'invalid' };

const INSERT_SESSION = `INSERT INTO sessions (user_id, token_family, refresh_hash, expires_at)
                        VALUES ($1, $2, $3, now() + make_interval(secs => $4))`;

/**
 * Refresh tokens are random, stored only as a keyed hash, and rotate on every use. Each rotation
 * stays in the same family. Presenting a token that was already rotated means two parties hold the
 * same token (theft or replay): the WHOLE family is revoked, forcing a fresh sign-in.
 */
@Injectable()
export class SessionsService {
  constructor(
    private readonly db: Db,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  private hash(token: string): string {
    return hmacHex(this.cfg.jwtRefreshSecret, token);
  }

  async create(userId: string): Promise<{ refreshToken: string; family: string }> {
    const family = randomUUID();
    const refreshToken = randomToken(32);
    await this.db.query(INSERT_SESSION, [userId, family, this.hash(refreshToken), this.cfg.refreshTtlSeconds]);
    // Opportunistic housekeeping; failure here must never block sign-in.
    void this.db.query(`DELETE FROM sessions WHERE expires_at < now() - interval '7 days'`).catch(() => undefined);
    return { refreshToken, family };
  }

  async rotate(refreshToken: string, ctx: RequestContext = {}): Promise<{ userId: string; family: string; refreshToken: string }> {
    const hash = this.hash(refreshToken);
    const result = await this.db.tx<Rotation>(async (tx: SqlExecutor) => {
      const { rows } = await tx.query<SessionRow>(
        `SELECT s.id, s.user_id, s.token_family, s.revoked_at,
                (s.expires_at < now()) AS expired,
                u.is_active, (u.deleted_at IS NOT NULL) AS deleted,
                COALESCE((SELECT min(f.created_at) < now() - make_interval(secs => $2)
                          FROM sessions f WHERE f.token_family = s.token_family), false) AS family_too_old
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.refresh_hash = $1
          FOR UPDATE OF s`,
        [hash, this.cfg.familyMaxSeconds],
      );
      const row = rows[0];
      if (!row) return { kind: 'invalid' };

      if (row.revoked_at) {
        await tx.query('UPDATE sessions SET revoked_at = now() WHERE token_family = $1 AND revoked_at IS NULL', [row.token_family]);
        await this.audit.record(
          { actorId: row.user_id, action: 'auth.refresh_reuse_detected', entityType: 'session_family', entityId: row.token_family, ip: ctx.ip, userAgent: ctx.userAgent },
          tx,
        );
        return { kind: 'reuse', family: row.token_family };
      }

      if (row.expired || row.family_too_old || !row.is_active || row.deleted) {
        await tx.query('UPDATE sessions SET revoked_at = now() WHERE token_family = $1 AND revoked_at IS NULL', [row.token_family]);
        return { kind: 'invalid' };
      }

      const next = randomToken(32);
      await tx.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [row.id]);
      await tx.query(INSERT_SESSION, [row.user_id, row.token_family, this.hash(next), this.cfg.refreshTtlSeconds]);
      return { kind: 'ok', userId: row.user_id, family: row.token_family, refreshToken: next };
    });

    if (result.kind !== 'ok') {
      if (result.kind === 'reuse') await this.forgetMfa([result.family]);
      throw new ApiException('UNAUTHENTICATED', 'Your session has ended. Please sign in again.');
    }
    return { userId: result.userId, family: result.family, refreshToken: result.refreshToken };
  }

  async revokeFamily(family: string): Promise<void> {
    await this.db.query('UPDATE sessions SET revoked_at = now() WHERE token_family = $1 AND revoked_at IS NULL', [family]);
    await this.forgetMfa([family]);
  }

  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    const { rows } = await this.db.query<{ token_family: string }>('SELECT token_family FROM sessions WHERE refresh_hash = $1', [this.hash(refreshToken)]);
    if (rows[0]) await this.revokeFamily(rows[0].token_family);
  }

  /** Used on deactivation. Pass `tx` to revoke inside the caller's transaction. */
  async revokeAllForUser(userId: string, tx?: SqlExecutor): Promise<void> {
    const exec: SqlExecutor = tx ?? this.db;
    const { rows } = await exec.query<{ token_family: string }>(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING token_family',
      [userId],
    );
    await this.forgetMfa([...new Set(rows.map((r) => r.token_family))]);
  }

  async markMfaVerified(family: string): Promise<void> {
    await this.redis.client.set(`mfa:${family}`, '1', 'EX', this.cfg.familyMaxSeconds);
  }

  /** Redis trouble means "not verified": the user is asked for a code again, never let in without one. */
  async isMfaVerified(family: string): Promise<boolean> {
    try {
      return (await this.redis.client.get(`mfa:${family}`)) === '1';
    } catch {
      return false;
    }
  }

  private async forgetMfa(families: string[]): Promise<void> {
    if (families.length === 0) return;
    try {
      await this.redis.client.del(...families.map((f) => `mfa:${f}`));
    } catch {
      // The session rows are already revoked, so a leftover flag cannot be used.
    }
  }
}
