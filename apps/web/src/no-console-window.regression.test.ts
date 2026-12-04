// Regression: on Windows, a test run started by a program without a console (the Claude desktop
// app) opened a black window for every process spawned without hiding: Vitest's forked workers and
// their watchdog, Playwright's workers, and our own child processes.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string) => readFileSync(join(repo, file), 'utf8');
const runHidden = join(repo, 'scripts', 'run-hidden.mjs');

// Vitest's default `forks` pool calls fork() without windowsHide and takes no spawn options.
// Holds for both configs: this file runs under the root one and under apps/web's.
test('tests run in worker threads, not in forked node processes', () => {
  expect(isMainThread).toBe(false);
});

test.each(['apps/web/e2e/support/global-setup.ts', 'apps/api/src/seed-admin.test.ts'])(
  'every process %s spawns is hidden',
  (file) => {
    const source = read(file);
    const spawns = source.match(/\bspawn\(/g) ?? [];
    expect(spawns.length).toBeGreaterThan(0);
    expect(source.match(/windowsHide: true/g) ?? []).toHaveLength(spawns.length);
    // An inherited stream stops Windows from creating the child without a console window.
    expect(source).not.toContain("'inherit'");
  },
);

// Playwright forks its workers itself, so the whole run gets one hidden console to share.
test('the e2e script starts Playwright through run-hidden', () => {
  const { scripts } = JSON.parse(read('apps/web/package.json')) as { scripts: { e2e: string } };
  expect(scripts.e2e).toBe('node ../../scripts/run-hidden.mjs @playwright/test/cli test');
});

test('the e2e browser is headless', () => {
  expect(read('apps/web/playwright.config.ts')).toContain('headless: true,');
});

test('run-hidden passes on the arguments, the output and the exit code', async () => {
  const dir = await tempDirForThisTest('run-hidden');
  const script = join(dir, 'child.cjs');
  await writeFile(
    script,
    "console.log('out', process.argv[2]); console.error('err'); process.exit(3);",
  );
  const result = spawnSync(process.execPath, [runHidden, script, 'an argument'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  expect(result.stdout).toBe('out an argument\n');
  expect(result.stderr).toBe('err\n');
  expect(result.status).toBe(3);
});
