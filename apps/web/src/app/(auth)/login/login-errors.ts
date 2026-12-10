/**
 * Sign-in error codes the API puts in /login?error=<code> (see auth.controller.ts and
 * identity-policy.ts). The page shows a FIXED message per code and never echoes the URL value,
 * so a crafted link cannot put text on the page. Messages never name the person's email address.
 */
export interface LoginErrorInfo {
  code: string;
  title: string;
  message: string;
}

const MESSAGES = {
  wrong_domain: {
    title: 'Use your college Google account',
    message:
      'That Google account is not an SJBIT account. Choose your college address. Staff invited from another BGS institution must use the address the invitation was sent to.',
  },
  email_unverified: {
    title: 'Email not verified',
    message: 'Google has not verified that email address. Verify it with Google, then try again.',
  },
  invite_expired: {
    title: 'Invitation expired',
    message: 'Your approver invitation has expired. Ask an administrator to send a new one.',
  },
  deactivated: {
    title: 'Account deactivated',
    message: 'This account has been deactivated. Contact an administrator if you think this is a mistake.',
  },
  rate_limited: {
    title: 'Too many attempts',
    message: 'Please wait a few minutes before trying to sign in again.',
  },
  state_invalid: {
    title: 'Sign-in was interrupted',
    message: 'Your sign-in session expired or was interrupted. Please start again.',
  },
  provider_unavailable: {
    title: 'Google sign-in is unavailable',
    message: 'We could not reach Google just now. Try again in a moment.',
  },
  not_configured: {
    title: 'Sign-in is not set up yet',
    message: 'Google sign-in has not been configured on this server. An administrator needs to add the Google credentials.',
  },
  sign_in_failed: {
    title: 'Sign-in failed',
    message: 'We could not sign you in. Please try again, and contact an administrator if it keeps happening.',
  },
} as const satisfies Record<string, { title: string; message: string }>;

export const LOGIN_ERROR_CODES = Object.keys(MESSAGES) as (keyof typeof MESSAGES)[];

export function describeLoginError(raw: string | string[] | null | undefined): LoginErrorInfo | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  // Own-property check: "__proto__", "constructor" and similar must fall back to the generic message.
  const code = (Object.hasOwn(MESSAGES, value) ? value : 'sign_in_failed') as keyof typeof MESSAGES;
  return { code, ...MESSAGES[code] };
}
