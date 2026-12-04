import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// `pnpm --filter @rr/web test`: unit tests only. They need no database, so the root config's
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
  },
});
