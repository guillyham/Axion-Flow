// A backup sent to be restored: its parts are found, checked and opened with each part's one-time
// key, the only thing the browser sends of the private key.
import { randomBytes } from 'node:crypto';
import { truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { readAgeHeader, type BackupPartPlace } from '@rr/shared';
import { Decrypter } from 'age-encryption';
import { open } from 'node:fs/promises';
import { beforeAll, expect, test } from 'vitest';
import { writeBackupFile } from '../backups/backup-file.js';
import { testBackupKey } from '../test/backup-files.js';
import { backupLayoutOf, openPart, sha256OfPart } from './backup-reader.js';

const folder = useTempDir('restore-reader', { per: 'file' });
const database = randomBytes(200_000);
const files = randomBytes(70_000);
let key: { identity: string; publicKey: string };

async function aBackup(fileName: string): Promise<string> {
  await writeBackupFile({
    folder: folder.path,
    fileName,
    publicKey: key.publicKey,
    parts: { database: () => Readable.from([database]), files: () => Readable.from([files]) },
    manifest: {
      appVersion: 'test',
      lastMigration: '0024_task_search_embedding_position',
      postgresServerVersion: '17.12',
      pgDumpVersion: '17.12',
      createdAt: '2026-12-16T13:20:00.000Z',
    },
    signal: new AbortController().signal,
  });
  return join(folder.path, fileName);
}

/** What the browser does: the part's header opened with the private key. */
async function fileKeyOf(path: string, part: BackupPartPlace, identity = key.identity) {
  const file = await open(path, 'r');
  try {
    const header = await readAgeHeader(async (offset, length) => {
      const read = await file.read(Buffer.alloc(length), 0, length, offset);
      return read.buffer.subarray(0, read.bytesRead);
    }, part);
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    return await decrypter.decryptHeader(header!);
  } finally {
    await file.close();
  }
}

beforeAll(async () => {
  key = await testBackupKey();
});

test('finds the parts, whole as they were made, and opens each with its own key', async () => {
  const path = await aBackup('inteiro.tar');

  const { manifest, parts } = await backupLayoutOf(path);

  expect(manifest.createdAt).toBe('2026-12-16T13:20:00.000Z');
  expect(parts.map((part) => part.name)).toEqual(['database.dump.age', 'files.tar.gz.age']);
  for (const part of parts) expect(await sha256OfPart(path, part)).toBe(part.sha256);
  const [first, second] = parts as [BackupPartPlace, BackupPartPlace];
  const opened = await openPart(path, first, await fileKeyOf(path, first));
  expect(await buffer(opened)).toEqual(database);
  expect(await buffer(await openPart(path, second, await fileKeyOf(path, second)))).toEqual(files);
});

test('another part’s key, or another person’s, does not open it', async () => {
  const path = await aBackup('outra-chave.tar');
  const [first, second] = (await backupLayoutOf(path)).parts as [BackupPartPlace, BackupPartPlace];

  await expect(openPart(path, first, await fileKeyOf(path, second))).rejects.toMatchObject({
    code: 'wrong_key',
  });
  const stranger = await testBackupKey();
  await expect(fileKeyOf(path, first, stranger.identity)).rejects.toThrow();
});

test('a changed byte is noticed twice: by the sum, and while opening', async () => {
  const path = await aBackup('mudado.tar');
  const [first] = (await backupLayoutOf(path)).parts as [BackupPartPlace];
  const fileKey = await fileKeyOf(path, first);
  const file = await open(path, 'r+');
  await file.write(Buffer.from([1, 2, 3, 4]), 0, 4, first.offset + 100_000);
  await file.close();

  expect(await sha256OfPart(path, first)).not.toBe(first.sha256);
  await expect(buffer(await openPart(path, first, fileKey))).rejects.toMatchObject({
    code: 'damaged',
  });
});

test('a file cut short, and a file that is something else, are refused', async () => {
  const path = await aBackup('cortado.tar');
  await truncate(path, 150_000);
  await expect(backupLayoutOf(path)).rejects.toMatchObject({ code: 'incomplete' });

  const other = join(folder.path, 'foto.tar');
  await writeFile(other, randomBytes(5000));
  await expect(backupLayoutOf(other)).rejects.toMatchObject({ code: 'not_a_backup' });
});
