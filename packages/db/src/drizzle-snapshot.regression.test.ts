// Regression (reconcile report, 2026-12-03): Drizzle's schema snapshots stopped at 0002 while the
// journal had five migrations, so the next `drizzle-kit generate` would have written a migration
// re-creating everything 0003–0005 had already added. The latest snapshot must always describe
// the schema in src/schema, which is what makes `generate` find nothing to do.
import { spawnSync } from 'node:child_process';
import { cp, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { useTempDir } from './temp-dirs-vitest.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
// The package exports no bin path; its installed copy sits under this package's node_modules.
const drizzleKit = join(packageRoot, 'node_modules', 'drizzle-kit', 'bin.cjs');
const copy = useTempDir('drizzle-snapshot');

test('drizzle-kit generate finds no schema change against the committed migrations', async () => {
  await cp(join(packageRoot, 'migrations'), copy.path, { recursive: true });
  const before = await readdir(copy.path);

  // drizzle-kit joins --out to the working folder, so it gets a relative path.
  const generate = spawnSync(
    process.execPath,
    [
      drizzleKit,
      'generate',
      '--dialect',
      'postgresql',
      '--schema',
      './src/schema/*.ts',
      '--out',
      relative(packageRoot, copy.path),
    ],
    { cwd: packageRoot, encoding: 'utf8', timeout: 60_000 },
  );

  expect(generate.status, generate.stderr).toBe(0);
  expect(generate.stdout).toContain('No schema changes');
  expect(await readdir(copy.path)).toEqual(before);
}, 90_000);
