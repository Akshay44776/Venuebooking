// Rebuild on change and restart the API.
import { spawn } from 'node:child_process';
import { watch } from 'rolldown';
import config from '../rolldown.config.mjs';

let child;
const watcher = watch(config);
watcher.on('event', (event) => {
  if (event.code === 'ERROR') console.error(event.error);
  if (event.code !== 'BUNDLE_END') return;
  event.result.close();
  child?.kill();
  child = spawn(process.execPath, ['--env-file-if-exists=../../.env', '--enable-source-maps', 'dist/main.js'], { stdio: 'inherit' });
});
process.on('SIGINT', () => {
  child?.kill();
  watcher.close().then(() => process.exit(0));
});
