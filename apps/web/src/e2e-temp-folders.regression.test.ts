// Regression: the e2e API server kept uploaded files in a fixed `rr-test-files` folder of the
// system temporary folder that nothing ever removed. Now everything it writes (the throwaway
// PostgreSQL and the files) goes in the folder e2e global setup gives it, and stopping it leaves that
// folder empty; global teardown then removes the folder itself.
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';

const webDir = fileURLToPath(new URL('../', import.meta.url));
const serverScript = fileURLToPath(new URL('../e2e/support/api-server.ts', import.meta.url));

// It starts a PostgreSQL of its own, migrates it and seeds the e2e data: minutes on a busy machine.
// Alone it took 315 s on the dev machine after migrations 0024 and 0025; in the full suite, beside
// the other tests' PostgreSQL servers, it ran past the 420 s it had.
const SLOW = 720_000;

/** Runs the e2e API server until it is ready, lists `tempDir`, then stops it. */
async function runApiServer(
  tempDir: string,
): Promise<{ whileRunning: string[]; exitCode: number }> {
  const child = spawn(process.execPath, ['--import', 'tsx', serverScript], {
    cwd: webDir,
    env: { ...process.env, RR_E2E_TEMP_DIR: tempDir },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const exited = new Promise<number>((done) => child.once('exit', (code) => done(code ?? -1)));
  await new Promise<void>((ready, fail) => {
    let out = '';
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      out += chunk;
      if (out.includes('RR_E2E_READY ')) ready();
    });
    void exited.then((code) => fail(new Error(`the e2e API server exited early (${code})`)));
  });
  const whileRunning = (await readdir(tempDir)).sort();
  child.stdin!.write('stop\n');
  return { whileRunning, exitCode: await exited };
}

test(
  'the e2e API server keeps its PostgreSQL and files in the folder it is given, and empties it on stop',
  async () => {
    const tempDir = await tempDirForThisTest('e2e-parent');

    const { whileRunning, exitCode } = await runApiServer(tempDir);

    // `single-company-files`: the uploads of its single-company installation (custom reports);
    // `backups`: the backup files of Configurações › Backup (since 2026-12-13), emptied on stop too.
    expect(whileRunning).toEqual([
      'backups',
      'files',
      expect.stringMatching(/^rr-postgres-p\d+-/),
      'single-company-files',
    ]);
    expect(exitCode).toBe(0);
    expect(await readdir(tempDir)).toEqual([]);
  },
  SLOW,
);
