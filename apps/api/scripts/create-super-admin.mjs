// One-time command: creates the FIRST SUPER_ADMIN. Works in production; needs a shell on the server.
//
//   node --env-file-if-exists=../../.env scripts/create-super-admin.mjs --email principal@your-domain --name "Full Name"
//
// What it does
//  - Refuses unless the email is on ALLOWED_EMAIL_DOMAIN (the person must be able to sign in with Google).
//  - Refuses if an active SUPER_ADMIN already exists. After that, SUPER_ADMINs are managed in the app
//    (a SUPER_ADMIN grants the role), so this script cannot be used as a back door.
//  - Creates the user (or promotes an existing, active, non-deleted one) and writes an audit entry.
// The person then signs in with Google and is asked to set up two-factor authentication.
import pg from 'pg';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (message) => {
  console.error(`create-super-admin: ${message}`);
  process.exit(1);
};

const stripControl = (s) => [...s].filter((ch) => {
  const c = ch.charCodeAt(0);
  return c > 0x1f && c !== 0x7f;
}).join('');

const email = (flag('email') ?? '').trim().toLowerCase();
const name = stripControl(flag('name') ?? '').trim().slice(0, 120);
const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? '').trim().toLowerCase();
const url = process.env.DATABASE_URL;

if (!email || !name) fail('usage: --email <address> --name "<full name>"');
if (!url) fail('DATABASE_URL is required');
if (!domain) fail('ALLOWED_EMAIL_DOMAIN is required');
if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.indexOf('@') !== email.lastIndexOf('@')) fail('that is not a valid email address');
if (email.slice(email.lastIndexOf('@') + 1) !== domain) fail(`the email must end with @${domain}`);

const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  await db.query('BEGIN');
  // Serialises two people running this at once.
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('create-super-admin'))`);

  const existing = await db.query(`SELECT count(*)::int AS n FROM users WHERE role = 'SUPER_ADMIN' AND is_active AND deleted_at IS NULL`);
  if (existing.rows[0].n > 0) {
    await db.query('ROLLBACK');
    fail('an active SUPER_ADMIN already exists. Manage super admins inside the app instead.');
  }

  const found = await db.query('SELECT id, is_active, deleted_at FROM users WHERE email = $1', [email]);
  let id;
  if (found.rows[0]) {
    if (found.rows[0].deleted_at || !found.rows[0].is_active) {
      await db.query('ROLLBACK');
      fail('that account is deactivated or deleted. Reactivate it first, or use another address.');
    }
    id = found.rows[0].id;
    await db.query(`UPDATE users SET role = 'SUPER_ADMIN', updated_at = now() WHERE id = $1`, [id]);
  } else {
    const created = await db.query(`INSERT INTO users (email, name, role) VALUES ($1, $2, 'SUPER_ADMIN') RETURNING id`, [email, name]);
    id = created.rows[0].id;
  }

  await db.query(
    `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after) VALUES (NULL, 'cli.super_admin_created', 'user', $1, $2::jsonb)`,
    [id, JSON.stringify({ role: 'SUPER_ADMIN', via: 'create-super-admin script' })],
  );
  await db.query('COMMIT');
  console.log(`Done. ${email} is now a SUPER_ADMIN. They can sign in with Google and will be asked to set up two-factor authentication.`);
} catch (err) {
  await db.query('ROLLBACK').catch(() => undefined);
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await db.end();
}
