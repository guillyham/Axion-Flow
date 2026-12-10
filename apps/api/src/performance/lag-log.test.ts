import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { expect, test, vi } from 'vitest';
import { LagLog } from './lag-log.js';

const folder = useTempDir('lag-log');

async function linesOf(file: string): Promise<unknown[]> {
  const text = await readFile(join(folder.path, file), 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

test('each entry is one JSON line, with its time, in the file of its day', async () => {
  const log = new LagLog({ dir: folder.path, now: () => new Date('2026-12-10T20:13:07.000Z') });
  log.write({ kind: 'slow_request', ms: 4423 });
  log.write({ kind: 'server_strain', reasons: ['event_loop'] });
  await log.close();

  expect(await readdir(folder.path)).toEqual(['lag-2026-12-10.jsonl']);
  expect(await linesOf('lag-2026-12-10.jsonl')).toEqual([
    { at: '2026-12-10T20:13:07.000Z', kind: 'slow_request', ms: 4423 },
    { at: '2026-12-10T20:13:07.000Z', kind: 'server_strain', reasons: ['event_loop'] },
  ]);
});

test('a day that reaches its size limit says so once and writes nothing more', async () => {
  const log = new LagLog({
    dir: folder.path,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    maxBytesPerDay: 200,
  });
  for (let call = 0; call < 50; call += 1) log.write({ kind: 'slow_request', ms: 2000 + call });
  await log.close();

  const lines = await linesOf('lag-2026-12-10.jsonl');
  expect(lines.length).toBeLessThan(6);
  expect(lines.at(-1)).toMatchObject({ kind: 'log_full' });
});

test('a restart on the same day goes on in the same file and counts what it already holds', async () => {
  const now = () => new Date('2026-12-10T12:00:00.000Z');
  await writeFile(join(folder.path, 'lag-2026-12-10.jsonl'), `${JSON.stringify({ old: 1 })}\n`);
  const log = new LagLog({ dir: folder.path, now, maxBytesPerDay: 12 });
  log.write({ kind: 'slow_request', ms: 2000 });
  await log.close();

  expect(await linesOf('lag-2026-12-10.jsonl')).toMatchObject([{ old: 1 }, { kind: 'log_full' }]);
});

test('only the newest days are kept, and files of other names are left alone', async () => {
  for (const name of ['lag-2026-12-01.jsonl', 'lag-2026-12-08.jsonl', 'notes.txt']) {
    await writeFile(join(folder.path, name), '{}\n');
  }
  const log = new LagLog({
    dir: folder.path,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    daysKept: 3,
  });
  log.write({ kind: 'slow_request', ms: 2000 });
  await log.close();

  expect((await readdir(folder.path)).sort()).toEqual([
    'lag-2026-12-08.jsonl',
    'lag-2026-12-10.jsonl',
    'notes.txt',
  ]);
});

test('a folder that cannot be written warns once and never throws', async () => {
  const blocker = join(folder.path, 'a-file');
  await writeFile(blocker, '');
  const warn = vi.fn();
  const log = new LagLog({ dir: join(blocker, 'inside'), now: () => new Date(), warn });
  log.write({ kind: 'slow_request', ms: 2000 });
  log.write({ kind: 'slow_request', ms: 2001 });
  await log.close();

  expect(warn).toHaveBeenCalledTimes(1);
});
