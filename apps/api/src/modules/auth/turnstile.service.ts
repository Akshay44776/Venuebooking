import { Inject, Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { AUTH_CONFIG, type AuthConfig } from './auth.config';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Cloudflare Turnstile verification for ANY public (signed-out) form. Phase 1 itself has no public
 * form (sign-in is a Google redirect), so nothing calls this yet; later public forms must call
 * `assert()` before doing any work.
 *
 * Fails closed in production when no secret is configured. In development and tests, with no
 * secret set, it passes so local work is not blocked.
 */
@Injectable()
export class TurnstileService {
  constructor(@Inject(AUTH_CONFIG) private readonly cfg: AuthConfig) {}

  async verify(token: string | undefined, ip?: string): Promise<boolean> {
    if (!this.cfg.turnstileSecret) return this.cfg.nodeEnv !== 'production';
    if (!token || token.length > 2048) return false;
    try {
      const body = new URLSearchParams({ secret: this.cfg.turnstileSecret, response: token });
      if (ip) body.set('remoteip', ip);
      const res = await fetch(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
      if (!res.ok) return false;
      const json = (await res.json()) as { success?: boolean };
      return json.success === true;
    } catch {
      return false;
    }
  }

  async assert(token: string | undefined, ip?: string): Promise<void> {
    if (!(await this.verify(token, ip))) {
      throw new ApiException('VALIDATION_FAILED', 'Human verification failed. Please try again.', [{ path: 'turnstile', message: 'Verification failed' }]);
    }
  }
}
