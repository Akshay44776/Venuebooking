import type { UserRole } from '@sjbit/shared';
import { ApiException } from '../../common/errors';

export interface RuleActor {
  id: string;
  role: UserRole;
}
export interface RuleTarget {
  id: string;
  role: UserRole;
  isActive: boolean;
}
export interface UserChange {
  role?: UserRole;
  isActive?: boolean;
}

const forbid = (message: string, reason: string): never => {
  throw new ApiException('FORBIDDEN', message, { reason });
};

/**
 * Who may change whom. Pure, so every escalation path is unit-tested.
 *  - Nobody changes their own role, and nobody deactivates themselves.
 *  - Only a SUPER_ADMIN grants SUPER_ADMIN, and only a SUPER_ADMIN edits a SUPER_ADMIN account.
 *  - The last active SUPER_ADMIN cannot be demoted or deactivated (`otherActiveSuperAdmins` = 0).
 * The caller has already checked that the actor is an ADMIN or SUPER_ADMIN (role guard).
 */
export const assertUserChangeAllowed = (actor: RuleActor, target: RuleTarget, change: UserChange, otherActiveSuperAdmins: number): void => {
  const roleChange = change.role !== undefined && change.role !== target.role;
  const deactivating = change.isActive === false && target.isActive;

  if (roleChange && actor.id === target.id) forbid('You cannot change your own role.', 'SELF_ROLE_CHANGE');
  if (change.isActive === false && actor.id === target.id) forbid('You cannot deactivate your own account.', 'SELF_DEACTIVATION');

  if (actor.role !== 'SUPER_ADMIN') {
    if (change.role === 'SUPER_ADMIN') forbid('Only a super admin can grant the SUPER_ADMIN role.', 'SUPER_ADMIN_GRANT');
    if (target.role === 'SUPER_ADMIN') forbid('Only a super admin can change a super admin account.', 'SUPER_ADMIN_TARGET');
  }

  if (target.role === 'SUPER_ADMIN' && target.isActive && (roleChange || deactivating) && otherActiveSuperAdmins < 1) {
    forbid('The last active super admin cannot be demoted or deactivated.', 'LAST_SUPER_ADMIN');
  }
};
