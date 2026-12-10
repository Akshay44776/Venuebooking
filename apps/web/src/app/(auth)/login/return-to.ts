/**
 * Login return URL, web side. Mirrors apps/api/src/modules/auth/return-to.ts (the API re-checks it,
 * so this is defence in depth, not the only gate). Only same-site paths are accepted: no scheme,
 * no host, no protocol-relative "//", no backslashes or control characters, and never the login
 * pages themselves (that would bounce the person straight back to the sign-in screen).
 */
export const DEFAULT_RETURN_TO = '/venues';
const BASE = 'http://return.invalid';

const hasControlOrBackslash = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
};

export function safeReturnTo(value: unknown, fallback: string = DEFAULT_RETURN_TO): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 300) return fallback;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback;
  if (hasControlOrBackslash(candidate)) return fallback;
  try {
    const url = new URL(candidate, BASE);
    if (url.origin !== BASE) return fallback;
    if (url.pathname === '/login' || url.pathname.startsWith('/login/')) return fallback;
    const normalised = `${url.pathname}${url.search}${url.hash}`;
    return normalised.startsWith('//') ? fallback : normalised;
  } catch {
    return fallback;
  }
}
