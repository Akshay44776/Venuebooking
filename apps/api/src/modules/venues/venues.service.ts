import { Inject, Injectable } from '@nestjs/common';
import {
  BLOCKING_STATUSES, STORAGE_SERVICE, type StorageService, type UserRole, type VenueDetail, type VenueSummary, type VenueType,
} from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import type { SqlExecutor } from '../booking-state/booking-state-machine';
import { decodeCursor, encodeCursor, likePattern } from '../users/cursor';
import { VenueAccessService } from './venue-access.service';
import {
  adminOnlyFieldsIn, assertVenueTiming, cleanAmenities, cleanFloorPlan, sanitizeLine, sanitizeText, type Zone,
} from './venue-rules';

interface VenueRow {
  id: string;
  slug: string;
  name: string;
  type: VenueType;
  capacity: number;
  description: string | null;
  amenities: string[];
  rules: string | null;
  floor_plan: Zone[] | null;
  owner_department_id: string | null;
  owning_institutions: string[];
  base_price_paise: string;
  deposit_paise: string;
  deposit_before_approval: boolean;
  open_time: string;
  close_time: string;
  buffer_minutes: number;
  min_minutes: number;
  max_minutes: number;
  advance_days: number;
  is_active: boolean;
}

interface MediaRow {
  id: string;
  kind: 'PHOTO' | 'PANORAMA' | 'MODEL';
  storage_key: string;
  alt: string;
  sort_order: number;
  is_cover: boolean;
}

interface SummaryRow {
  id: string;
  slug: string;
  name: string;
  type: VenueType;
  capacity: number;
  amenities: string[];
  base_price_paise: string;
  cover_key: string | null;
  cover_alt: string | null;
}

const VENUE_COLUMNS = `id, slug, name, type, capacity, description, amenities, rules, floor_plan, owner_department_id, owning_institutions,
  base_price_paise::text AS base_price_paise, deposit_paise::text AS deposit_paise, deposit_before_approval,
  to_char(open_time, 'HH24:MI') AS open_time, to_char(close_time, 'HH24:MI') AS close_time,
  buffer_minutes, min_minutes, max_minutes, advance_days, is_active`;

export type VenueWriteBody = Omit<VenueDetail, 'id' | 'media'>;

export interface ListVenuesQuery {
  cursor?: string;
  limit: number;
  type?: VenueType;
  minCapacity?: number;
  q?: string;
}

/** Venue field -> database column. The ONLY place a request key becomes SQL, so keys are never interpolated from input. */
const COLUMN_FOR: Record<keyof VenueWriteBody, string> = {
  slug: 'slug', name: 'name', type: 'type', capacity: 'capacity', description: 'description', amenities: 'amenities', rules: 'rules',
  floorPlan: 'floor_plan', ownerDepartmentId: 'owner_department_id', owningInstitutions: 'owning_institutions',
  basePricePaise: 'base_price_paise', depositPaise: 'deposit_paise', depositBeforeApproval: 'deposit_before_approval',
  openTime: 'open_time', closeTime: 'close_time', bufferMinutes: 'buffer_minutes', minMinutes: 'min_minutes',
  maxMinutes: 'max_minutes', advanceDays: 'advance_days', isActive: 'is_active',
};
const CAST_FOR: Partial<Record<keyof VenueWriteBody, string>> = {
  type: '::venue_type', amenities: '::jsonb', floorPlan: '::jsonb', owningInstitutions: '::jsonb', openTime: '::time', closeTime: '::time',
};
const JSON_FIELDS = new Set<keyof VenueWriteBody>(['amenities', 'floorPlan', 'owningInstitutions']);

/** Roles that may sit on an approval chain. */
const CHAIN_ROLES: readonly UserRole[] = ['FACULTY', 'HOD', 'VENUE_MANAGER', 'ADMIN'];

const toRowValues = (body: Partial<VenueWriteBody>): Partial<VenueWriteBody> => {
  const out: Partial<VenueWriteBody> = { ...body };
  if (body.name !== undefined) out.name = sanitizeLine(body.name);
  if (body.description !== undefined) out.description = sanitizeText(body.description);
  if (body.rules !== undefined) out.rules = sanitizeText(body.rules);
  if (body.amenities !== undefined) out.amenities = cleanAmenities(body.amenities);
  if (body.floorPlan !== undefined) out.floorPlan = cleanFloorPlan(body.floorPlan);
  if (body.owningInstitutions !== undefined) out.owningInstitutions = body.owningInstitutions.map(sanitizeLine).filter(Boolean);
  return out;
};

const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';
const isForeignKeyViolation = (err: unknown) => (err as { code?: string }).code === '23503';

@Injectable()
export class VenuesService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly access: VenueAccessService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  // ---------------------------------------------------------------- reads (public, and the read service other phases use)

  async list(query: ListVenuesQuery): Promise<{ items: VenueSummary[]; nextCursor: string | null }> {
    const params: unknown[] = [];
    const where: string[] = ['v.is_active', 'v.deleted_at IS NULL'];
    if (query.type) {
      params.push(query.type);
      where.push(`v.type = $${params.length}::venue_type`);
    }
    if (query.minCapacity !== undefined) {
      params.push(query.minCapacity);
      where.push(`v.capacity >= $${params.length}`);
    }
    if (query.q?.trim()) {
      params.push(likePattern(query.q.trim()));
      where.push(`(v.name ILIKE $${params.length} OR v.description ILIKE $${params.length} OR v.amenities::text ILIKE $${params.length})`);
    }
    const cursor = decodeCursor(query.cursor, 2);
    if (cursor) {
      params.push(String(cursor[0]), String(cursor[1]));
      where.push(`(v.name, v.id) > ($${params.length - 1}, $${params.length}::uuid)`);
    }
    params.push(query.limit + 1);
    const { rows } = await this.db.query<SummaryRow>(
      `SELECT v.id, v.slug, v.name, v.type, v.capacity, v.amenities, v.base_price_paise::text AS base_price_paise,
              c.storage_key AS cover_key, c.alt AS cover_alt
         FROM venues v
         LEFT JOIN LATERAL (
           SELECT m.storage_key, m.alt FROM venue_media m
            WHERE m.venue_id = v.id AND m.kind = 'PHOTO'
            ORDER BY m.is_cover DESC, m.sort_order, m.created_at LIMIT 1
         ) c ON true
        WHERE ${where.join(' AND ')}
        ORDER BY v.name, v.id LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.toSummary(r)),
      nextCursor: rows.length > query.limit && last ? encodeCursor([last.name, last.id]) : null,
    };
  }

  /** Public detail by slug. Inactive and deleted venues are not found. */
  async getBySlug(slug: string): Promise<VenueDetail> {
    const { rows } = await this.db.query<VenueRow>(`SELECT ${VENUE_COLUMNS} FROM venues WHERE slug = $1 AND is_active AND deleted_at IS NULL`, [slug]);
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Venue not found');
    return this.toDetail(row, await this.mediaFor(this.db, row.id));
  }

  /** For other phases (availability, bookings). Pass includeInactive for admin-side use. */
  async findById(id: string, opts: { includeInactive?: boolean } = {}): Promise<VenueDetail | null> {
    const { rows } = await this.db.query<VenueRow>(
      `SELECT ${VENUE_COLUMNS} FROM venues WHERE id = $1 AND deleted_at IS NULL ${opts.includeInactive ? '' : 'AND is_active'}`,
      [id],
    );
    const row = rows[0];
    return row ? this.toDetail(row, await this.mediaFor(this.db, row.id)) : null;
  }

  // ---------------------------------------------------------------- writes

  async create(actor: Principal, body: VenueWriteBody, ctx: RequestContext = {}): Promise<VenueDetail> {
    const clean = toRowValues(body) as VenueWriteBody;
    assertVenueTiming(clean);
    const keys = Object.keys(COLUMN_FOR) as (keyof VenueWriteBody)[];
    const columns = keys.map((k) => COLUMN_FOR[k]);
    const values = keys.map((k) => this.dbValue(k, clean[k]));
    const placeholders = keys.map((k, i) => `$${i + 1}${CAST_FOR[k] ?? ''}`);
    try {
      const id = await this.db.tx(async (tx) => {
        const { rows } = await tx.query<{ id: string }>(`INSERT INTO venues (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`, values);
        const newId = (rows[0] as { id: string }).id;
        await this.audit.record(
          { actorId: actor.id, action: 'venue.created', entityType: 'venue', entityId: newId, after: this.auditView(clean), ip: ctx.ip, userAgent: ctx.userAgent },
          tx,
        );
        return newId;
      });
      return (await this.findById(id, { includeInactive: true })) as VenueDetail;
    } catch (err) {
      throw this.translateWriteError(err);
    }
  }

  /**
   * Admins may change anything; a venue manager (assigned venues) or HOD (department venues) may
   * change descriptive details only. Prices, deposits, ownership, slug and visibility stay with admins.
   */
  async update(actor: Principal, id: string, body: Partial<VenueWriteBody>, ctx: RequestContext = {}): Promise<VenueDetail> {
    if (Object.keys(body).length === 0) throw new ApiException('VALIDATION_FAILED', 'Nothing to change', [{ path: 'body', message: 'Provide at least one field' }]);
    await this.access.assertCanEdit(actor, id);
    const isAdmin = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
    const restricted = isAdmin ? [] : adminOnlyFieldsIn(body as Record<string, unknown>);
    if (restricted.length > 0) {
      throw new ApiException('FORBIDDEN', 'Only an administrator can change these fields.', { reason: 'ADMIN_ONLY_FIELDS', fields: restricted });
    }
    const clean = toRowValues(body);
    try {
      await this.db.tx(async (tx) => {
        const { rows } = await tx.query<VenueRow>(`SELECT ${VENUE_COLUMNS} FROM venues WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
        const current = rows[0];
        if (!current) throw new ApiException('NOT_FOUND', 'Venue not found');
        assertVenueTiming({
          openTime: clean.openTime ?? current.open_time,
          closeTime: clean.closeTime ?? current.close_time,
          minMinutes: clean.minMinutes ?? current.min_minutes,
          maxMinutes: clean.maxMinutes ?? current.max_minutes,
        });
        const keys = (Object.keys(clean) as (keyof VenueWriteBody)[]).filter((k) => k in COLUMN_FOR && clean[k] !== undefined);
        const params: unknown[] = [id];
        const sets = keys.map((k) => {
          params.push(this.dbValue(k, clean[k]));
          return `${COLUMN_FOR[k]} = $${params.length}${CAST_FOR[k] ?? ''}`;
        });
        sets.push('updated_at = now()');
        await tx.query(`UPDATE venues SET ${sets.join(', ')} WHERE id = $1`, params);
        const before = this.toDetail(current, []);
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'venue.updated',
            entityType: 'venue',
            entityId: id,
            before: this.auditView(before, keys),
            after: this.auditView(clean, keys),
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
          tx,
        );
      });
      return (await this.findById(id, { includeInactive: true })) as VenueDetail;
    } catch (err) {
      throw this.translateWriteError(err);
    }
  }

  /** Soft delete. Refused while the venue still has live or future bookings. */
  async softDelete(actor: Principal, id: string, ctx: RequestContext = {}): Promise<void> {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') throw new ApiException('FORBIDDEN', 'Only an administrator can delete a venue');
    await this.db.tx(async (tx) => {
      const found = await tx.query<{ slug: string }>('SELECT slug FROM venues WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!found.rows[0]) throw new ApiException('NOT_FOUND', 'Venue not found');
      const live = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM bookings WHERE venue_id = $1 AND status = ANY($2::booking_status[]) AND upper(time_range) > now()`,
        [id, [...BLOCKING_STATUSES]],
      );
      if ((live.rows[0]?.n ?? 0) > 0) {
        throw new ApiException('INVALID_STATE_TRANSITION', 'This venue still has active or upcoming bookings. Cancel or move them first.', { reason: 'HAS_ACTIVE_BOOKINGS' });
      }
      await tx.query('UPDATE venues SET deleted_at = now(), is_active = false, updated_at = now() WHERE id = $1', [id]);
      await this.audit.record(
        { actorId: actor.id, action: 'venue.deleted', entityType: 'venue', entityId: id, before: { slug: found.rows[0].slug }, ip: ctx.ip, userAgent: ctx.userAgent },
        tx,
      );
    });
  }

  /**
   * Replaces a venue's approval chain (ADMIN only). Service-level only: the frozen contract has no
   * route for it yet (see docs/contract-requests/phase-1.md).
   */
  async setApprovalSteps(actor: Principal, venueId: string, steps: { role: UserRole; departmentScope?: string | null }[], ctx: RequestContext = {}): Promise<void> {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') throw new ApiException('FORBIDDEN', 'Only an administrator can change the approval chain');
    if (steps.length < 1 || steps.length > 6) throw new ApiException('VALIDATION_FAILED', 'An approval chain has 1 to 6 steps');
    if (steps.some((s) => !CHAIN_ROLES.includes(s.role))) throw new ApiException('VALIDATION_FAILED', 'Invalid role in approval chain');
    try {
      await this.db.tx(async (tx) => {
        const venue = await tx.query<{ owner_department_id: string | null }>('SELECT owner_department_id FROM venues WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [venueId]);
        if (!venue.rows[0]) throw new ApiException('NOT_FOUND', 'Venue not found');
        const before = await tx.query('SELECT step_order, role, department_scope FROM venue_approval_steps WHERE venue_id = $1 ORDER BY step_order', [venueId]);
        await tx.query('DELETE FROM venue_approval_steps WHERE venue_id = $1', [venueId]);
        for (const [i, step] of steps.entries()) {
          const scope = step.role === 'HOD' ? (step.departmentScope ?? venue.rows[0].owner_department_id) : null;
          await tx.query('INSERT INTO venue_approval_steps (venue_id, step_order, role, department_scope) VALUES ($1, $2, $3::user_role, $4)', [venueId, i + 1, step.role, scope]);
        }
        await this.audit.record(
          { actorId: actor.id, action: 'venue.approval_chain_set', entityType: 'venue', entityId: venueId, before: before.rows, after: steps, ip: ctx.ip, userAgent: ctx.userAgent },
          tx,
        );
      });
    } catch (err) {
      throw this.translateWriteError(err);
    }
  }

  /** Replaces the venue's managers (ADMIN only). Every id must be an active VENUE_MANAGER. */
  async setManagers(actor: Principal, venueId: string, userIds: string[], ctx: RequestContext = {}): Promise<void> {
    if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') throw new ApiException('FORBIDDEN', 'Only an administrator can assign venue managers');
    const unique = [...new Set(userIds)];
    await this.db.tx(async (tx) => {
      const venue = await tx.query('SELECT 1 FROM venues WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [venueId]);
      if (!venue.rows[0]) throw new ApiException('NOT_FOUND', 'Venue not found');
      if (unique.length > 0) {
        const ok = await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM users WHERE id = ANY($1::uuid[]) AND role = 'VENUE_MANAGER' AND is_active AND deleted_at IS NULL`,
          [unique],
        );
        if ((ok.rows[0]?.n ?? 0) !== unique.length) {
          throw new ApiException('VALIDATION_FAILED', 'Every venue manager must be an active user with the VENUE_MANAGER role');
        }
      }
      const before = await tx.query<{ user_id: string }>('SELECT user_id FROM venue_managers WHERE venue_id = $1', [venueId]);
      await tx.query('DELETE FROM venue_managers WHERE venue_id = $1', [venueId]);
      for (const userId of unique) await tx.query('INSERT INTO venue_managers (venue_id, user_id) VALUES ($1, $2)', [venueId, userId]);
      await this.audit.record(
        { actorId: actor.id, action: 'venue.managers_set', entityType: 'venue', entityId: venueId, before: before.rows.map((r) => r.user_id), after: unique, ip: ctx.ip, userAgent: ctx.userAgent },
        tx,
      );
    });
  }

  // ---------------------------------------------------------------- helpers

  private dbValue(key: keyof VenueWriteBody, value: unknown): unknown {
    if (value === undefined) return null;
    if (JSON_FIELDS.has(key)) return value === null ? null : JSON.stringify(value);
    return value;
  }

  /** Audit entries hold settings only (no personal data), limited to the fields that changed when known. */
  private auditView(source: object, keys?: readonly string[]): Record<string, unknown> {
    const src = source as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of keys ?? Object.keys(COLUMN_FOR)) if (k in src) out[k] = src[k];
    return out;
  }

  private translateWriteError(err: unknown): unknown {
    if (isUniqueViolation(err)) return new ApiException('VALIDATION_FAILED', 'That slug is already used by another venue', [{ path: 'body.slug', message: 'Slug already in use' }]);
    if (isForeignKeyViolation(err)) return new ApiException('VALIDATION_FAILED', 'Unknown department', [{ path: 'body.ownerDepartmentId', message: 'Unknown department' }]);
    return err;
  }

  private async mediaFor(exec: SqlExecutor, venueId: string): Promise<VenueDetail['media']> {
    const { rows } = await exec.query<MediaRow>(
      'SELECT id, kind, storage_key, alt, sort_order, is_cover FROM venue_media WHERE venue_id = $1 ORDER BY is_cover DESC, sort_order, created_at',
      [venueId],
    );
    return rows.map((m) => ({ id: m.id, kind: m.kind, url: this.storage.publicUrl(m.storage_key), alt: m.alt, sortOrder: m.sort_order, isCover: m.is_cover }));
  }

  private toSummary(r: SummaryRow): VenueSummary {
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      coverUrl: r.cover_key ? this.storage.publicUrl(r.cover_key) : null,
      coverAlt: r.cover_key ? r.cover_alt : null,
      amenities: Array.isArray(r.amenities) ? r.amenities : [],
      basePricePaise: Number(r.base_price_paise),
    };
  }

  private toDetail(r: VenueRow, media: VenueDetail['media']): VenueDetail {
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      description: r.description,
      amenities: Array.isArray(r.amenities) ? r.amenities : [],
      rules: r.rules,
      floorPlan: r.floor_plan,
      ownerDepartmentId: r.owner_department_id,
      owningInstitutions: Array.isArray(r.owning_institutions) ? r.owning_institutions : [],
      basePricePaise: Number(r.base_price_paise),
      depositPaise: Number(r.deposit_paise),
      depositBeforeApproval: r.deposit_before_approval,
      openTime: r.open_time,
      closeTime: r.close_time,
      bufferMinutes: r.buffer_minutes,
      minMinutes: r.min_minutes,
      maxMinutes: r.max_minutes,
      advanceDays: r.advance_days,
      isActive: r.is_active,
      media,
    };
  }
}
