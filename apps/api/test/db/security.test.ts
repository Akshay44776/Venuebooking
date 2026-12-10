import { afterAll, describe, expect, it } from 'vitest';
import {
  APPROVAL_DECISIONS,
  BLOCKING_STATUSES,
  BOOKING_STATUSES,
  MEDIA_KINDS,
  NOTIFICATION_CHANNELS,
  PAYMENT_KINDS,
  PAYMENT_STATUSES,
  SCAN_STATUSES,
  USER_ROLES,
  VENUE_TYPES,
} from '@sjbit/shared';
import { appPool, ownerPool } from './helpers';

const owner = ownerPool();
const app = appPool(3);
afterAll(async () => {
  await app.end();
  await owner.end();
});

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

describe('audit_log is append-only', () => {
  it('the app role can INSERT and SELECT', async () => {
    await app.query(`INSERT INTO audit_log (action, entity_type, entity_id) VALUES ('test.insert','test','1')`);
    const { rows } = await app.query(`SELECT id FROM audit_log WHERE action = 'test.insert'`);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('the app role cannot UPDATE, DELETE or TRUNCATE (permission denied)', async () => {
    expect(await code(app.query(`UPDATE audit_log SET action = 'tampered'`))).toBe('42501');
    expect(await code(app.query(`DELETE FROM audit_log`))).toBe('42501');
    expect(await code(app.query(`TRUNCATE audit_log`))).toBe('42501');
  });

  it('even the table OWNER cannot UPDATE, DELETE or TRUNCATE (triggers)', async () => {
    expect(await code(owner.query(`UPDATE audit_log SET action = 'tampered'`))).toBe('42501');
    expect(await code(owner.query(`DELETE FROM audit_log`))).toBe('42501');
    expect(await code(owner.query(`TRUNCATE audit_log`))).toBe('42501');
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'tampered'`);
    expect(rows[0].n).toBe(0);
  });
});

describe('least privilege', () => {
  it('app role is not a superuser and cannot create roles, databases or tables', async () => {
    const { rows } = await app.query(`SELECT rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user`);
    expect(rows[0]).toEqual({ rolsuper: false, rolcreaterole: false, rolcreatedb: false });
    expect(await code(app.query(`CREATE TABLE should_not_exist (id int)`))).toBe('42501');
    expect(await code(app.query(`DROP TABLE users`))).toBe('42501');
  });

  it('users, venues, bookings, payments, refunds, invoices and approvals are soft-delete / never hard-deleted', async () => {
    for (const t of ['users', 'venues', 'bookings', 'payments', 'refunds', 'invoices', 'approvals']) {
      expect(await code(app.query(`DELETE FROM ${t}`)), t).toBe('42501');
    }
  });
});

describe('database and shared package agree', () => {
  const enumLabels = async (name: string) =>
    (await owner.query<{ e: string }>(
      `SELECT e.enumlabel AS e FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
      [name],
    )).rows.map((r) => r.e);

  it.each([
    ['user_role', USER_ROLES],
    ['venue_type', VENUE_TYPES],
    ['booking_status', BOOKING_STATUSES],
    ['media_kind', MEDIA_KINDS],
    ['approval_decision', APPROVAL_DECISIONS],
    ['payment_kind', PAYMENT_KINDS],
    ['payment_status', PAYMENT_STATUSES],
    ['scan_status', SCAN_STATUSES],
    ['notification_channel', NOTIFICATION_CHANNELS],
  ] as const)('enum %s', async (pgName, shared) => {
    expect(await enumLabels(pgName)).toEqual([...shared]);
  });

  it('the EXCLUDE constraint blocks exactly BLOCKING_STATUSES', async () => {
    const { rows } = await owner.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'bookings_no_overlap'`,
    );
    const inDb = [...rows[0].def.matchAll(/'([A-Z_]+)'::booking_status/g)].map((m) => m[1]).sort();
    expect(inDb).toEqual([...BLOCKING_STATUSES].sort());
  });
});
