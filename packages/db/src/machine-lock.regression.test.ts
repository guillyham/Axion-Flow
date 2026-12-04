// A dev launcher must refuse a second owner before it can start or stop shared services.
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile, utimes } from 'node:fs/promises';
import { tempDirForThisTest } from './temp-dirs-vitest.js';
import { tryMachineLock } from './machine-lock.js';

test('one launcher owns the lock, and releasing its old handle cannot release a successor', async () => {
  const dir = await tempDirForThisTest('dev-lock');
  const file = join(dir, 'dev.lock');
  const first = await tryMachineLock(file);
  expect(first).toBeTypeOf('function');
  try {
    expect(await tryMachineLock(file)).toBeUndefined();
  } finally {
    first?.();
  }
  const next = await tryMachineLock(file);
  expect(next).toBeTypeOf('function');
  try {
    first?.();
    expect(await tryMachineLock(file)).toBeUndefined();
  } finally {
    next?.();
  }
  const last = await tryMachineLock(file);
  expect(last).toBeTypeOf('function');
  last?.();
});

test('a dead launcher or an old incomplete lock cannot prevent the next dev start', async () => {
  const dir = await tempDirForThisTest('stale-dev-lock');
  const file = join(dir, 'dev.lock');
  const child = spawn(process.execPath, ['-e', ''], { windowsHide: true, stdio: 'ignore' });
  await once(child, 'exit');
  await writeFile(file, JSON.stringify({ pid: child.pid, takenAt: Date.now() }));
  const recovered = await tryMachineLock(file);
  expect(recovered).toBeTypeOf('function');
  recovered?.();
  await writeFile(file, '');
  const old = new Date(Date.now() - 60_000);
  await utimes(file, old, old);
  const repaired = await tryMachineLock(file);
  expect(repaired).toBeTypeOf('function');
  repaired?.();
});
