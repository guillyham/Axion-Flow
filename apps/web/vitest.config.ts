import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// `pnpm --filter @rr/web test`: unit tests only, without the load tests. They need no database, so the root config's
// PostgreSQL globalSetup is not used here.
export default defineConfig({
  test: {
    globals: true,
    setupFiles: [fileURLToPath(new URL('./src/test/deny-network.ts', import.meta.url))],
    // Worker threads, not the default forked processes: on Windows each of those (and Vitest's
    // watchdog for them) opens a console window when the tests are started without a console.
    pool: 'threads',
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    // Load tests run on their own, with `pnpm test:load` from the root (LOAD_TESTS there).
    exclude: ['src/**/*.load.*.test.{ts,tsx}', '**/node_modules/**'],
  },
});
