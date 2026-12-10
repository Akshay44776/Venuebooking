import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Tests import the shared package from source so no build step is needed first.
      '@sjbit/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/db/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // DB tests share one schema; run files one at a time (each test uses its own venue, so
    // tests inside a file may run concurrently without interfering).
    fileParallelism: false,
  },
});
