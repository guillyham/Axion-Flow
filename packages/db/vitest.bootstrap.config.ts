// Bootstrap tests own their real servers and must not recursively start the suite server.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    pool: 'threads',
    include: [
      'src/postgres-server.test.ts',
      'src/postgres-client.test.ts',
      'src/postgres-baseline.test.ts',
    ],
    testTimeout: 120000,
    hookTimeout: 60000,
  },
});
