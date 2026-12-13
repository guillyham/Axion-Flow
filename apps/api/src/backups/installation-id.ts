// The id of this server's backups folder (ruling R21): `<RR_BACKUPS_DIR>/.installation-id`, a
// ULID the worker writes once, readable by the server's own user only. The backup settings record
// the id of the server they run on, and a database restored or copied to another server keeps
// that record while its backups folder there has another id (or gets one): backups then pause, so
// a test copy never writes into the first server's destinations, until an administrator presses
// "Ativar backups neste servidor". The same happens when this server's backups folder is made
// again or moved without its hidden files (a new id). The api reads the id (its mount of the
// folder is read-only); only the worker makes it.
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { newId } from '@rr/shared';

export const INSTALLATION_ID_FILE = '.installation-id';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * This server's id; null when the worker has not made it yet, or the file holds no id or cannot
 * be read. Null is no id the settings could record: settings that record one are then paused
 * (backup-overview.ts, `isRestoredCopy`), as a folder made again or moved has a new id anyway.
 */
export async function readInstallationId(folder: string): Promise<string | null> {
  try {
    const text = await fileText(folder);
    return text !== null && ULID.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** How a folder that refuses links (some network or Windows file systems) is told. */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EXDEV', 'EOPNOTSUPP', 'ENOSYS']);

/**
 * This server's id, made when the folder has none (the worker, at each pass). Written whole under
 * another name and linked into place, which fails when the file exists: two workers starting at
 * once never replace each other's id, and a reader never sees half a file. A folder that cannot
 * hold links gets the file written in place, still only when there is none (`wx`); a reader may
 * then catch it half written, which reads as no id for a moment (`settledId`). A file that holds
 * no id is not replaced (someone put it there): this throws, and no backup runs until it is fixed.
 * `fs.link`: for the tests, a folder that refuses links.
 */
export async function ensureInstallationId(
  folder: string,
  fs: { link: (existing: string, made: string) => Promise<void> } = { link },
): Promise<string> {
  const found = await existingId(folder);
  if (found !== null) return found;

  await mkdir(folder, { recursive: true });
  const id = newId();
  const target = join(folder, INSTALLATION_ID_FILE);
  const draft = join(folder, `${INSTALLATION_ID_FILE}.${id}.new`);
  await writeFile(draft, `${id}\n`, { mode: 0o600, flag: 'wx' });
  try {
    await fs.link(draft, target);
    return id;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (NO_LINKS.has(code)) return await writeInPlace(folder, target, id);
    if (code !== 'EEXIST') throw error;
    // Another worker was first: its id is this server's.
    return await settledId(folder);
  } finally {
    await rm(draft, { force: true });
  }
}

/** Writes the id file itself, unless one is there already: then that one is this server's. */
async function writeInPlace(folder: string, target: string, id: string): Promise<string> {
  try {
    await writeFile(target, `${id}\n`, { mode: 0o600, flag: 'wx' });
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return await settledId(folder);
  }
}

/** The id another worker just made: written in place, it may be half there for a moment. */
async function settledId(folder: string): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const id = await existingId(folder);
      if (id !== null) return id;
    } catch (error) {
      if (attempt >= 20) throw error;
    }
    if (attempt >= 20) throw new Error(`${INSTALLATION_ID_FILE} vanished while it was made`);
    await delay(25);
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
