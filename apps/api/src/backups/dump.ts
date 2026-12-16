// The database part of a backup: pg_dump's custom-format output as a stream (backups design,
// "Running it (worker)"). It dumps the `public` schema as the app's own runtime user, without
// owners or grants, so it restores into a fresh install's empty database as its migrator (the
// extensions, which a `public`-only dump leaves out, are created first: docs/self-hosting.md).
//
// The client must be as new as the server, and pg_restore must read what it wrote, so the worker
// image carries more than one major and the run picks by the server's `server_version_num`.
// The connection goes to pg_dump through PG* variables: a password on the command line is
// visible to every process on the machine. On Linux it runs at the lowest CPU and I/O priority
// (lowPriorityPrefix), so a backup does not slow down people using the app.
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { promisify } from 'node:util';
import { BackupError } from './backup-error.js';

/** Starts a dump of the database at `databaseUrl`; the stream fails if pg_dump does. */
export type DumpRunner = (databaseUrl: string, signal: AbortSignal) => Readable;

/** Where the PostgreSQL Debian packages put each major's client tools. */
export const DEBIAN_POSTGRES_ROOT = '/usr/lib/postgresql';

/** How much of pg_dump's error output a failure keeps, from its end. */
const STDERR_KEPT_CHARACTERS = 4000;
/** How much of it goes into the run's error message (backup_runs.error_message is 500). */
const MESSAGE_DETAIL_CHARACTERS = 300;

const run = promisify(execFile);

export type PgTool = 'pg_dump' | 'pg_restore' | 'psql';

function executableName(tool: PgTool): string {
  return process.platform === 'win32' ? `${tool}.exe` : tool;
}

/** The path of a client tool in a bin folder. */
export function pgToolPath(binDir: string, tool: PgTool): string {
  return join(binDir, executableName(tool));
}

/** The major release of a `server_version_num` (170012 is 17.12). */
export function majorOfVersionNum(serverVersionNum: number): number {
  return Math.floor(serverVersionNum / 10000);
}

/**
 * The bin folder of the installed client to dump a server of `serverVersionNum` with, from the
 * installed majors (`installedPgMajors`). The server's own major when installed, so its own
 * pg_restore reads the dump; else the closest newer one. None at least as new: `pg_dump_missing`.
 */
export function pgDumpBinDirFor(serverVersionNum: number, installed: string[]): string {
  const serverMajor = majorOfVersionNum(serverVersionNum);
  const usable = installed
    .map(Number)
    .filter((major) => Number.isInteger(major) && major >= serverMajor)
    .sort((a, b) => a - b);
  const chosen = usable[0];
  if (chosen === undefined) {
    const found = installed.length ? installed.join(', ') : 'none';
    throw new BackupError(
      'pg_dump_missing',
      `No pg_dump for PostgreSQL ${serverMajor} or newer is installed (found: ${found})`,
    );
  }
  return `${DEBIAN_POSTGRES_ROOT}/${chosen}/bin`;
}

/** The majors under `root` (`/usr/lib/postgresql/<major>/bin`) whose bin folder has a pg_dump. */
export async function installedPgMajors(root: string = DEBIAN_POSTGRES_ROOT): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const majors: string[] = [];
  for (const name of names.filter((entry) => /^\d+$/.test(entry)).sort()) {
    if (await exists(pgToolPath(join(root, name, 'bin'), 'pg_dump'))) majors.push(name);
  }
  return majors;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** pg_dump's release, as `pg_dump --version` gives it ("17.12"); `pg_dump_missing` when it cannot run. */
export async function pgDumpVersion(binDir: string): Promise<string> {
  try {
    const { stdout } = await run(pgToolPath(binDir, 'pg_dump'), ['--version'], {
      windowsHide: true,
      timeout: 15_000,
    });
    const version = /\(PostgreSQL\) (\d+(?:\.\d+)?)/.exec(stdout)?.[1];
    if (version) return version;
  } catch (error) {
    throw new BackupError('pg_dump_missing', `pg_dump cannot run from ${binDir}`, {
      cause: error,
    });
  }
  throw new BackupError('pg_dump_missing', `pg_dump in ${binDir} did not say its version`);
}

/**
 * The pg_dump to back up a server of `serverVersionNum` with, and its release for the manifest.
 * RR_BACKUPS_PG_BIN_DIR when set (development outside Docker), else the installed Debian client
 * pgDumpBinDirFor picks. Either way one older than the server is refused with `pg_dump_missing`.
 */
export async function findPgDump(options: {
  configuredBinDir: string | null;
  serverVersionNum: number;
  installedRoot?: string;
}): Promise<{ binDir: string; version: string }> {
  const binDir =
    options.configuredBinDir ??
    pgDumpBinDirFor(options.serverVersionNum, await installedPgMajors(options.installedRoot));
  const version = await pgDumpVersion(binDir);
  const serverMajor = majorOfVersionNum(options.serverVersionNum);
  if (Number.parseInt(version, 10) < serverMajor)
    throw new BackupError(
      'pg_dump_missing',
      `pg_dump ${version} is older than the PostgreSQL ${serverMajor} server`,
    );
  return { binDir, version };
}

/** What pg_dump is asked for; the connection is never in here (pgConnectionEnvironment). */
export function pgDumpArguments(): string[] {
  return [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    '--schema=public',
    // Never wait for a password prompt nobody can answer.
    '--no-password',
  ];
}

/** libpq parameters a DATABASE_URL may carry in its query, and the variable each becomes. */
const QUERY_PARAMETER_VARIABLES: Record<string, string> = {
  host: 'PGHOST',
  port: 'PGPORT',
  sslmode: 'PGSSLMODE',
  sslrootcert: 'PGSSLROOTCERT',
  sslcert: 'PGSSLCERT',
  sslkey: 'PGSSLKEY',
  options: 'PGOPTIONS',
  application_name: 'PGAPPNAME',
};

/**
 * The environment a PostgreSQL client tool connects with: `base` (for PATH and the like), plus
 * the parts of `databaseUrl` and its libpq query parameters. Of the base's own PG* variables only
 * the TLS ones (PGSSL*) are kept, as an operator's defaults the URL may override: any other could
 * point the dump at another server, user or database than the app's.
 */
export function pgConnectionEnvironment(
  databaseUrl: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { PGAPPNAME: 'axion-flow-backup' };
  for (const [name, value] of Object.entries(base)) {
    const upper = name.toUpperCase();
    if (!upper.startsWith('PG') || upper.startsWith('PGSSL')) environment[name] = value;
  }
  const url = new URL(databaseUrl);
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  if (host) environment.PGHOST = decodeURIComponent(host);
  if (url.port) environment.PGPORT = url.port;
  if (url.username) environment.PGUSER = decodeURIComponent(url.username);
  if (url.password) environment.PGPASSWORD = decodeURIComponent(url.password);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database) environment.PGDATABASE = database;
  for (const [parameter, value] of url.searchParams) {
    const variable = QUERY_PARAMETER_VARIABLES[parameter];
    if (variable) environment[variable] = value;
  }
  return environment;
}

/** The full path of an executable `name` in one of the folders of `pathVariable`; null: none. */
export async function findExecutableOnPath(
  name: string,
  pathVariable: string = process.env.PATH ?? '',
): Promise<string | null> {
  for (const folder of pathVariable.split(delimiter).filter(Boolean)) {
    const candidate = join(folder, name);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

/**
 * What goes in front of pg_dump so a backup does not slow down people using the app (the server
 * is small): on Linux, `ionice -c 3 -t` (idle I/O class; `-t` carries on if the kernel refuses)
 * and `nice -n 19` (lowest CPU priority), each when installed (util-linux and coreutils in Debian).
 * Empty elsewhere (Windows has neither) and when neither is installed. This lowers only pg_dump's
 * own process: the PostgreSQL backend that reads the tables for it keeps its normal priority.
 */
export async function lowPriorityPrefix(
  options: {
    platform?: NodeJS.Platform;
    findTool?: (name: string) => Promise<string | null>;
  } = {},
): Promise<string[]> {
  if ((options.platform ?? process.platform) !== 'linux') return [];
  const findTool = options.findTool ?? ((name: string) => findExecutableOnPath(name));
  const prefix: string[] = [];
  const ionice = await findTool('ionice');
  if (ionice) prefix.push(ionice, '-c', '3', '-t');
  const nice = await findTool('nice');
  if (nice) prefix.push(nice, '-n', '19');
  return prefix;
}

/** The command and arguments that start the pg_dump in `binDir`, behind `prefix` when given. */
export function pgDumpCommandLine(
  binDir: string,
  prefix: string[],
): { command: string; args: string[] } {
  const pgDump = pgToolPath(binDir, 'pg_dump');
  const [first, ...rest] = prefix;
  if (first === undefined) return { command: pgDump, args: pgDumpArguments() };
  return { command: first, args: [...rest, pgDump, ...pgDumpArguments()] };
}

/**
 * The default DumpRunner: the pg_dump in `binDir` (findPgDump chooses it), started behind
 * `prefix` (lowPriorityPrefix) when given.
 */
export function pgDumpRunner(binDir: string, prefix: string[] = []): DumpRunner {
  return (databaseUrl, signal) => {
    const password = new URL(databaseUrl).password;
    const { command, args } = pgDumpCommandLine(binDir, prefix);
    return streamFromProcess(command, args, {
      environment: pgConnectionEnvironment(databaseUrl),
      signal,
      secrets: password ? [decodeURIComponent(password), password] : [],
    });
  };
}

/**
 * A dump process's standard output as a stream that ends only once the process has exited with
 * 0, so a dump cut short is never taken for a whole one. A process that cannot start fails it
 * with `pg_dump_missing`, one that exits otherwise with `dump_failed` and the end of its error
 * output, `secrets` blanked out. The signal stops the process; so does giving up on the stream.
 */
export function streamFromProcess(
  command: string,
  args: string[],
  options: { environment: NodeJS.ProcessEnv; signal: AbortSignal; secrets: string[] },
): Readable {
  const output = new PassThrough();
  // Hidden and attached: `detached` would give it a console window of its own on Windows.
  const child = spawn(command, args, {
    env: options.environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    signal: options.signal,
  });
  let errorOutput = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text: string) => {
    errorOutput = (errorOutput + text).slice(-STDERR_KEPT_CHARACTERS);
  });
  child.stdout.pipe(output, { end: false });

  let failure: Error | null = null;
  child.on('error', (error: NodeJS.ErrnoException) => {
    if (error.name === 'AbortError') failure = error;
    else if (error.code === 'ENOENT')
      failure = new BackupError('pg_dump_missing', `${command} is not installed`);
    else failure ??= new BackupError('dump_failed', 'pg_dump failed', { cause: error });
    // A process that never started has no 'close' to wait for.
    if (child.pid === undefined) output.destroy(failure);
  });
  child.once('close', (code) => {
    if (failure) output.destroy(failure);
    else if (code === 0) output.end();
    else output.destroy(dumpFailure(code, errorOutput, options.secrets));
  });
  output.once('close', () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  return output;
}

function dumpFailure(code: number | null, errorOutput: string, secrets: string[]): BackupError {
  let detail = errorOutput;
  for (const secret of secrets.filter(Boolean)) detail = detail.split(secret).join('***');
  detail = detail.replace(/\s+/g, ' ').trim().slice(-MESSAGE_DETAIL_CHARACTERS);
  const exit = code === null ? 'was stopped' : `exited with code ${code}`;
  return new BackupError('dump_failed', detail ? `pg_dump ${exit}: ${detail}` : `pg_dump ${exit}`);
}
