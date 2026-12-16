// The folder `pg_restore` and `psql` run from in a restore. One folder for both: what a newer
// `pg_restore` writes may use words an older `psql` does not know.
import { DEBIAN_POSTGRES_ROOT, installedPgMajors } from '../backups/dump.js';
import { RestoreRefusal } from './restore-refusal.js';

/** The closest tools at least as new as this server and as the `pg_dump` that made the backup. */
export async function restoreToolsDir(options: {
  /** RR_BACKUPS_PG_BIN_DIR: development outside Docker. */
  configuredBinDir: string | null;
  serverMajor: number;
  pgDumpMajor: number;
  installedRoot?: string;
}): Promise<string> {
  if (options.configuredBinDir !== null) return options.configuredBinDir;
  const root = options.installedRoot ?? DEBIAN_POSTGRES_ROOT;
  const needed = Math.max(options.serverMajor, options.pgDumpMajor);
  const majors = (await installedPgMajors(root)).map(Number).sort((a, b) => a - b);
  const chosen = majors.find((major) => major >= needed);
  if (chosen === undefined)
    throw new RestoreRefusal('newer_version', `No PostgreSQL ${needed} tools to read the backup`);
  return `${root}/${chosen}/bin`;
}
