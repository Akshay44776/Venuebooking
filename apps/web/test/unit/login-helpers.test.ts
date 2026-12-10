import { describe, expect, it } from 'vitest';
import { describeLoginError, LOGIN_ERROR_CODES } from '@/app/(auth)/login/login-errors';
import { DEFAULT_RETURN_TO, safeReturnTo } from '@/app/(auth)/login/return-to';

describe('safeReturnTo (no open redirect)', () => {
  it('keeps same-site paths, query and hash', () => {
    expect(safeReturnTo('/venues/main-auditorium?x=1#panel')).toBe('/venues/main-auditorium?x=1#panel');
    expect(safeReturnTo('/book')).toBe('/book');
  });

  it.each([
    'https://evil.example/steal',
    'http://evil.example',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'venues',
    '',
    '/ok\nLocation: https://evil.example',
    '/ok\u0000',
  ])('falls back for %j', (value) => {
    expect(safeReturnTo(value)).toBe(DEFAULT_RETURN_TO);
  });

  it('falls back for non-strings, over-long values and the login pages themselves', () => {
    expect(safeReturnTo(undefined)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(42)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(`/${'a'.repeat(400)}`)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo('/login')).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo('/login/two-factor?returnTo=/book')).toBe(DEFAULT_RETURN_TO);
  });

  it('uses the first value when the parameter is repeated, and honours a custom fallback', () => {
    expect(safeReturnTo(['/book', 'https://evil.example'])).toBe('/book');
    expect(safeReturnTo('//evil.example', '/home')).toBe('/home');
  });
});

describe('describeLoginError (fixed messages only)', () => {
  it('returns nothing when there is no error', () => {
    expect(describeLoginError(undefined)).toBeNull();
    expect(describeLoginError(null)).toBeNull();
    expect(describeLoginError('')).toBeNull();
  });

  it('describes every code the API can send', () => {
    for (const code of [
      'wrong_domain',
      'email_unverified',
      'invite_expired',
      'deactivated',
      'rate_limited',
      'state_invalid',
      'provider_unavailable',
      'not_configured',
      'sign_in_failed',
    ]) {
      expect(LOGIN_ERROR_CODES).toContain(code);
      const info = describeLoginError(code);
      expect(info?.code).toBe(code);
      expect(info?.title.length).toBeGreaterThan(0);
      expect(info?.message.length).toBeGreaterThan(0);
    }
  });

  it('never echoes attacker text and treats prototype keys as unknown', () => {
    for (const hostile of ['<script>alert(1)</script>', '__proto__', 'constructor', 'toString', 'someone@sjbit.edu.in']) {
      const info = describeLoginError(hostile);
      expect(info?.code).toBe('sign_in_failed');
      expect(`${info?.title} ${info?.message}`).not.toContain(hostile);
    }
  });

  it('keeps messages free of markup and email addresses', () => {
    for (const code of LOGIN_ERROR_CODES) {
      const info = describeLoginError(code);
      expect(`${info?.title} ${info?.message}`).not.toMatch(/[<>@]/);
    }
  });

  it('reads the first value of a repeated parameter', () => {
    expect(describeLoginError(['rate_limited', 'wrong_domain'])?.code).toBe('rate_limited');
  });
});
