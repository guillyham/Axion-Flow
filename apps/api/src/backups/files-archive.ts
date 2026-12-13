// The uploaded files part of a backup (backups design, "The backup file"): RR_FILES_DIR as a
// gzipped tar, made as it is read, so it is never on disk unencrypted (backup-file.ts encrypts it
// on the way). The folder is flat: every upload is one file named by its key (files/store.ts),
// so folders inside it are not ours and are left out.
import type { Dirent } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import * as tar from 'tar-stream';
import { asBackupError } from './backup-error.js';
import { addTarEntry } from './tar-entry.js';

/**
 * A tar.gz of the files directly inside `filesDir`, named as they are there. A folder that does
 * not exist yet (nobody uploaded anything) gives an empty archive; any other read failure fails
 * the stream with `files_failed`.
 */
export function filesArchive(filesDir: string): Readable {
  const pack = tar.pack();
  const gzip = createGzip();
  pack.pipe(gzip);
  const fail = (error: unknown) => {
    gzip.destroy(asBackupError(error, 'files_failed', 'Reading the uploaded files failed'));
    // Without an error: the archive's reader hears of it through gzip, nobody listens to pack.
    pack.destroy();
  };
  pack.on('error', fail);
  addFiles(pack, filesDir).then(() => pack.finalize(), fail);
  // Whoever reads the archive gave up (the backup failed or was stopped): stop reading files.
  gzip.once('close', () => {
    if (!gzip.readableEnded) pack.destroy();
  });
  return gzip;
}

async function addFiles(pack: tar.Pack, filesDir: string): Promise<void> {
  for (const entry of await filesIn(filesDir)) {
    if (entry.isFile()) await addFile(pack, join(filesDir, entry.name), entry.name);
  }
}

async function filesIn(filesDir: string): Promise<Dirent[]> {
  try {
    const entries = await readdir(filesDir, { withFileTypes: true });
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * One file as one tar entry. It is opened before its size is read, so a file deleted meanwhile
 * (an attachment removed during the backup) is either skipped or read whole from the open handle.
 */
async function addFile(pack: tar.Pack, path: string, name: string): Promise<void> {
  const handle = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!handle) return;
  try {
    const info = await handle.stat();
    const header = { name, size: info.size, mtime: info.mtime, mode: 0o644 };
    if (info.size === 0) {
      await addTarEntry(pack, header, Buffer.alloc(0));
      return;
    }
    // Exactly the size the header says, even if the file grew after the stat.
    const bytes = () => handle.createReadStream({ start: 0, end: info.size - 1, autoClose: false });
    await addTarEntry(pack, header, bytes);
  } finally {
    await handle.close();
  }
}
