// `pnpm dev`: create .env if missing, start services, migrate, seed, run web and API.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (!existsSync('.env')) {
  let env = readFileSync('.env.example', 'utf8');
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'QR_SIGNING_SECRET', 'DATA_ENCRYPTION_KEY']) {
    env = env.replace(new RegExp(`^${key}=$`, 'm'), `${key}=${randomBytes(32).toString('base64')}`);
  }
  writeFileSync('.env', env.replace(/^AUTH_DEV_STUB=false$/m, 'AUTH_DEV_STUB=true'), { mode: 0o600 });
  console.log('Created .env with random local secrets and the dev sign-in stub enabled.');
}

const run = (cmd) => {
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run('pnpm db:up');
run('pnpm --filter @sjbit/api db:generate');
run('pnpm db:migrate');
run('pnpm db:seed');
run('pnpm exec turbo run dev --parallel');
