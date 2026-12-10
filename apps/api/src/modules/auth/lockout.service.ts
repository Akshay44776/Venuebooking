import { Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { RedisService } from '../../common/infra.module';
import { sha256Hex } from './crypto';

export interface LockoutPolicy {
  /** Failures inside the window that trigger a lock. */
  max: number;
  windowSeconds: number;
  lockSeconds: number;
}

export const SIGN_IN_POLICY: LockoutPolicy = { max: 5, windowSeconds: 15 * 60, lockSeconds: 15 * 60 };
export const TWO_FACTOR_POLICY: LockoutPolicy = { max: 5, windowSeconds: 15 * 60, lockSeconds: 15 * 60 };

/** Scope helpers keep raw emails out of Redis keys. */
export const ipScope = (ip: string) => `ip:${ip}`;
export const emailScope = (email: string) => `email:${sha256Hex(email.trim().toLowerCase()).slice(0, 32)}`;
export const twoFactorScope = (userId: string) => `2fa:${userId}`;

/**
 * Temporary lockout after repeated failures. Redis errors are NOT swallowed: if the counter store
 * is down, sign-in fails closed rather than letting unlimited guesses through.
 */
@Injectable()
export class LockoutService {
  constructor(private readonly redis: RedisService) {}

  async assertNotLocked(scope: string): Promise<void> {
    const locked = await this.redis.client.exists(`lock:${scope}`);
    if (locked) throw new ApiException('RATE_LIMITED', 'Too many failed attempts. Try again in a few minutes.');
  }

  async recordFailure(scope: string, policy: LockoutPolicy = SIGN_IN_POLICY): Promise<{ locked: boolean }> {
    const key = `fail:${scope}`;
    const count = await this.redis.client.incr(key);
    if (count === 1) await this.redis.client.expire(key, policy.windowSeconds);
    if (count >= policy.max) {
      await this.redis.client.set(`lock:${scope}`, '1', 'EX', policy.lockSeconds);
      await this.redis.client.del(key);
      return { locked: true };
    }
    return { locked: false };
  }

  async clear(scope: string): Promise<void> {
    await this.redis.client.del(`fail:${scope}`);
  }
}
