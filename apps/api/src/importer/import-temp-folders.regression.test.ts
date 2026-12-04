// Regression: every importer test made an `rr-runrunit-*` folder (its response cache and progress
// file) in the system temporary folder and never removed it; 1,152 of them had piled up on one
// machine. The rule is that anything temporary is deleted after use.
//
// One importer test runs in a vitest of its own whose temporary folder is a new, empty one, so
// whatever it leaves there is the importer test's (other runs on this machine use the real one).
// It reuses this run's PostgreSQL through RR_TEST_POSTGRES_URL, so it starts no server.
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const vitest = fileURLToPath(
  new URL('../../../../node_modules/vitest/vitest.mjs', import.meta.url),
);

// A second vitest starting on a busy machine.
const SLOW = 240_000;

test(
  'an importer test leaves no rr-runrunit folder behind',
  async () => {
    const isolatedTemp = await tempDirForThisTest('importer-temp');

    const run = spawnSync(
      process.execPath,
      [
        vitest,
        'run',
        'apps/api/src/importer/runrunit-import.test.ts',
        '--project',
        'api',
        '-t',
        'people come in without a password',
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        windowsHide: true,
        timeout: SLOW - 10_000,
        env: { ...process.env, TEMP: isolatedTemp, TMP: isolatedTemp, TMPDIR: isolatedTemp },
      },
    );

    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toMatch(/1 passed/);
    const left = (await readdir(isolatedTemp)).filter((name) => name.startsWith('rr-runrunit-'));
    expect(left).toEqual([]);
  },
  SLOW,
);
