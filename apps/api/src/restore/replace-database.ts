// The database replaced by a backup's, whole or not at all. One `psql` session gets: BEGIN, the
// drop of everything of ours (drop-everything.ts), the SQL `pg_restore` writes for the dump, the
// grants (database-grants.ts) and COMMIT. COMMIT is sent only once `pg_restore` has ended well,
// which it cannot do before the part was decrypted to its end; until then whatever breaks ends the
// session, and PostgreSQL undoes all of it.
//
// `pg_restore --single-transaction` would not do: it knows nothing of the drop. Nor would
// `psql --single-transaction`: it commits when its input ends, even cut short.
import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pgConnectionEnvironment, pgToolPath } from '../backups/dump.js';
import { dropEverythingSql } from './drop-everything.js';

/** Someone's long query may still hold a table when the app closes; past this, the restore fails. */
const LOCK_TIMEOUT = '120s';
const ERROR_KEPT_CHARACTERS = 2000;

/**
 * The SQL of a dump, as `pg_restore` writes it. `ended` fails when the dump is not whole; read the
 * SQL to its end before awaiting it.
 */
export function startDumpToSql(
  binDir: string,
  dump: Readable,
  signal: AbortSignal,
): { sql: Readable; ended: Promise<void> } {
  const child = spawn(
    pgToolPath(binDir, 'pg_restore'),
    // `public` itself is here already; owners and grants are this server's own.
    ['--file=-', '--schema=public', '--no-owner', '--no-privileges'],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal },
  );
  const exited = endOf(child, 'pg_restore');
  const feeding = pipeline(dump, child.stdin);
  // A part that does not decrypt says more than the `pg_restore` it left without its input.
  const ended = feeding.then(
    () => exited,
    async (error: unknown) => {
      child.kill();
      const complaint = await exited.then(
        () => null,
        (failure: unknown) => failure,
      );
      throw isBrokenPipe(error) && complaint ? complaint : error;
    },
  );
  ended.catch(() => undefined);
  return { sql: child.stdout, ended };
}

/** The process went away first: its own error says why. */
function isBrokenPipe(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code ?? '';
  return ['EPIPE', 'EOF', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'].includes(code);
}

/** Resolves when the process exits with 0; else fails with the end of what it complained of. */
function endOf(child: ChildProcess, name: string): Promise<void> {
  let complaint = '';
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (text: string) => {
    complaint = (complaint + text).slice(-ERROR_KEPT_CHARACTERS);
  });
  const ended = new Promise<void>((done, fail) => {
    child.once('error', fail);
    child.once('close', (code) => {
      if (code === 0) done();
      else fail(new Error(`${name} ended with ${code ?? 'a signal'}: ${withoutData(complaint)}`));
    });
  });
  ended.catch(() => undefined);
  return ended;
}

/** The complaint without the lines that quote rows: this goes to the server's log. */
function withoutData(complaint: string): string {
  return complaint
    .split(/\r?\n/)
    .filter((line) => !/\b(CONTEXT|DETAIL|LINE \d+|STATEMENT):/.test(line))
    .map((line) => line.replace(/\b(invalid [^:]*:) .*/, '$1 …'))
    .join(' ')
    .trim();
}

/** Writes and waits for room, so a database of gigabytes never piles up in memory. */
async function send(input: Writable, text: string): Promise<void> {
  if (input.destroyed || input.write(text)) return;
  await new Promise<void>((done) => {
    input.once('drain', done);
    input.once('close', done);
  });
}

/** Resolves with the number `psql` prints for this transaction; never when it prints none. */
function transactionIdFrom(output: Readable): Promise<string> {
  output.setEncoding('utf8');
  return new Promise((done) => {
    let tail = '';
    output.on('data', (text: string) => {
      tail = (tail + text).slice(-200);
      const id = /transaction (\d+)\s/.exec(tail)?.[1];
      if (id !== undefined) done(id);
    });
  });
}

export async function replaceDatabase(options: {
  dump: Readable;
  databaseUrl: string;
  binDir: string;
  /** Runs on the restored tables, before anyone can see them. */
  grantsSql: string;
  /**
   * Called once everything is in place, with the transaction's id, before it is committed. After a
   * crash the id tells whether it was (`wasCommitted`).
   */
  beforeCommit: (transactionId: string) => Promise<void>;
  signal: AbortSignal;
}): Promise<void> {
  const stop = new AbortController();
  const signal = AbortSignal.any([options.signal, stop.signal]);
  const psql = spawn(
    pgToolPath(options.binDir, 'psql'),
    [
      '--no-psqlrc',
      '--quiet',
      '--tuples-only',
      '--no-align',
      '--no-password',
      '--set=ON_ERROR_STOP=1',
      '--file=-',
    ],
    {
      env: { ...pgConnectionEnvironment(options.databaseUrl), PGCLIENTENCODING: 'UTF8' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      signal,
    },
  );
  const psqlEnded = endOf(psql, 'psql');
  const transactionId = transactionIdFrom(psql.stdout);
  // A `psql` that stops early closes its input: its own error says why, not the broken pipe.
  psql.stdin.on('error', () => undefined);

  const restore = async () => {
    await send(psql.stdin, `BEGIN;\nSET LOCAL lock_timeout = '${LOCK_TIMEOUT}';\n`);
    await send(psql.stdin, dropEverythingSql());
    const { sql, ended } = startDumpToSql(options.binDir, options.dump, signal);
    sql.pipe(psql.stdin, { end: false });
    await ended;
    await send(psql.stdin, `\n${options.grantsSql}\n`);
    await send(psql.stdin, `SELECT 'transaction ' || pg_current_xact_id();\n`);
    await options.beforeCommit(await transactionId);
    psql.stdin.end('COMMIT;\n');
  };
  const restoring = restore();
  restoring.catch(() => undefined);
  try {
    // Whichever breaks first ends the other: `psql` alive without its input would wait for ever.
    // `psql` ending by itself is the end: after COMMIT, or with its own error.
    await Promise.race([psqlEnded, restoring.then(() => psqlEnded)]);
    await restoring;
  } catch (error) {
    stop.abort();
    options.dump.destroy();
    await psqlEnded.catch(() => undefined);
    throw error;
  }
}
