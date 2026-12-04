import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, open, utimes, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  makeTempDir,
  makeTempDirSync,
  ownerPidOf,
  removeTempDir,
  sweepStaleTempDirs,
  withTempDir,
} from './temp-dirs.js';
import { useTempDir } from './temp-dirs-vitest.js';

// Every test here makes its folders inside this one, so the sweep never looks at the real
// temporary folder, where other runs on this machine keep theirs.
const parent = useTempDir('temp-dirs-test');

/** A pid no process has: the highest Windows and Linux pids are far below this. */
const GONE_PID = 2_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

/** Sets a folder's times to `hours` ago. */
async function age(path: string, hours: number): Promise<void> {
  const then = new Date(Date.now() - hours * HOUR_MS);
  await utimes(path, then, then);
}

test('a temporary folder is named rr-<purpose>-p<pid>-…, so a later run can tell whose it is', async () => {
  const folder = await makeTempDir('files', { parent: parent.path });

  expect(existsSync(folder)).toBe(true);
  expect(basename(folder)).toMatch(new RegExp(`^rr-files-p${process.pid}-\\w{6}$`));
  expect(ownerPidOf(basename(folder))).toBe(process.pid);
});

test('removeTempDir deletes the folder and everything in it', async () => {
  const folder = makeTempDirSync('files', { parent: parent.path });
  await mkdir(join(folder, 'inner'));
  await writeFile(join(folder, 'inner', 'file.txt'), 'conteúdo');

  await removeTempDir(folder);

  expect(existsSync(folder)).toBe(false);
});

test('removeTempDir waits for a file that is still open (Windows refuses to delete it)', async () => {
  const folder = await makeTempDir('busy', { parent: parent.path });
  const handle = await open(join(folder, 'held.log'), 'w');
  const closing = new Promise<void>((done) =>
    setTimeout(() => void handle.close().then(done), 300),
  );

  await removeTempDir(folder);
  await closing;

  expect(existsSync(folder)).toBe(false);
});

test('withTempDir removes the folder after the work succeeds', async () => {
  let used = '';

  const result = await withTempDir(
    'work',
    async (folder) => {
      used = folder;
      await writeFile(join(folder, 'a.txt'), 'a');
      return 'done';
    },
    { parent: parent.path },
  );

  expect(result).toBe('done');
  expect(used).not.toBe('');
  expect(existsSync(used)).toBe(false);
});

test('withTempDir removes the folder when the work fails, and passes the failure on', async () => {
  let used = '';

  const failing = withTempDir(
    'work',
    async (folder) => {
      used = folder;
      throw new Error('it broke');
    },
    { parent: parent.path },
  );

  await expect(failing).rejects.toThrow('it broke');
  expect(existsSync(used)).toBe(false);
});

describe('the stale-folder sweep', () => {
  test("keeps a live run's folder and removes one whose owner process is gone", async () => {
    const live = await makeTempDir('runrunit', { parent: parent.path });
    const dead = join(parent.path, `rr-runrunit-p${GONE_PID}-abcdef`);
    await mkdir(dead);

    const removed = await sweepStaleTempDirs({ parent: parent.path });

    expect(existsSync(live)).toBe(true);
    expect(existsSync(dead)).toBe(false);
    expect(removed).toEqual([basename(dead)]);
  });

  test('removes the folder of a process that has just exited', async () => {
    const child = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const exitedPid = Number(child.stdout.trim());
    const folder = join(parent.path, `rr-postgres-p${exitedPid}-abcdef`);
    await mkdir(folder);

    await sweepStaleTempDirs({ parent: parent.path });

    expect(existsSync(folder)).toBe(false);
  });

  test('a folder without an owner (made before owners were recorded) goes only once it is a few hours old', async () => {
    const recent = join(parent.path, 'rr-runrunit-recent');
    const old = join(parent.path, 'rr-runrunit-old123');
    await mkdir(recent);
    await mkdir(old);
    await writeFile(join(old, 'progress.json'), '{}');
    await age(old, 7);

    await sweepStaleTempDirs({ parent: parent.path });

    expect(existsSync(recent)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });

  test('a live owner keeps its folder for hours, but not for a day (its pid was reused)', async () => {
    const hoursOld = await makeTempDir('files', { parent: parent.path });
    const dayOld = await makeTempDir('files', { parent: parent.path });
    await age(hoursOld, 7);
    await age(dayOld, 25);

    await sweepStaleTempDirs({ parent: parent.path });

    expect(existsSync(hoursOld)).toBe(true);
    expect(existsSync(dayOld)).toBe(false);
  });

  test('leaves alone anything not ours', async () => {
    const others = join(parent.path, 'another-tool');
    const notOurs = join(parent.path, 'someone-else-p1-abcdef');
    await mkdir(others);
    await mkdir(notOurs);
    for (const path of [others, notOurs]) await age(path, 48);

    const removed = await sweepStaleTempDirs({ parent: parent.path });

    expect(removed).toEqual([]);
    for (const path of [others, notOurs]) expect(existsSync(path)).toBe(true);
  });
});
