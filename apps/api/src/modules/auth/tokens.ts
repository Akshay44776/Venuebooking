import { jwtVerify, SignJWT } from 'jose';

/** Same algorithm and audience as the Phase 0 AuthGuard (common/auth.ts), which verifies these tokens. */
const ALG = 'HS256';
const AUDIENCE = 'sjbit-api';
const key = (secret: string) => new TextEncoder().encode(secret);

export interface AccessClaims {
  sub: string;
  /** True once this session family completed TOTP. Enforced by TwoFactorInterceptor. */
  mfa: boolean;
  /** Token family (session lineage) so 2FA state and logout can find the session. */
  fam: string | null;
}

export const signSessionAccessToken = (input: { userId: string; family: string; mfa: boolean }, secret: string, ttlSeconds: number): Promise<string> =>
  new SignJWT({ mfa: input.mfa, fam: input.family })
    .setProtectedHeader({ alg: ALG })
    .setSubject(input.userId)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
    .sign(key(secret));

export const readAccessClaims = async (token: unknown, secret: string): Promise<AccessClaims | null> => {
  if (typeof token !== 'string' || token.length === 0) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: [ALG], audience: AUDIENCE });
    if (typeof payload.sub !== 'string') return null;
    return { sub: payload.sub, mfa: payload.mfa === true, fam: typeof payload.fam === 'string' ? payload.fam : null };
  } catch {
    return null;
  }
};
