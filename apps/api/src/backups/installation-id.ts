// The id of this server's backups folder (ruling R21): `<RR_BACKUPS_DIR>/.installation-id`, a
// ULID the worker writes once, readable by the server's own user only. The backup settings record
// the id of the server they run on, and a database restored or copied to another server keeps
// that record while its backups folder there has another id (or gets one): backups then pause, so
// a test copy never writes into the first server's destinations, until an administrator presses
// "Ativar backups neste servidor". The api reads the id (its mount of the folder is read-only);
// only the worker makes it.
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@rr/shared';

export const INSTALLATION_ID_FILE = '.installation-id';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * This server's id; null when the worker has not made it yet, or the file holds no id or cannot
 * be read. Null tells nothing either way: the api then treats the settings as this server's, as
 * it did before the worker's first pass, and the worker itself still refuses to back up.
 */
export async function readInstallationId(folder: string): Promise<string | null> {
  try {
    const text = await fileText(folder);
    return text !== null && ULID.test(text) ? text : null;
  } catch {
    return null;
  }
}

/**
 * This server's id, made when the folder has none (the worker, at each pass). Written whole under
 * another name and linked into place, which fails when the file exists: two workers starting at
 * once never replace each other's id, and a reader never sees half a file. A file that holds no id
 * is not replaced (someone put it there): this throws, and no backup runs until it is fixed.
 */
export async function ensureInstallationId(folder: string): Promise<string> {
  const found = await existingId(folder);
  if (found !== null) return found;

  await mkdir(folder, { recursive: true });
  const id = newId();
  const draft = join(folder, `${INSTALLATION_ID_FILE}.${id}.new`);
  await writeFile(draft, `${id}\n`, { mode: 0o600, flag: 'wx' });
  try {
    await link(draft, join(folder, INSTALLATION_ID_FILE));
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // Another worker was first: its id is this server's.
    const winner = await existingId(folder);
    if (winner === null) throw error;
    return winner;
  } finally {
    await rm(draft, { force: true });
  }
}

/** The id in the file; null when there is no file; throws when the file holds no id. */
async function existingId(folder: string): Promise<string | null> {
  const text = await fileText(folder);
  if (text === null) return null;
  if (!ULID.test(text)) {
    throw new Error(`${INSTALLATION_ID_FILE} in the backups folder holds no id; fix or remove it`);
  }
  return text;
}

/** The file's text without the line end; null when there is no file (or no folder). */
async function fileText(folder: string): Promise<string | null> {
  try {
    return (await readFile(join(folder, INSTALLATION_ID_FILE), 'utf8')).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
