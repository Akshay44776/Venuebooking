export const DEFAULT_RETURN_TO = '/venues';
const BASE = 'http://return.invalid';

const hasControlOrBackslash = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f || c === 0x5c) return true;
  }
  return false;
};

/**
 * Login return URL. Only same-site paths are accepted. The API also always redirects to
 * APP_URL + path (never to a bare user-supplied URL), so a failure here still cannot leave the site.
 */
export const safeReturnTo = (value: unknown, fallback: string = DEFAULT_RETURN_TO): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 300) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  // Backslashes are treated as slashes by browsers ("/\evil.com"); control characters hide payloads.
  if (hasControlOrBackslash(value)) return fallback;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return fallback;
    const normalised = `${url.pathname}${url.search}${url.hash}`;
    return normalised.startsWith('//') ? fallback : normalised;
  } catch {
    return fallback;
  }
};
