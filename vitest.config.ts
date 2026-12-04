import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Every folder under packages/ and apps/ is a test project; tests live next to code as src/**/*.test.ts(x).
const projectRoots = ['packages', 'apps'].flatMap((dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, root: `${dir}/${entry.name}` })),
);

const EVERY_TEST = 'src/**/*.test.{ts,tsx}';
/**
 * Load tests time requests against a budget. Beside the ~250 other files of a full run on one
 * machine they missed it every time while passing alone (main red three runs in a row,
 * 2026-11-29), so `pnpm test` leaves them out and `pnpm test:load` (vitest.load.config.ts) runs
 * them on their own, one file at a time.
 */
export const LOAD_TESTS = 'src/**/*.load.*.test.{ts,tsx}';

/** The suite: every test, or with `loadTestsOnly` the load tests alone. */
export function testConfig({ loadTestsOnly }: { loadTestsOnly: boolean }) {
  return defineConfig({
    test: {
      globals: true,
      passWithNoTests: true,
      // Worker threads, not the default forked processes: on Windows each of those (and Vitest's
      // watchdog for them) opens a console window when the tests are started without a console.
      pool: 'threads',
      maxWorkers: 8,
      fileParallelism: !loadTestsOnly,
      // Starts one throwaway PostgreSQL for the whole run and puts its URL in RR_TEST_POSTGRES_URL.
      // Tests get a database of their own with createTestDb() from '@rr/db/testing'.
      globalSetup: [fileURLToPath(new URL('./packages/db/src/test-server.ts', import.meta.url))],
      // createTestDb() copies a template migrated once in globalSetup, so it takes well under a second.
      testTimeout: 30_000,
      hookTimeout: 60_000,
      projects: [
        ...projectRoots.map(({ name, root }) => ({
          extends: true,
          test: loadTestsOnly
            ? { name, root, include: [LOAD_TESTS] }
            : {
                name,
                root,
                include: [EVERY_TEST],
                exclude: [LOAD_TESTS, '**/node_modules/**'],
                ...(name === 'web'
                  ? {
                      setupFiles: [
                        fileURLToPath(
                          new URL('./apps/web/src/test/deny-network.ts', import.meta.url),
                        ),
                      ],
                    }
                  : {}),
              },
        })),
        {
          extends: true,
          test: {
            name: 'scripts',
            root: 'scripts',
            include: loadTestsOnly ? ['*.load.*.test.ts'] : ['*.test.ts'],
          },
        },
      ],
    },
  });
}

export default testConfig({ loadTestsOnly: false });
