import type { UserRole } from '@sjbit/shared';

/**
 * Human-readable permission names returned by GET /me so the web app can show or hide controls.
 * They are a UI hint only. The API never trusts them: every endpoint still checks the role (and the
 * record owner) on the server.
 */
const BASE = ['venues:view', 'bookings:create', 'bookings:view-own', 'notifications:view', 'feedback:create'] as const;
const APPROVER = ['approvals:decide'] as const;
const GATE = ['checkin:scan', 'bookings:no-show', 'damage-reports:create'] as const;
const ADMIN = [
  'admin:users', 'admin:venues', 'admin:media', 'admin:site-assets', 'admin:reports', 'admin:settings', 'admin:audit-log', 'refunds:create',
] as const;

const BY_ROLE: Record<UserRole, readonly string[]> = {
  STUDENT: [...BASE],
  CLUB_LEAD: [...BASE, 'bookings:book-for-club'],
  FACULTY: [...BASE, ...APPROVER, 'bookings:sponsor'],
  HOD: [...BASE, ...APPROVER, 'venues:edit-department'],
  VENUE_MANAGER: [...BASE, ...APPROVER, ...GATE, 'venues:edit-assigned', 'media:manage-assigned'],
  ADMIN: [...BASE, ...APPROVER, ...GATE, ...ADMIN],
  SUPER_ADMIN: [...BASE, ...APPROVER, ...GATE, ...ADMIN, 'admin:grant-super-admin'],
};

export const permissionsFor = (role: UserRole): string[] => [...BY_ROLE[role]];
