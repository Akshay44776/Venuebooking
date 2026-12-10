import { describe, expect, it } from 'vitest';
import {
  decryptJson,
  deriveDataKey,
  encryptJson,
  hmacHex,
  safeEqual,
  sha256Hex,
} from '../../src/modules/auth/crypto';
import { evaluateIdentity, IdentityRejected } from '../../src/modules/auth/identity-policy';
import { DEFAULT_RETURN_TO, safeReturnTo } from '../../src/modules/auth/return-to';
import {
  base32Decode,
  generateRecoveryCodes,
  generateTotpSecret,
  hotp,
  normalizeRecoveryCode,
  otpauthUrl,
  RECOVERY_CODE_PATTERN,
  totpStep,
  verifyTotp,
} from '../../src/modules/auth/totp';

const NOW = new Date('2030-05-01T10:00:00.000Z');
const FUTURE = new Date('2030-06-01T10:00:00.000Z');
const PAST = new Date('2030-04-01T10:00:00.000Z');

describe('Phase 1 identity policy (Google domain + external approver invites)', () => {
  it('admits verified @sjbit.edu.in account when hd claim matches exactly', () => {
    const out = evaluateIdentity(
      { sub: 'g-1', email: 'Alice.Student@sjbit.edu.in', emailVerified: true, hd: 'SJBIT.EDU.IN' },
      { allowedDomain: 'sjbit.edu.in', now: NOW },
    );
    expect(out).toEqual({ kind: 'domain' });
  });

  it('rejects unverified Google email even on the allowed domain', () => {
    expect(() =>
      evaluateIdentity(
        { sub: 'g-2', email: 'student@sjbit.edu.in', emailVerified: false, hd: 'sjbit.edu.in' },
        { allowedDomain: 'sjbit.edu.in', now: NOW },
      ),
    ).toThrowError(new IdentityRejected('EMAIL_UNVERIFIED'));
  });

  it('rejects allowed-domain accounts missing hd or carrying a spoofed hd claim', () => {
    expect(() =>
      evaluateIdentity(
        { sub: 'g-3', email: 'student@sjbit.edu.in', emailVerified: true },
        { allowedDomain: 'sjbit.edu.in', now: NOW },
      ),
    ).toThrowError(new IdentityRejected('HD_MISSING'));

    expect(() =>
      evaluateIdentity(
        { sub: 'g-4', email: 'student@sjbit.edu.in', emailVerified: true, hd: 'evil.example' },
        { allowedDomain: 'sjbit.edu.in', now: NOW },
      ),
    ).toThrowError(new IdentityRejected('HD_MISMATCH'));
  });

  it('rejects subdomain or lookalike domains without an invite', () => {
    for (const badEmail of ['user@mail.sjbit.edu.in', 'user@sjbit.edu.in.evil.com', 'user@gmail.com']) {
      expect(() =>
        evaluateIdentity(
          { sub: 'g-5', email: badEmail, emailVerified: true, hd: 'gmail.com' },
          { allowedDomain: 'sjbit.edu.in', now: NOW },
        ),
      ).toThrowError(new IdentityRejected('WRONG_DOMAIN'));
    }
  });

  it('admits an invited external approver before expiry without requiring hd', () => {
    const invite = { email: 'dean@bgs.edu.in', venueId: null, expiresAt: FUTURE };
    const out = evaluateIdentity(
      { sub: 'ext-1', email: 'Dean@bgs.edu.in', emailVerified: true },
      { allowedDomain: 'sjbit.edu.in', invite, now: NOW },
    );
    expect(out).toEqual({ kind: 'external', invite });
  });

  it('rejects expired external invites with INVITE_EXPIRED', () => {
    const invite = { email: 'dean@bgs.edu.in', venueId: null, expiresAt: PAST };
    expect(() =>
      evaluateIdentity(
        { sub: 'ext-2', email: 'dean@bgs.edu.in', emailVerified: true },
        { allowedDomain: 'sjbit.edu.in', invite, now: NOW },
      ),
    ).toThrowError(new IdentityRejected('INVITE_EXPIRED'));
  });
});

describe('Phase 1 safeReturnTo open-redirect guard', () => {
  it('accepts safe relative paths with query strings and fragments', () => {
    expect(safeReturnTo('/venues')).toBe('/venues');
    expect(safeReturnTo('/venues/main-auditorium?date=2030-05-01#pricing')).toBe(
      '/venues/main-auditorium?date=2030-05-01#pricing',
    );
  });

  it('falls back on external URLs, protocol-relative paths, backslashes, and control characters', () => {
    for (const candidate of [
      '',
      null,
      undefined,
      'https://evil.example/phish',
      'http://localhost:3000/venues',
      '//evil.example/venues',
      '/\\evil.example',
      '/venues\r\nSet-Cookie: a=1',
      'venues',
      `/${'a'.repeat(350)}`,
    ]) {
      expect(safeReturnTo(candidate)).toBe(DEFAULT_RETURN_TO);
    }
  });
});

describe('Phase 1 crypto & TOTP helpers', () => {
  it('encrypts/decrypts JSON with AES-256-GCM and rejects tampering or wrong keys', () => {
    const keyA = deriveDataKey('secret-key-a-for-testing-32bytes!');
    const keyB = deriveDataKey('different-key-b-for-testing-bytes!');
    const blob = encryptJson(keyA, { secret: 'ABCDEF', enrolled: true });
    expect(decryptJson<{ secret: string; enrolled: boolean }>(keyA, blob)).toEqual({
      secret: 'ABCDEF',
      enrolled: true,
    });
    expect(decryptJson(keyB, blob)).toBeNull();
    expect(decryptJson(keyA, `${blob.slice(0, -2)}xx`)).toBeNull();
    expect(decryptJson(keyA, 'not-a-valid-blob')).toBeNull();
    expect(safeEqual(sha256Hex('abc'), sha256Hex('abc'))).toBe(true);
    expect(safeEqual(hmacHex('k', 'msg'), hmacHex('k', 'other'))).toBe(false);
  });

  it('matches RFC 4226 HOTP vectors and enforces TOTP single-use step replay guard', () => {
    // RFC 4226 Appendix D test vector (ASCII "12345678901234567890")
    const rfcSecret = Buffer.from('12345678901234567890', 'ascii');
    expect(hotp(rfcSecret, 0)).toBe('755224');
    expect(hotp(rfcSecret, 1)).toBe('287082');
    expect(hotp(rfcSecret, 2)).toBe('359152');

    const secret = generateTotpSecret();
    const nowMs = 1_900_000_000_000;
    const step = totpStep(nowMs);
    expect(otpauthUrl({ issuer: 'SJBIT Venue Booking', account: 'admin@sjbit.edu.in', secret })).toContain('otpauth://totp/');

    const rawSecret = base32Decode(secret);
    const validCode = hotp(rawSecret, step);
    const driftCode = hotp(rawSecret, step - 1);
    expect(verifyTotp(secret, validCode, nowMs)).toBe(step);
    // Replay guard blocks same step or earlier step once step is consumed
    expect(verifyTotp(secret, validCode, nowMs, 1, step)).toBeNull();
    expect(verifyTotp(secret, driftCode, nowMs, 1, step)).toBeNull();
    // Next time step still works
    expect(verifyTotp(secret, hotp(rawSecret, step + 1), nowMs, 1, step)).toBe(step + 1);

    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    for (const code of codes) {
      expect(code).toMatch(RECOVERY_CODE_PATTERN);
      expect(normalizeRecoveryCode(`  ${code.toLowerCase()} `)).toBe(code);
    }
    expect(verifyTotp(secret, 'not-6', nowMs)).toBeNull();
  });
});
