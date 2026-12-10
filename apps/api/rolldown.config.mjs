// Bundles the API (and the @sjbit/shared TypeScript source) into dist/main.js.
import { defineConfig } from 'rolldown';

export default defineConfig({
  input: 'src/main.ts',
  platform: 'node',
  external: (id) =>
    !id.startsWith('.') &&
    !id.startsWith('/') &&
    !/^[A-Za-z]:/.test(id) &&
    !id.startsWith('@sjbit/') &&
    !id.startsWith('@oxc-project/runtime'),
  transform: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  output: { dir: 'dist', format: 'esm', sourcemap: true, keepNames: true },
});
