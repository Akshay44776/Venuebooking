import { Injectable } from '@nestjs/common';
import type { SqlExecutor } from '../modules/booking-state/booking-state-machine';
import { Db } from './infra.module';

export interface AuditEntryInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Append-only audit writer. Admin, payment and state-change paths must record an entry here.
 * Pass `tx` when writing inside an existing database transaction so the audit row commits atomically.
 */
@Injectable()
export class AuditService {
  constructor(private readonly db: Db) {}

  async record(entry: AuditEntryInput, tx?: SqlExecutor): Promise<void> {
    const exec: SqlExecutor = tx ?? this.db;
    await exec.query(
      `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, before, after, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
      [
        entry.actorId,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.before === undefined ? null : JSON.stringify(entry.before),
        entry.after === undefined ? null : JSON.stringify(entry.after),
        entry.ip ?? null,
        entry.userAgent ?? null,
      ],
    );
  }
}
