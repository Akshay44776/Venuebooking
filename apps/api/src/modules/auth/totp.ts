/**
 * RFC 6238 TOTP (HMAC-SHA1, 30 s step, 6 digits), written against node:crypto so there is no
 * dependency whose API could drift. Verified against the RFC 4226 / 6238 test vectors in
 * test/unit/totp.test.ts.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_SECONDS = 30;

export const base32Encode = (buf: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (input: string): Buffer => {
  const clean = input.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
};

export const generateTotpSecret = (): string => base32Encode(randomBytes(20));

export const hotp = (secret: Buffer, counter: number, digits = 6): string => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const offset = (h[19] as number) & 0x0f;
  const bin =
    (((h[offset] as number) & 0x7f) << 24) |
    (((h[offset + 1] as number) & 0xff) << 16) |
    (((h[offset + 2] as number) & 0xff) << 8) |
    ((h[offset + 3] as number) & 0xff);
  return String(bin % 10 ** digits).padStart(digits, '0');
};

export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);

const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Returns the matched time step, or null. `lastStep` blocks replay: a code for a step that was
 * already used (or any earlier step) is refused. `window` allows clock drift of +/- N steps.
 */
export const verifyTotp = (secretBase32: string, token: string, nowMs: number, window = 1, lastStep = -1): number | null => {
  if (!/^\d{6}$/.test(token)) return null;
  const secret = base32Decode(secretBase32);
  const current = totpStep(nowMs);
  let matched: number | null = null;
  for (let step = current - window; step <= current + window; step++) {
    if (step <= lastStep) continue;
    if (eq(hotp(secret, step), token) && matched === null) matched = step;
  }
  return matched;
};

export const otpauthUrl = (input: { issuer: string; account: string; secret: string }): string => {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  return `otpauth://totp/${label}?secret=${input.secret}&issuer=${encodeURIComponent(input.issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
};

/** XXXXX-XXXXX from the base32 alphabet (50 bits each). Shown once, stored only as a keyed hash. */
export const generateRecoveryCodes = (count = 10): string[] =>
  Array.from({ length: count }, () => {
    const pick = () => Array.from({ length: 5 }, () => B32[randomInt(32)]).join('');
    return `${pick()}-${pick()}`;
  });

export const RECOVERY_CODE_PATTERN = /^[A-Z2-7]{5}-[A-Z2-7]{5}$/;
export const normalizeRecoveryCode = (code: string): string => code.trim().toUpperCase();
