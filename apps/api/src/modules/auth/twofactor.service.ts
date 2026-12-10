import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit.service';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { SqlExecutor } from '../booking-state/booking-state-machine';
import { AUTH_CONFIG, type AuthConfig } from './auth.config';
import { decryptJson, deriveDataKey, encryptJson, hmacHex, safeEqual } from './crypto';
import { LockoutService, TWO_FACTOR_POLICY, twoFactorScope } from './lockout.service';
import {
  generateRecoveryCodes, generateTotpSecret, normalizeRecoveryCode, otpauthUrl, RECOVERY_CODE_PATTERN, verifyTotp,
} from './totp';

/**
 * Everything about a user's 2FA lives in ONE encrypted JSON blob in users.totp_secret_enc
 * (AES-256-GCM, DATA_ENCRYPTION_KEY). The Phase 0 schema has no column for recovery codes, and this
 * keeps them out of system_settings, which admins can list. Recovery codes are stored only as keyed hashes.
 */
interface TwoFactorState {
  v: 1;
  secret: string;
  enrolled: boolean;
  recovery: string[];
  lastStep: number;
}

export const ISSUER = 'SJBIT Venue Booking';

@Injectable()
export class TwoFactorService {
  private readonly key: Buffer;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly lockout: LockoutService,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {
    this.key = deriveDataKey(cfg.dataEncryptionKey);
  }

  private recoveryHash(code: string): string {
    return hmacHex(this.cfg.dataEncryptionKey, `recovery:${normalizeRecoveryCode(code)}`);
  }

  private async read(exec: SqlExecutor, userId: string, lock = false): Promise<TwoFactorState | null> {
    const { rows } = await exec.query<{ totp_secret_enc: string | null }>(
      `SELECT totp_secret_enc FROM users WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
      [userId],
    );
    return decryptJson<TwoFactorState>(this.key, rows[0]?.totp_secret_enc);
  }

  private async write(exec: SqlExecutor, userId: string, state: TwoFactorState | null): Promise<void> {
    await exec.query('UPDATE users SET totp_secret_enc = $2 WHERE id = $1', [userId, state ? encryptJson(this.key, state) : null]);
  }

  async isEnrolled(userId: string): Promise<boolean> {
    return (await this.read(this.db, userId))?.enrolled === true;
  }

  /** New secret + 10 recovery codes (shown once). Refuses once enrolled: resetting needs an administrator. */
  async beginEnrollment(userId: string, account: string): Promise<{ otpauthUrl: string; recoveryCodes: string[] }> {
    const secret = generateTotpSecret();
    const recoveryCodes = generateRecoveryCodes();
    await this.db.tx(async (tx) => {
      const existing = await this.read(tx, userId, true);
      if (existing?.enrolled) {
        throw new ApiException('FORBIDDEN', 'Two-factor authentication is already set up. Ask an administrator to reset it.', { reason: 'ALREADY_ENROLLED' });
      }
      await this.write(tx, userId, { v: 1, secret, enrolled: false, recovery: recoveryCodes.map((c) => this.recoveryHash(c)), lastStep: -1 });
      await this.audit.record({ actorId: userId, action: 'auth.2fa_enrollment_started', entityType: 'user', entityId: userId }, tx);
    });
    return { otpauthUrl: otpauthUrl({ issuer: ISSUER, account, secret }), recoveryCodes };
  }

  /**
   * Accepts a current TOTP code (also confirms enrolment the first time) or, once enrolled, a
   * one-time recovery code. Repeated failures lock the account's 2FA for 15 minutes.
   */
  async verify(userId: string, code: string): Promise<{ method: 'totp' | 'recovery'; recoveryRemaining: number }> {
    await this.lockout.assertNotLocked(twoFactorScope(userId));
    const input = code.trim();

    const outcome = await this.db.tx(async (tx) => {
      const state = await this.read(tx, userId, true);
      if (!state) throw new ApiException('FORBIDDEN', 'Set up two-factor authentication first.', { reason: 'TWO_FACTOR_NOT_SET_UP' });

      if (/^\d{6}$/.test(input)) {
        const step = verifyTotp(state.secret, input, Date.now(), 1, state.lastStep);
        if (step === null) return null;
        const firstTime = !state.enrolled;
        state.lastStep = step;
        state.enrolled = true;
        await this.write(tx, userId, state);
        if (firstTime) await this.audit.record({ actorId: userId, action: 'auth.2fa_enabled', entityType: 'user', entityId: userId }, tx);
        return { method: 'totp' as const, recoveryRemaining: state.recovery.length };
      }

      const normalised = normalizeRecoveryCode(input);
      if (state.enrolled && RECOVERY_CODE_PATTERN.test(normalised)) {
        const hash = this.recoveryHash(normalised);
        const index = state.recovery.findIndex((h) => safeEqual(h, hash));
        if (index < 0) return null;
        state.recovery.splice(index, 1);
        await this.write(tx, userId, state);
        await this.audit.record({ actorId: userId, action: 'auth.2fa_recovery_code_used', entityType: 'user', entityId: userId, after: { remaining: state.recovery.length } }, tx);
        return { method: 'recovery' as const, recoveryRemaining: state.recovery.length };
      }
      return null;
    });

    if (!outcome) {
      await this.lockout.recordFailure(twoFactorScope(userId), TWO_FACTOR_POLICY);
      throw new ApiException('VALIDATION_FAILED', 'That code is not valid or has expired.', [{ path: 'body.code', message: 'Invalid or expired code' }]);
    }
    await this.lockout.clear(twoFactorScope(userId));
    return outcome;
  }

  /** Administrator reset (lost device and recovery codes). The user must enrol again at next sign-in. */
  async reset(userId: string, actorId: string | null): Promise<void> {
    await this.db.tx(async (tx) => {
      await this.write(tx, userId, null);
      await this.audit.record({ actorId, action: 'auth.2fa_reset', entityType: 'user', entityId: userId }, tx);
    });
  }
}
