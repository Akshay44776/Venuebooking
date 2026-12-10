// Development seed. Every venue, capacity, department and approval chain below is a PLACEHOLDER
// [CONFIRM] with SJBIT before real use. Fees are zero on purpose.
import pg from 'pg';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed a production database');
const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is required');
const db = new pg.Client({ connectionString: url });
await db.connect();

const one = async (sql, params) => (await db.query(sql, params)).rows[0].id;
const departments = [['CSE', 'Computer Science'], ['ISE', 'Information Science'], ['ECE', 'Electronics and Communication'], ['EEE', 'Electrical and Electronics'], ['ME', 'Mechanical'], ['CV', 'Civil']];

await db.query('BEGIN');
const deptId = {};
for (const [code, name] of departments) {
  deptId[code] = await one(
    `INSERT INTO departments (code, name) VALUES ($1, $2) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [code, `${name} [CONFIRM]`],
  );
}

const userId = {};
for (const role of ['STUDENT', 'CLUB_LEAD', 'FACULTY', 'HOD', 'VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN']) {
  const slug = role.toLowerCase().replace('_', '-');
  userId[role] = await one(
    `INSERT INTO users (email, name, role, department_id) VALUES ($1, $2, $3::user_role, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [`dev-${slug}@example.test`, `Dev ${role} [PLACEHOLDER]`, role, deptId.CSE],
  );
}
await db.query('UPDATE departments SET hod_user_id = $1 WHERE code = $2', [userId.HOD, 'CSE']);

const venues = [
  ['main-auditorium', 'Main Auditorium', 'AUDITORIUM', null],
  ...departments.map(([code]) => [`${code.toLowerCase()}-seminar-hall`, `${code} Seminar Hall`, 'SEMINAR_HALL', code]),
  ['indoor-sports-hall', 'Indoor Sports Hall', 'SPORTS_HALL', null],
  ['conference-room', 'Conference Room', 'MEETING_ROOM', null],
  ['computer-lab-1', 'Computer Lab 1', 'LAB', 'CSE'],
  ['computer-lab-2', 'Computer Lab 2', 'LAB', 'ISE'],
  ['open-grounds', 'Open Grounds', 'OUTDOOR', null],
];
for (const [slug, name, type, dept] of venues) {
  const id = await one(
    `INSERT INTO venues (slug, name, type, capacity, description, owner_department_id, buffer_minutes)
     VALUES ($1, $2, $3::venue_type, 100, 'Placeholder data [CONFIRM]: capacity, rules and fees are not verified.', $4, 15)
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [slug, `${name} [PLACEHOLDER]`, type, dept ? deptId[dept] : null],
  );
  await db.query('INSERT INTO venue_managers (venue_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, userId.VENUE_MANAGER]);
  const steps = dept ? ['FACULTY', 'HOD', 'VENUE_MANAGER'] : ['FACULTY', 'VENUE_MANAGER'];
  for (const [i, role] of steps.entries()) {
    await db.query(
      `INSERT INTO venue_approval_steps (venue_id, step_order, role, department_scope) VALUES ($1, $2, $3::user_role, $4)
       ON CONFLICT (venue_id, step_order) DO NOTHING`,
      [id, i + 1, role, role === 'HOD' ? deptId[dept] : null],
    );
  }
}
await db.query('COMMIT');
await db.end();
console.log(`Seeded ${venues.length} placeholder venues and one user per role.`);
