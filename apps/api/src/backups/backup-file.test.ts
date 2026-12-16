// The one file a backup is (backups design, "The backup file"): a plain tar holding the database
// dump and the uploaded files, each encrypted with age, and an unencrypted manifest. The dump
// here comes from a fake runner that yields known bytes; the real pg_dump is round-trip.test.ts.
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { expect, test } from 'vitest';
import {
  decryptPart,
  filesInArchive,
  tarEntriesOfFile,
  settled,
  testBackupKey,
  uncaughtErrors,
} from '../test/backup-files.js';
import { BackupError } from './backup-error.js';
import { removePartialFiles, writeBackupFile, type FileOpener } from './backup-file.js';
import type { BackupManifest } from './backup-format.js';
import { encryptStream } from './encrypt.js';
import { filesArchive } from './files-archive.js';

const backups = useTempDir('backups');
const uploads = useTempDir('backup-uploads');

const FILE_NAME = 'axion-flow-backup-2026-12-13-0230.tar';
const details = {
  appVersion: '0.0.0',
  lastMigration: '0023_backups',
  postgresServerVersion: '17.12',
  pgDumpVersion: '17.12',
  createdAt: '2026-12-13T05:30:00.000Z',
};

/** What the fake pg_dump writes: a few chunks, bigger than one age chunk (64 KiB) in all. */
const dumpBytes = Buffer.concat([
  Buffer.from('PGDMP'),
  Buffer.alloc(70_000, 7),
  Buffer.from('fim do dump'),
]);

function fakeDump(): Readable {
  return Readable.from([
    dumpBytes.subarray(0, 5),
    dumpBytes.subarray(5, 40_000),
    dumpBytes.subarray(40_000),
  ]);
}

/** A dump that sends some bytes and then fails, as pg_dump does when the connection drops. */
function dumpFailingHalfway(): Readable {
  return new Readable({
    read() {
      this.push(Buffer.alloc(80_000, 1));
      this.destroy(new Error('server closed the connection unexpectedly'));
    },
  });
}

/**
 * A disk that calls `onWrite` with each file's name and the bytes written to it so far, before
 * each write; an error it returns fails that write, as a full disk does.
 */
function diskWatching(onWrite: (name: string, bytesSoFar: number) => Error | void): FileOpener {
  return async (path) => {
    const file = createWriteStream(path, { flags: 'wx' });
    await once(file, 'open');
    let bytesSoFar = 0;
    return new Writable({
      write(chunk: Buffer, _encoding, done) {
        bytesSoFar += chunk.length;
        const error = onWrite(basename(path), bytesSoFar);
        if (error) done(error);
        else file.write(chunk, done);
      },
      final(done) {
        file.end(done);
      },
      destroy(error, done) {
        if (file.closed) return done(error);
        file.once('close', () => done(error));
        file.destroy();
      },
    });
  };
}

const OUTER_PARTIAL = `${FILE_NAME}.partial`;

function diskFull(): Error {
  return Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
}

async function seedUploads(): Promise<Map<string, Buffer>> {
  const files = new Map([
    ['01JEXAMPLEFILEAAAAAAAAAAAA', Buffer.from('conteúdo do primeiro anexo')],
    ['01JEXAMPLEFILEBBBBBBBBBBBB', Buffer.alloc(100_000, 3)],
  ]);
  for (const [name, bytes] of files) await writeFile(join(uploads.path, name), bytes);
  return files;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

test('the backup file holds the encrypted dump, the encrypted files and the manifest', async () => {
  const key = await testBackupKey();
  const files = await seedUploads();

  const written = await writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump, files: () => filesArchive(uploads.path) },
    manifest: details,
    signal: new AbortController().signal,
  });

  expect(await readdir(backups.path)).toEqual([FILE_NAME]);
  const bytes = await readFile(join(backups.path, FILE_NAME));
  expect(written).toEqual({ sizeBytes: bytes.length, sha256: sha256(bytes) });
  const entries = await tarEntriesOfFile(join(backups.path, FILE_NAME));
  expect([...entries.keys()]).toEqual(['manifest.json', 'database.dump.age', 'files.tar.gz.age']);
  expect(await decryptPart(entries.get('database.dump.age')!, key.identity)).toEqual(dumpBytes);
  const archive = await decryptPart(entries.get('files.tar.gz.age')!, key.identity);
  expect(await filesInArchive(archive)).toEqual(files);
});

test('the manifest names the key and gives each encrypted part its size and SHA-256', async () => {
  const key = await testBackupKey();
  await seedUploads();

  await writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump, files: () => filesArchive(uploads.path) },
    manifest: details,
    signal: new AbortController().signal,
  });

  const entries = await tarEntriesOfFile(join(backups.path, FILE_NAME));
  const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8')) as BackupManifest;
  const database = entries.get('database.dump.age')!;
  const archive = entries.get('files.tar.gz.age')!;
  expect(manifest).toEqual({
    format: 'axion-flow-backup',
    formatVersion: 1,
    ...details,
    publicKey: key.publicKey,
    includes: { database: true, files: true },
    parts: [
      { name: 'database.dump.age', sizeBytes: database.length, sha256: sha256(database) },
      { name: 'files.tar.gz.age', sizeBytes: archive.length, sha256: sha256(archive) },
    ],
  });
});

test('a dump that fails halfway leaves no file in the folder', async () => {
  const key = await testBackupKey();
  await seedUploads();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: dumpFailingHalfway, files: () => filesArchive(uploads.path) },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ name: 'BackupError', code: 'dump_failed' });
  expect(await readdir(backups.path)).toEqual([]);
});

test('a dump runner that fails with its own code keeps it', async () => {
  const key = await testBackupKey();
  const missing = () =>
    new Readable({
      read() {
        this.destroy(new BackupError('pg_dump_missing', 'No pg_dump is installed'));
      },
    });

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: missing },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ code: 'pg_dump_missing' });
  expect(await readdir(backups.path)).toEqual([]);
});

test('a files folder that does not exist yet gives an empty files part', async () => {
  const key = await testBackupKey();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: {
      database: fakeDump,
      files: () => filesArchive(join(uploads.path, 'not-a-folder', 'x')),
    },
    manifest: details,
    signal: new AbortController().signal,
  });

  // A missing files folder is an install where nobody uploaded anything yet.
  await expect(writing).resolves.toBeDefined();
  const entries = await tarEntriesOfFile(join(backups.path, FILE_NAME));
  const archive = await decryptPart(entries.get('files.tar.gz.age')!, key.identity);
  expect(await filesInArchive(archive)).toEqual(new Map());
});

test('a files folder that is a file fails the backup with files_failed and leaves nothing', async () => {
  const key = await testBackupKey();
  const notAFolder = join(uploads.path, 'just-a-file');
  await writeFile(notAFolder, 'x');

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump, files: () => filesArchive(notAFolder) },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ code: 'files_failed' });
  expect(await readdir(backups.path)).toEqual([]);
});

test('a backup of the files only has no database part, and the manifest says so', async () => {
  const key = await testBackupKey();
  const files = await seedUploads();

  await writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { files: () => filesArchive(uploads.path) },
    manifest: { ...details, pgDumpVersion: null },
    signal: new AbortController().signal,
  });

  const entries = await tarEntriesOfFile(join(backups.path, FILE_NAME));
  expect([...entries.keys()]).toEqual(['manifest.json', 'files.tar.gz.age']);
  const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8')) as BackupManifest;
  expect(manifest.includes).toEqual({ database: false, files: true });
  expect(manifest.pgDumpVersion).toBeNull();
  expect(manifest.parts.map((part) => part.name)).toEqual(['files.tar.gz.age']);
  const archive = await decryptPart(entries.get('files.tar.gz.age')!, key.identity);
  expect(await filesInArchive(archive)).toEqual(files);
});

test('a backup of the database only has no files part, and the manifest says so', async () => {
  const key = await testBackupKey();

  await writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump },
    manifest: details,
    signal: new AbortController().signal,
  });

  const entries = await tarEntriesOfFile(join(backups.path, FILE_NAME));
  expect([...entries.keys()]).toEqual(['manifest.json', 'database.dump.age']);
  const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8')) as BackupManifest;
  expect(manifest.includes).toEqual({ database: true, files: false });
  expect(await decryptPart(entries.get('database.dump.age')!, key.identity)).toEqual(dumpBytes);
});

test('a backup stopped through its signal leaves no file and rejects as aborted', async () => {
  const key = await testBackupKey();
  const controller = new AbortController();
  const endless = () =>
    new Readable({
      read() {
        this.push(Buffer.alloc(16_384, 9));
        controller.abort();
      },
    });

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: endless },
    manifest: details,
    signal: controller.signal,
  });

  await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
  expect(await readdir(backups.path)).toEqual([]);
});

test('a backup never replaces one of the same name', async () => {
  const key = await testBackupKey();
  await writeFile(join(backups.path, FILE_NAME), 'o backup de antes');

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ code: 'write_failed' });
  expect(await readdir(backups.path)).toEqual([FILE_NAME]);
  expect(await readFile(join(backups.path, FILE_NAME), 'utf8')).toBe('o backup de antes');
});

test('a disk that fills up while the outer tar is written: write_failed, nothing left, no crash', async () => {
  const key = await testBackupKey();
  await seedUploads();
  const uncaught = uncaughtErrors();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump, files: () => filesArchive(uploads.path) },
    manifest: details,
    signal: new AbortController().signal,
    openFile: diskWatching((name, bytes) =>
      name === OUTER_PARTIAL && bytes > 40_000 ? diskFull() : undefined,
    ),
  });

  await expect(writing).rejects.toMatchObject({
    code: 'write_failed',
    message: expect.stringContaining('ENOSPC'),
  });
  await settled();
  expect(uncaught).toEqual([]);
  expect(await readdir(backups.path)).toEqual([]);
});

test('a backup stopped while the outer tar is written leaves nothing and does not crash', async () => {
  const key = await testBackupKey();
  const controller = new AbortController();
  const uncaught = uncaughtErrors();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump },
    manifest: details,
    signal: controller.signal,
    openFile: diskWatching((name, bytes) => {
      if (name === OUTER_PARTIAL && bytes > 5_000) controller.abort();
    }),
  });

  await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
  await settled();
  expect(uncaught).toEqual([]);
  expect(await readdir(backups.path)).toEqual([]);
});

test('a backup stopped while the files are archived leaves nothing and does not crash', async () => {
  const key = await testBackupKey();
  await writeFile(join(uploads.path, '01JEXAMPLEFILECCCCCCCCCCCC'), randomBytes(3_000_000));
  const controller = new AbortController();
  const uncaught = uncaughtErrors();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { files: () => filesArchive(uploads.path) },
    manifest: { ...details, pgDumpVersion: null },
    signal: controller.signal,
    openFile: diskWatching((name, bytes) => {
      if (name.includes('files.tar.gz.age') && bytes > 100_000) controller.abort();
    }),
  });

  await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
  await settled();
  expect(uncaught).toEqual([]);
  expect(await readdir(backups.path)).toEqual([]);
});

test('a disk that fills up while a part is written: write_failed, nothing left, no crash', async () => {
  const key = await testBackupKey();
  const uncaught = uncaughtErrors();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump },
    manifest: details,
    signal: new AbortController().signal,
    openFile: diskWatching((name, bytes) =>
      name !== OUTER_PARTIAL && bytes > 10_000 ? diskFull() : undefined,
    ),
  });

  await expect(writing).rejects.toMatchObject({ code: 'write_failed' });
  await settled();
  expect(uncaught).toEqual([]);
  expect(await readdir(backups.path)).toEqual([]);
});

test('files that fail halfway fail the backup with files_failed, nothing left, no crash', async () => {
  const key = await testBackupKey();
  const uncaught = uncaughtErrors();
  const filesFailingHalfway = () =>
    new Readable({
      read() {
        this.push(Buffer.alloc(80_000, 4));
        this.destroy(Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }));
      },
    });

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump, files: filesFailingHalfway },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ code: 'files_failed' });
  await settled();
  expect(uncaught).toEqual([]);
  expect(await readdir(backups.path)).toEqual([]);
});

test("a second run of the same name never removes the first run's files", async () => {
  const key = await testBackupKey();
  const firstRunsPart = join(backups.path, `${FILE_NAME}.database.dump.age.partial`);
  await writeFile(firstRunsPart, 'parte de outra execução');

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: { database: fakeDump },
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toMatchObject({ code: 'write_failed' });
  expect(await readFile(firstRunsPart, 'utf8')).toBe('parte de outra execução');
});

test('a backup with nothing to back up is refused before anything is written', async () => {
  const key = await testBackupKey();

  const writing = writeBackupFile({
    folder: backups.path,
    fileName: FILE_NAME,
    publicKey: key.publicKey,
    parts: {},
    manifest: details,
    signal: new AbortController().signal,
  });

  await expect(writing).rejects.toThrow(/nothing to back up/i);
  expect(await readdir(backups.path)).toEqual([]);
});

test('removePartialFiles removes what a stopped run left and keeps finished backups', async () => {
  await writeFile(join(backups.path, `${FILE_NAME}.partial`), 'meio arquivo');
  await writeFile(join(backups.path, `${FILE_NAME}.database.dump.age.partial`), 'meia parte');
  await writeFile(join(backups.path, 'axion-flow-backup-2026-12-12-0230.tar'), 'backup pronto');

  await removePartialFiles(backups.path);

  expect(await readdir(backups.path)).toEqual(['axion-flow-backup-2026-12-12-0230.tar']);
});

test('removePartialFiles on a folder that does not exist yet does nothing', async () => {
  await expect(removePartialFiles(join(backups.path, 'not-yet'))).resolves.toBeUndefined();
});

test('encryptStream encrypts to the public key, and the private key gives the bytes back', async () => {
  const key = await testBackupKey();
  const plaintext = Buffer.alloc(200_000, 5);

  const chunks: Buffer[] = [];
  for await (const chunk of encryptStream(Readable.from([plaintext]), key.publicKey))
    chunks.push(chunk as Buffer);
  const encrypted = Buffer.concat(chunks);

  expect(encrypted.includes(plaintext.subarray(0, 64))).toBe(false);
  expect(await decryptPart(encrypted, key.identity)).toEqual(plaintext);
});

test('giving up on the encrypted stream stops reading its source', async () => {
  const key = await testBackupKey();
  const source = new Readable({
    read() {
      this.push(Buffer.alloc(16_384, 2));
    },
  });
  const encrypted = encryptStream(source, key.publicKey);

  await new Promise((done) => encrypted.once('data', done));
  encrypted.destroy();
  await new Promise((done) => source.once('close', done));

  expect(source.destroyed).toBe(true);
});

test('filesArchive leaves out folders inside the files folder (it is flat)', async () => {
  const files = await seedUploads();
  await mkdir(join(uploads.path, 'subfolder'));

  const chunks: Buffer[] = [];
  for await (const chunk of filesArchive(uploads.path)) chunks.push(chunk as Buffer);

  expect(await filesInArchive(Buffer.concat(chunks))).toEqual(files);
});
