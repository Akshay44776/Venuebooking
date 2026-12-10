// Fails if something that looks like a secret is about to be committed.
// `--staged` scans only staged files (pre-commit); otherwise tracked and new files (CI).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const RULES = [
  ['private key', /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Razorpay key', /\brzp_(live|test)_[A-Za-z0-9]{14}\b/],
  ['Google client secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36}\b/],
  ['secret assignment', /^[ \t]*(export[ \t]+)?(JWT_\w+_SECRET|QR_SIGNING_SECRET|DATA_ENCRYPTION_KEY|RAZORPAY_\w*SECRET|GOOGLE_CLIENT_SECRET|VAPID_PRIVATE_KEY|TURNSTILE_SECRET|EMAIL_PROVIDER_API_KEY|SMS_API_KEY)[ \t]*[=:][ \t]*["']?[A-Za-z0-9+/_=-]{16,}/m],
];
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', '.turbo', 'storybook-static', 'coverage']);
const ENV_FILE = /(^|[\\/])\.env(\.(?!example)[\w.]+)?$/;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (SKIP_DIRS.has(e.name) ? [] : walk(path.join(dir, e.name))) : [path.join(dir, e.name)],
  );

let files;
try {
  files = process.argv.includes('--staged')
    ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR')
    : git('ls-files', '--cached', '--others', '--exclude-standard');
} catch {
  // Not a git repository yet: scan the folder, ignoring the local .env (it is git-ignored).
  files = walk('.').filter((f) => !ENV_FILE.test(f));
}

const findings = [];
for (const file of files) {
  if (ENV_FILE.test(file)) {
    findings.push(`${file}: .env files must not be committed`);
    continue;
  }
  let text;
  try {
    if (statSync(file).size > 2_000_000) continue;
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const [name, re] of RULES) if (re.test(text)) findings.push(`${file}: possible ${name}`);
}

if (findings.length) {
  console.error(`Secret scan failed:\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files).`);
