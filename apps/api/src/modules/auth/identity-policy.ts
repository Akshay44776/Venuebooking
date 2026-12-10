/**
 * Who may sign in. This file is pure (no I/O) so every rejection rule is unit-tested.
 *
 * Rules, in order:
 *  1. Google must say the email is verified. Applies to everyone.
 *  2. College address (exactly the allowed domain): the Google `hd` claim must be present and equal
 *     the allowed domain too. A subdomain or look-alike domain is a different domain.
 *  3. Any other address: allowed ONLY if an ADMIN invited it (external_approvers) and the invite
 *     has not expired. No `hd` is required (other BGS institutions use their own domains).
 */
export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  hd?: string;
  name?: string;
}

export interface ExternalInvite {
  email: string;
  venueId: string | null;
  expiresAt: Date;
}

export type RejectReason =
  | 'EMAIL_UNVERIFIED'
  | 'WRONG_DOMAIN'
  | 'HD_MISSING'
  | 'HD_MISMATCH'
  | 'INVITE_EXPIRED'
  | 'DEACTIVATED';

export class IdentityRejected extends Error {
  constructor(readonly reason: RejectReason) {
    super(reason);
    this.name = 'IdentityRejected';
  }
}

export type Admission = { kind: 'domain' } | { kind: 'external'; invite: ExternalInvite };

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

export const emailDomain = (email: string): string => email.slice(email.lastIndexOf('@') + 1).toLowerCase();

export const evaluateIdentity = (
  identity: GoogleIdentity,
  policy: { allowedDomain: string; invite?: ExternalInvite | null; now?: Date },
): Admission => {
  const allowed = policy.allowedDomain.toLowerCase();
  const email = identity.email.trim().toLowerCase();
  const now = policy.now ?? new Date();

  if (identity.emailVerified !== true) throw new IdentityRejected('EMAIL_UNVERIFIED');
  if (!EMAIL_SHAPE.test(email) || email.indexOf('@') !== email.lastIndexOf('@')) throw new IdentityRejected('WRONG_DOMAIN');

  if (emailDomain(email) === allowed) {
    if (!identity.hd) throw new IdentityRejected('HD_MISSING');
    if (identity.hd.trim().toLowerCase() !== allowed) throw new IdentityRejected('HD_MISMATCH');
    return { kind: 'domain' };
  }

  const invite = policy.invite;
  if (!invite || invite.email.toLowerCase() !== email) throw new IdentityRejected('WRONG_DOMAIN');
  if (invite.expiresAt.getTime() <= now.getTime()) throw new IdentityRejected('INVITE_EXPIRED');
  return { kind: 'external', invite };
};

/** Codes the login page understands (?error=...). Never carries the email or Google's raw error. */
export const LOGIN_ERROR_FOR: Record<RejectReason, string> = {
  EMAIL_UNVERIFIED: 'email_unverified',
  WRONG_DOMAIN: 'wrong_domain',
  HD_MISSING: 'wrong_domain',
  HD_MISMATCH: 'wrong_domain',
  INVITE_EXPIRED: 'invite_expired',
  DEACTIVATED: 'deactivated',
};
