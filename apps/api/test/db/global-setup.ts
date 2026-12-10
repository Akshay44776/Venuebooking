import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

/**
 * Integration-test database bootstrap.
 *
 * - CI / normal use: Testcontainers starts a throw-away postgres:16 (needs Docker).
 * - No Docker available: point at an existing database that already has the two roles
 *   `venue_owner` (owns the DB, runs migrations) and `venue_app` (least privilege):
 *     TEST_DATABASE_URL_OWNER=postgres://venue_owner:...@host/db
 *     TEST_DATABASE_URL_APP=postgres://venue_app:...@host/db
 *   The public schema is DROPPED and rebuilt from prisma/migrations on every run.
 */
const MIGRATIONS_DIR = fileURLToPath(new URL('../../prisma/migrations', import.meta.url));

export default async function setup(): Promise<() => Promise<void>> {
  let ownerUrl = process.env.TEST_DATABASE_URL_OWNER;
  let appUrl = process.env.TEST_DATABASE_URL_APP;
  let stopContainer: (() => Promise<void>) | undefined;

  if (!ownerUrl || !appUrl) {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const admin = new pg.Client({ connectionString: container.getConnectionUri() });
    await admin.connect();
    await admin.query(`CREATE ROLE venue_owner LOGIN PASSWORD 'owner_pw' CREATEDB`);
    await admin.query(`CREATE ROLE venue_app LOGIN PASSWORD 'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    await admin.query(`ALTER DATABASE ${container.getDatabase()} OWNER TO venue_owner`);
    await admin.end();
    const host = `${container.getHost()}:${container.getPort()}/${container.getDatabase()}`;
    ownerUrl = `postgres://venue_owner:owner_pw@${host}`;
    appUrl = `postgres://venue_app:app_pw@${host}`;
    stopContainer = async () => {
      await container.stop();
    };
  }

  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const dir of dirs) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8');
    await owner.query(sql);
  }
  await owner.end();

  // Worker processes are spawned after global setup, so they inherit these.
  process.env.TEST_DATABASE_URL_OWNER = ownerUrl;
  process.env.TEST_DATABASE_URL_APP = appUrl;

  return async () => {
    if (stopContainer) await stopContainer();
  };
}
