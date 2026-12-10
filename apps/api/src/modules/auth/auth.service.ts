import { Inject, Injectable } from '@nestjs/common';
import type { UserRole } from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { Db } from '../../common/infra.module';
import { AUTH_CONFIG, type AuthConfig, PRIVACY_NOTICE_VERSION, requiresTwoFactor } from './auth.config';
import { randomToken } from './crypto';
import { evaluateIdentity, type ExternalInvite, type GoogleIdentity, IdentityRejected } from './identity-policy';
import { emailScope, ipScope, LockoutService } from './lockout.service';
import { type RequestContext, SessionsService } from './sessions.service';
import { signSessionAccessToken } from './tokens';

export interface SignInResult {
  userId: string;
  role: UserRole;
  family: string;
  access: string;
  refresh: string;
  csrf: string;
  /** True when the role needs TOTP and this session has not done it yet. */
  mfaRequired: boolean;
}

interface UserRow {
  id: string;
  role: UserRole;
  is_active: boolean;
  deleted: boolean;
  created: boolean;
}

const cleanName = (name: string | undefined, email: string): string => {
  const base = [...(name ?? '')]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c > 0x1f && c !== 0x7f;
    })
    .join('')
    .trim() || email.slice(0, email.indexOf('@'));
  return base.slice(0, 120);
};

/**
 * Turns a verified Google identity into a session. Every rule about WHO may sign in lives in
 * identity-policy.ts (pure and unit-tested); this class adds the database and the lockouts.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionsService,
    private readonly lockout: LockoutService,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  /** Cheap pre-check, run before any Google round trip, so a locked client cannot keep probing. */
  async assertClientNotLocked(ip: string | undefined): Promise<void> {
    if (ip) await this.lockout.assertNotLocked(ipScope(ip));
  }

  /** Counts a failed attempt (bad state, bad token, rejected identity) against the client IP. */
  async recordClientFailure(ip: string | undefined): Promise<void> {
    if (ip) await this.lockout.recordFailure(ipScope(ip));
  }

  async signIn(identity: GoogleIdentity, ctx: RequestContext): Promise<SignInResult> {
    const email = identity.email.trim().toLowerCase();
    await this.assertClientNotLocked(ctx.ip ?? undefined);
    await this.lockout.assertNotLocked(emailScope(email));

    try {
      const invite = await this.findInvite(email);
      const admission = evaluateIdentity({ ...identity, email }, { allowedDomain: this.cfg.allowedDomain, invite });
      const user = await this.upsertUser(email, cleanName(identity.name, email), admission.kind === 'external' ? 'FACULTY' : 'STUDENT');
      if (!user.is_active || user.deleted) throw new IdentityRejected('DEACTIVATED');

      await this.recordConsentIfNeeded(user.id, ctx);
      await this.audit.record({
        actorId: user.id,
        action: user.created ? 'auth.user_created' : 'auth.signin',
        entityType: 'user',
        entityId: user.id,
        after: { via: admission.kind },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });

      const { refreshToken, family } = await this.sessions.create(user.id);
      await this.lockout.clear(emailScope(email));
      const mfaRequired = requiresTwoFactor(user.role);
      const access = await signSessionAccessToken({ userId: user.id, family, mfa: false }, this.cfg.jwtAccessSecret, this.cfg.accessTtlSeconds);
      return { userId: user.id, role: user.role, family, access, refresh: refreshToken, csrf: randomToken(24), mfaRequired };
    } catch (err) {
      if (err instanceof IdentityRejected) {
        await Promise.all([this.lockout.recordFailure(emailScope(email)), this.recordClientFailure(ctx.ip ?? undefined)]);
        // Reason only: never the email or anything Google sent.
        await this.audit.record({ actorId: null, action: 'auth.signin_rejected', entityType: 'auth', entityId: err.reason, ip: ctx.ip, userAgent: ctx.userAgent });
      }
      throw err;
    }
  }

  /** New access token for a rotated session. `mfa` comes from the server-side family flag, never from the client. */
  async accessTokenFor(userId: string, family: string): Promise<string> {
    const mfa = await this.sessions.isMfaVerified(family);
    return signSessionAccessToken({ userId, family, mfa }, this.cfg.jwtAccessSecret, this.cfg.accessTtlSeconds);
  }

  private async findInvite(email: string): Promise<ExternalInvite | null> {
    const { rows } = await this.db.query<{ email: string; venue_id: string | null; expires_at: Date }>(
      'SELECT email, venue_id, expires_at FROM external_approvers WHERE lower(email) = $1',
      [email],
    );
    const row = rows[0];
    return row ? { email: row.email, venueId: row.venue_id, expiresAt: new Date(row.expires_at) } : null;
  }

  /** Single statement, so two simultaneous first sign-ins cannot create two users. */
  private async upsertUser(email: string, name: string, role: UserRole): Promise<UserRow> {
    const { rows } = await this.db.query<UserRow>(
      `INSERT INTO users (email, name, role, last_login_at) VALUES ($1, $2, $3::user_role, now())
       ON CONFLICT (email) DO UPDATE
         SET last_login_at = CASE WHEN users.is_active AND users.deleted_at IS NULL THEN now() ELSE users.last_login_at END
       RETURNING id, role, is_active, (deleted_at IS NOT NULL) AS deleted, (xmax = 0) AS created`,
      [email, name, role],
    );
    return rows[0] as UserRow;
  }

  /**
   * Consent and purpose notice (India DPDP principles [CONFIRM legal]). The sign-in page shows the
   * notice next to the button; clicking it is the consent. We record the notice VERSION per user in
   * the append-only audit log (users has no consent column) and again whenever the version changes.
   */
  private async recordConsentIfNeeded(userId: string, ctx: RequestContext): Promise<void> {
    const { rows } = await this.db.query(
      `SELECT 1 FROM audit_log WHERE actor_id = $1 AND action = 'privacy.consent_recorded' AND after->>'noticeVersion' = $2 LIMIT 1`,
      [userId, PRIVACY_NOTICE_VERSION],
    );
    if (rows.length > 0) return;
    await this.audit.record({
      actorId: userId,
      action: 'privacy.consent_recorded',
      entityType: 'user',
      entityId: userId,
      after: { noticeVersion: PRIVACY_NOTICE_VERSION },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
  }
}
