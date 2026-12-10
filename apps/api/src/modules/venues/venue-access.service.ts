import { Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';

/**
 * The record-level rule for venue changes (the role guard alone is not enough):
 *   ADMIN / SUPER_ADMIN  any venue
 *   VENUE_MANAGER        only venues they are assigned to (venue_managers)
 *   HOD                  only venues owned by their own department
 * Everyone else: no.
 */
@Injectable()
export class VenueAccessService {
  constructor(private readonly db: Db) {}

  async canEdit(user: Principal, venueId: string): Promise<boolean> {
    if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') {
      const { rows } = await this.db.query('SELECT 1 FROM venues WHERE id = $1 AND deleted_at IS NULL', [venueId]);
      return rows.length > 0;
    }
    if (user.role === 'VENUE_MANAGER') {
      const { rows } = await this.db.query(
        `SELECT 1 FROM venue_managers m JOIN venues v ON v.id = m.venue_id
          WHERE m.venue_id = $1 AND m.user_id = $2 AND v.deleted_at IS NULL`,
        [venueId, user.id],
      );
      return rows.length > 0;
    }
    if (user.role === 'HOD' && user.departmentId) {
      const { rows } = await this.db.query('SELECT 1 FROM venues WHERE id = $1 AND owner_department_id = $2 AND deleted_at IS NULL', [venueId, user.departmentId]);
      return rows.length > 0;
    }
    return false;
  }

  /** Admins get NOT_FOUND for a missing venue; everyone else gets FORBIDDEN so ids cannot be probed. */
  async assertCanEdit(user: Principal, venueId: string): Promise<void> {
    if (await this.canEdit(user, venueId)) return;
    const isAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
    throw isAdmin ? new ApiException('NOT_FOUND', 'Venue not found') : new ApiException('FORBIDDEN', 'You cannot change this venue');
  }
}
