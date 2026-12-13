// Writing the one file a backup is (backups design, "The backup file"): a plain tar holding
// `manifest.json` (no data in it), `database.dump.age` and `files.tar.gz.age`, each part encrypted
// with age as it streams. Each part is written encrypted under a temporary name first, so the
// outer tar can give its size; the outer tar is written under a temporary name too and renamed
// only once complete. Every temporary name ends in `.partial`: a run that fails removes its own,
// and the worker removes those of a run that crashed when it starts (removePartialFiles).
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PassThrough, Transform, type Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupErrorCode } from '@rr/shared';
import { Encrypter } from 'age-encryption';
import * as tar from 'tar-stream';
import { asBackupError, BackupError } from './backup-error.js';
import { encryptStream } from './encrypt.js';
import { addTarEntry } from './tar-entry.js';

const PARTIAL = '.partial';
/** Backups are encrypted, but still only for the server's own user to read. */
const FILE_MODE = 0o600;

/** What the caller knows about the backup; writeBackupFile adds the key and the parts. */
export type BackupManifestDetails = {
  /** The release or commit the worker's image was built from (RR_APP_VERSION). */
  appVersion: string;
  /**
   * The newest migration the database had applied (`0023_backups`): restore with a version whose
   * migrations include it. Null when the database is left out or it cannot be read.
   */
  lastMigration: string | null;
  /** The PostgreSQL server's release ("17.12"). */
  postgresServerVersion: string | null;
  /** The release of the pg_dump that made the dump; null when the database is left out. */
  pgDumpVersion: string | null;
  /** ISO 8601. */
  createdAt: string;
};

export type BackupPartName = 'database.dump.age' | 'files.tar.gz.age';

/** `manifest.json`: what a person restoring a backup needs to know before decrypting it. */
export type BackupManifest = BackupManifestDetails & {
  format: 'axion-flow-backup';
  formatVersion: 1;
  /** The age public key the parts are encrypted to: its private key opens them. */
  publicKey: string;
  includes: { database: boolean; files: boolean };
  /** Size and SHA-256 of each encrypted part, as stored in the tar. */
  parts: { name: BackupPartName; sizeBytes: number; sha256: string }[];
};

export type BackupParts = { database?: () => Readable; files?: () => Readable };

/** Creates a new file and resolves once it is open; refuses one that exists already. */
export type FileOpener = (path: string) => Promise<Writable>;

type PartSpec = {
  key: keyof BackupParts;
  name: BackupPartName;
  /** The code a failure to read this part's source gets. */
  readFailure: BackupErrorCode;
  readFailureMessage: string;
};

const PART_SPECS: PartSpec[] = [
  {
    key: 'database',
    name: 'database.dump.age',
    readFailure: 'dump_failed',
    readFailureMessage: 'Reading the database failed',
  },
  {
    key: 'files',
    name: 'files.tar.gz.age',
    readFailure: 'files_failed',
    readFailureMessage: 'Reading the uploaded files failed',
  },
];

type WrittenPart = { name: BackupPartName; path: string; sizeBytes: number; sha256: string };

/**
 * Writes `<folder>/<fileName>` with the parts given (a part left out is absent from the tar, and
 * the manifest says so) and returns its size and SHA-256. On any failure every `.partial` file of
 * this run is removed and the error rethrown: a BackupError with its code, or the AbortError of
 * `signal`.
 */
export async function writeBackupFile(options: {
  folder: string;
  fileName: string;
  publicKey: string;
  parts: BackupParts;
  manifest: BackupManifestDetails;
  signal: AbortSignal;
  /** How files are created; tests give a disk that fails. */
  openFile?: FileOpener;
}): Promise<{ sizeBytes: number; sha256: string }> {
  const { folder, fileName, publicKey, signal } = options;
  const openFile = options.openFile ?? openNewFile;
  if (basename(fileName) !== fileName) throw new Error(`Not a file name: ${fileName}`);
  const included = PART_SPECS.filter((spec) => options.parts[spec.key]);
  if (!included.length) throw new Error('Nothing to back up: neither the database nor the files');
  assertPublicKey(publicKey);
  signal.throwIfAborted();

  // Only files this run created: another run's file of the same name is never removed.
  const partialPaths: string[] = [];
  const create = async (path: string) => {
    const file = await openFile(path);
    partialPaths.push(path);
    return file;
  };
  try {
    await mkdir(folder, { recursive: true });
    // Renaming over it would replace a good backup with this one.
    if (await exists(join(folder, fileName)))
      throw new BackupError('write_failed', `A backup named ${fileName} already exists`);
    const written: WrittenPart[] = [];
    for (const spec of included) {
      const path = join(folder, `${fileName}.${spec.name}${PARTIAL}`);
      const file = await create(path);
      const source = startSource(spec, options.parts[spec.key]!, file);
      written.push({
        name: spec.name,
        path,
        ...(await writeEncrypted(source, publicKey, file, signal)),
      });
    }
    const manifest = manifestOf(options, written);
    const outerPath = join(folder, `${fileName}${PARTIAL}`);
    const result = await writeOuterTar(await create(outerPath), manifest, written, signal);
    await rename(outerPath, join(folder, fileName));
    // The backup is complete; a part that will not go away is removed at the next start.
    await removeQuietly(written.map((part) => part.path));
    return result;
  } catch (error) {
    await removeQuietly(partialPaths);
    throw asBackupError(error, 'write_failed', writeFailureMessage(error));
  }
}

/** Removes the `.partial` files a stopped run left in the backups folder. */
export async function removePartialFiles(folder: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const partial = names.filter((name) => name.endsWith(PARTIAL));
  await Promise.all(partial.map((name) => rm(join(folder, name), { force: true })));
}

/** Refuses a key age cannot encrypt to before any part starts (it was checked when saved). */
function assertPublicKey(publicKey: string): void {
  try {
    new Encrypter().addRecipient(publicKey);
  } catch (error) {
    throw new BackupError('unexpected', 'The saved public key is not an age public key', {
      cause: error,
    });
  }
}

/**
 * The part's source with its read failures given the part's code, so a failure while writing
 * (`write_failed`) is told apart from one while reading the database or the files.
 */
function startSource(spec: PartSpec, start: () => Readable, file: Writable): Readable {
  let source: Readable;
  try {
    source = start();
  } catch (error) {
    // Closed, so the failed run can remove it (Windows cannot delete an open file).
    file.destroy();
    throw asBackupError(error, spec.readFailure, spec.readFailureMessage);
  }
  const coded = new PassThrough();
  source.on('error', (error) => {
    coded.destroy(asBackupError(error, spec.readFailure, spec.readFailureMessage));
  });
  coded.once('close', () => {
    if (!source.destroyed) source.destroy();
  });
  source.pipe(coded);
  return coded;
}

async function writeEncrypted(
  source: Readable,
  publicKey: string,
  file: Writable,
  signal: AbortSignal,
): Promise<{ sizeBytes: number; sha256: string }> {
  const digest = new SizeAndDigest();
  await pipeline(encryptStream(source, publicKey), digest, file, { signal });
  return digest.result();
}

function manifestOf(
  options: { publicKey: string; parts: BackupParts; manifest: BackupManifestDetails },
  written: WrittenPart[],
): BackupManifest {
  return {
    format: 'axion-flow-backup',
    formatVersion: 1,
    ...options.manifest,
    publicKey: options.publicKey,
    includes: { database: Boolean(options.parts.database), files: Boolean(options.parts.files) },
    parts: written.map(({ name, sizeBytes, sha256 }) => ({ name, sizeBytes, sha256 })),
  };
}

/** The outer tar: the manifest first, so it can be read without going through the parts. */
async function writeOuterTar(
  file: Writable,
  manifest: BackupManifest,
  parts: WrittenPart[],
  signal: AbortSignal,
): Promise<{ sizeBytes: number; sha256: string }> {
  const pack = tar.pack();
  const digest = new SizeAndDigest();
  const mtime = new Date(manifest.createdAt);
  const writing = pipeline(pack, digest, file, { signal });
  const adding = (async () => {
    const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await addTarEntry(pack, { name: 'manifest.json', size: 0, mtime, mode: 0o644 }, manifestBytes);
    for (const part of parts) {
      const { size } = await stat(part.path);
      await addTarEntry(pack, { name: part.name, size, mtime, mode: 0o644 }, () =>
        createReadStream(part.path),
      );
    }
    pack.finalize();
  })();
  adding.catch((error: unknown) => pack.destroy(error as Error));
  // Both settle before the caller removes the file: Windows cannot delete a file still open.
  const [written, added] = await Promise.allSettled([writing, adding]);
  if (written.status === 'rejected') throw written.reason;
  if (added.status === 'rejected') throw added.reason;
  return digest.result();
}

/** The FileOpener of a real run. */
async function openNewFile(path: string): Promise<Writable> {
  // `wx`: never over another file; `flush`: on the disk before it is renamed into place.
  const file = createWriteStream(path, { flags: 'wx', mode: FILE_MODE, flush: true });
  await once(file, 'open');
  return file;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function removeQuietly(paths: string[]): Promise<void> {
  await Promise.all(paths.map((path) => rm(path, { force: true }).catch(() => undefined)));
}

function writeFailureMessage(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code ? `Writing the backup file failed (${code})` : 'Writing the backup file failed';
}

/** Passes bytes through, counting them and hashing them with SHA-256. */
class SizeAndDigest extends Transform {
  private readonly hash = createHash('sha256');
  private sizeBytes = 0;

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error: Error | null, chunk: Buffer) => void,
  ) {
    this.hash.update(chunk);
    this.sizeBytes += chunk.length;
    done(null, chunk);
  }

  result(): { sizeBytes: number; sha256: string } {
    return { sizeBytes: this.sizeBytes, sha256: this.hash.digest('hex') };
  }
}
