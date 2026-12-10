import { existsSync } from 'node:fs';

const prevNodeEnv = process.env.NODE_ENV;
if (existsSync('../../.env')) {
  process.loadEnvFile('../../.env');
}
if (prevNodeEnv) {
  process.env.NODE_ENV = prevNodeEnv;
} else if (process.argv[2] === 'build' || process.argv[2] === 'start') {
  process.env.NODE_ENV = 'production';
}

await import(new URL('../node_modules/next/dist/bin/next', import.meta.url).href);
