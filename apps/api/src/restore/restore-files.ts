// The uploaded files of a backup put back in RR_FILES_DIR. Every file is named by a key that never
// means anything else (files/store.ts), so a file already here is the same file and is kept, and
// the backup's are added beside the ones in use: until the database is replaced nothing changes for
// anyone, and giving up is removing what was added.
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import * as tar from 'tar-stream';
import { RestoreRefusal } from './restore-refusal.js';

const FILE_KEY = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** A file still being written; never a key, so nothing takes it for an upload. */
const PARTIAL = '.restoring';

/** Calls `onFile` with each file of the archive, which must read its stream to the end. */
async function eachFile(
  archive: Readable,
  onFile: (name: string, size: number, content: Readable) => Promise<void>,
): Promise<void> {
  const extract = tar.extract();
  const reading = pipeline(archive, createGunzip(), extract);
  // Awaited below; this only keeps a failure from going unhandled while a file is written.
  reading.catch(() => undefined);
  for await (const entry of extract) {
    const { name, type, size } = entry.header;
    if (type !== 'file' || !FILE_KEY.test(name))
      throw new RestoreRefusal('damaged', 'The archive holds something that is no uploaded file');
    await onFile(name, size ?? 0, entry as unknown as Readable);
  }
  await reading;
}

/** Reads the whole archive without writing: how many files, and the room those not here take. */
export async function measureFiles(
  archive: Readable,
  filesDir: string,
): Promise<{ fileCount: number; missingBytes: number }> {
  let fileCount = 0;
  let missingBytes = 0;
  await eachFile(archive, async (name, size, content) => {
    fileCount += 1;
    if (!(await isHere(join(filesDir, name), size))) missingBytes += size;
    content.resume();
    await finished(content);
  });
  return { fileCount, missingBytes };
}

async function isHere(path: string, size: number): Promise<boolean> {
  const info = await stat(path).catch(() => null);
  return info?.isFile() === true && info.size === size;
}

/**
 * Adds the archive's files that are not here yet; on a failure takes back those it added. One here
 * cut short or damaged (another size) is made whole, and stays so whatever happens next.
 */
export async function restoreFiles(
  archive: Readable,
  filesDir: string,
): Promise<{ added: string[]; names: Set<string> }> {
  await mkdir(filesDir, { recursive: true });
  const added: string[] = [];
  const names = new Set<string>();
  try {
    await eachFile(archive, async (name, size, content) => {
      names.add(name);
      const path = join(filesDir, name);
      if (await isHere(path, size)) {
        content.resume();
        await finished(content);
        return;
      }
      const isNew = (await stat(path).catch(() => null)) === null;
      const partial = `${name}${PARTIAL}`;
      added.push(partial);
      await pipeline(content, createWriteStream(join(filesDir, partial), { flush: true }));
      await rename(join(filesDir, partial), path);
      added.pop();
      if (isNew) added.push(name);
    });
  } catch (error) {
    await removeFiles(filesDir, added);
    throw error;
  }
  return { added, names };
}

export async function removeFiles(filesDir: string, names: readonly string[]): Promise<void> {
  for (const name of names) await rm(join(filesDir, name), { force: true });
}

/** The uploaded files here that are not in `names`, and what a stopped restore left half written. */
export async function filesNotIn(filesDir: string, names: ReadonlySet<string>): Promise<string[]> {
  const here = await readdir(filesDir).catch(() => []);
  return here.filter((name) => name.endsWith(PARTIAL) || (FILE_KEY.test(name) && !names.has(name)));
}
