// The attachments of a backup put beside the ones here: what is added, what is kept, and what
// giving up takes back.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { newId } from '@rr/shared';
import { beforeEach, expect, test } from 'vitest';
import { filesArchive } from '../backups/files-archive.js';
import { restoreFiles } from './restore-files.js';

const folder = useTempDir('restore-files');
let from: string;
let here: string;

beforeEach(async () => {
  [from, here] = [join(folder.path, newId()), join(folder.path, newId())];
  await Promise.all([mkdir(from), mkdir(here)]);
});

async function archived(): Promise<Buffer> {
  const pieces: Buffer[] = [];
  for await (const piece of filesArchive(from)) pieces.push(piece as Buffer);
  return Buffer.concat(pieces);
}

test('adds what is missing, makes whole what was cut short, and keeps the rest', async () => {
  const [missing, short, alsoHere, onlyHere] = [newId(), newId(), newId(), newId()] as const;
  for (const name of [missing, short, alsoHere]) await writeFile(join(from, name), `todo ${name}`);
  await writeFile(join(here, short), 'todo');
  await writeFile(join(here, alsoHere), `todo ${alsoHere}`);
  await writeFile(join(here, onlyHere), 'fica');

  const { added } = await restoreFiles(Readable.from([await archived()]), here);

  expect(added).toEqual([missing]);
  expect((await readdir(here)).sort()).toEqual([missing, short, alsoHere, onlyHere].sort());
  expect(await readFile(join(here, short), 'utf8')).toBe(`todo ${short}`);
});

test('an archive cut short takes back what it added, and never a file that was here', async () => {
  // In the order the archive has them: one that is here, one that is not, and one it never ends.
  const names = [newId(), newId(), newId()].sort() as [string, string, string];
  const big = Buffer.from(Array.from({ length: 200_000 }, () => Math.floor(Math.random() * 256)));
  for (const name of names) await writeFile(join(from, name), big);
  await writeFile(join(here, names[0]), 'cortado');
  const archive = await archived();

  const cut = Readable.from([archive.subarray(0, archive.length - 100_000)]);
  await expect(restoreFiles(cut, here)).rejects.toThrow();

  expect(await readdir(here)).toEqual([names[0]]);
  expect((await readFile(join(here, names[0]))).equals(big)).toBe(true);
});
