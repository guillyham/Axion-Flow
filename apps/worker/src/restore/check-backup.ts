// Step 3 of Restaurar backup: is the file that arrived a whole backup this server can restore, and
// what is in it? Reads everything once, to the last byte, the way the restore will, and writes
// nothing. A problem is a RestoreRefusal with the reason the screen explains.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { editedMigrations, migrationsFolder } from '@rr/db';
import type { BackupLayout, RestoreCounts, RestoreOverview } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { majorOfVersionNum } from '@rr/api/src/backups/dump.js';
import { backupLayoutOf, openPart } from '@rr/api/src/restore/backup-reader.js';
import { DumpCounter } from '@rr/api/src/restore/dump-contents.js';
import { startDumpToSql } from '@rr/api/src/restore/replace-database.js';
import { measureFiles } from '@rr/api/src/restore/restore-files.js';
import { RestoreRefusal } from '@rr/api/src/restore/restore-refusal.js';
import { restoreToolsDir } from '@rr/api/src/restore/restore-tools.js';
import type { RestoreDeps } from './restore-deps.js';

export type FileKeys = Map<string, Uint8Array>;
type Manifest = (BackupLayout & { ok: true })['manifest'];

/** Beside its SQL text, a database's indexes and the copy the old one still takes. */
const DATABASE_ROOM = 2;

export async function checkBackup(
  deps: RestoreDeps,
  path: string,
  publicKey: string,
  fileKeys: FileKeys,
  onPercent: (percent: number) => void,
): Promise<RestoreOverview> {
  const { manifest, parts } = await backupLayoutOf(path);
  // What is here is backed up with the manifest's key: it has to be one the person holds.
  if (manifest.publicKey !== publicKey)
    throw new RestoreRefusal('wrong_key', 'The backup names another key than the one chosen');
  const tools = manifest.includes.database ? await toolsFor(deps, manifest) : null;
  if (tools) await refuseSuperuser(deps);
  const here = await countsHere(deps);

  const total = parts.reduce((sum, part) => sum + part.sizeBytes, 0);
  let read = 0;
  const onBytes = (count: number) => {
    read += count;
    onPercent(Math.min(99, Math.floor((read / total) * 100)));
  };
  const opened = async (name: string) => {
    const part = parts.find((candidate) => candidate.name === name);
    const fileKey = fileKeys.get(name);
    if (!part) return null;
    if (!fileKey) throw new RestoreRefusal('wrong_key', `No key was sent for ${name}`);
    return await openPart(path, part, fileKey, onBytes, deps.signal);
  };

  const dump = await opened('database.dump.age');
  const contents = dump && tools ? await dumpContents(deps, tools, dump) : null;
  const archive = await opened('files.tar.gz.age');
  const files = archive ? await measureFiles(archive, deps.config.filesDir) : null;

  const isEmptyHere = isEmpty(here);
  const needed =
    (files?.missingBytes ?? 0) +
    (contents ? contents.textBytes * DATABASE_ROOM : 0) +
    // The safety backup: what is here is taken to be as big as what comes.
    (contents && !isEmptyHere ? total : 0);
  const free = await deps.freeBytes(deps.config.backupsDir);
  if (free < needed)
    throw new RestoreRefusal('no_space', `${needed} bytes needed, ${free} free on the server`);

  return {
    createdAt: manifest.createdAt,
    includes: manifest.includes,
    inBackup: contents?.counts ?? null,
    filesInBackup: files?.fileCount ?? null,
    here,
    makesSafetyBackup: contents !== null && !isEmptyHere,
  };
}

/** A new install: nobody but whoever installed it, and nothing made yet. */
export function isEmpty({ people, ...made }: RestoreCounts): boolean {
  return people <= 1 && Object.values(made).every((count) => count === 0);
}

/**
 * The backup's SQL runs with this program's login. As a superuser's it could leave the database
 * and run programs on its server, so a server in use must not be set up that way.
 */
async function refuseSuperuser(deps: RestoreDeps): Promise<void> {
  if (deps.config.nodeEnv !== 'production') return;
  const { rows } = await deps.db.execute<{ is_superuser: boolean }>(
    sql`SELECT rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user`,
  );
  if (rows[0]?.is_superuser)
    throw new RestoreRefusal('check_failed', 'MIGRATOR_DATABASE_URL logs in as a superuser');
}

/** The tools to read the dump with; refused when a newer version of the app or database made it. */
export async function toolsFor(deps: RestoreDeps, manifest: Manifest): Promise<string> {
  if (manifest.lastMigration === null)
    throw new RestoreRefusal('unreadable_database', 'The backup does not say its version');
  if (!knownMigrations().has(manifest.lastMigration))
    throw new RestoreRefusal('newer_version', `Made by a newer version: ${manifest.lastMigration}`);
  const { rows } = await deps.db.execute<{ version: string }>(
    sql`SELECT current_setting('server_version_num') AS version`,
  );
  const serverMajor = majorOfVersionNum(Number(rows[0]!.version));
  const madeOn = Number.parseInt(manifest.postgresServerVersion ?? '', 10);
  if (madeOn > serverMajor)
    throw new RestoreRefusal(
      'newer_version',
      `Made on PostgreSQL ${madeOn}; this is ${serverMajor}`,
    );
  return await restoreToolsDir({
    configuredBinDir: deps.config.backupsPgBinDir,
    serverMajor,
    pgDumpMajor: Number.parseInt(manifest.pgDumpVersion ?? '', 10) || serverMajor,
  });
}

function knownMigrations(): Set<string> {
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { tag: string }[] };
  return new Set(journal.entries.map((entry) => entry.tag));
}

/** Goes through the whole dump as the restore will, into a counter instead of the database. */
async function dumpContents(
  deps: RestoreDeps,
  binDir: string,
  dump: Awaited<ReturnType<typeof openPart>>,
): Promise<{ counts: RestoreCounts; textBytes: number }> {
  const counter = new DumpCounter();
  const { sql: text, ended } = startDumpToSql(binDir, dump, deps.signal);
  const [counting, dumping] = await Promise.allSettled([
    pipeline(text, counter as Writable, { signal: deps.signal }),
    ended,
  ]);
  deps.signal.throwIfAborted();
  const failure = [dumping, counting].find((result) => result.status === 'rejected');
  if (failure) {
    if (failure.reason instanceof RestoreRefusal) throw failure.reason;
    throw new RestoreRefusal('unreadable_database', String(failure.reason), {
      cause: failure.reason,
    });
  }
  if (!counter.isRestricted)
    throw new RestoreRefusal('check_failed', "PostgreSQL's tools here are too old: update them");
  const edited = editedMigrations(counter.migrations, migrationsFolder);
  if (edited.length > 0)
    throw new RestoreRefusal('newer_version', `Made by another version of ${edited.join(', ')}`);
  const { companies, ...counts } = counter.counts;
  if (companies === 0) throw new RestoreRefusal('unreadable_database', 'The dump holds no company');
  if (companies > 1) throw new RestoreRefusal('several_companies', 'The dump holds several');
  return { counts, textBytes: counter.textBytes };
}

/** What is here now, counted as the dump's rows are. */
export async function countsHere(deps: RestoreDeps): Promise<RestoreCounts> {
  const { rows } = await deps.db.execute<Record<keyof RestoreCounts | 'companies', string>>(sql`
    SELECT (SELECT count(*) FROM companies) AS companies,
           (SELECT count(*) FROM users WHERE NOT is_bot) AS people,
           (SELECT count(*) FROM clients) AS clients,
           (SELECT count(*) FROM projects) AS projects,
           (SELECT count(*) FROM boards) AS boards,
           (SELECT count(*) FROM tasks) AS tasks,
           (SELECT count(*) FROM time_entries) AS "timeEntries",
           (SELECT count(*) FROM attachments) AS attachments`);
  const { companies, ...counted } = rows[0]!;
  // A restore replaces everything: another company's data would go with it.
  if (Number(companies) > 1)
    throw new RestoreRefusal('several_companies', 'This server holds several companies');
  return Object.fromEntries(
    Object.entries(counted).map(([name, count]) => [name, Number(count)]),
  ) as RestoreCounts;
}
