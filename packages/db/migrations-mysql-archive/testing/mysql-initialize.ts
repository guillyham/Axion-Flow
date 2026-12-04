// Runs `mysqld --initialize-insecure` for local-server.ts (dev and tests only), with a time limit
// and one retry.
//
// On 2026-11-28 two sessions ran the db tests at the same moment on Windows, and three initialises
// hung for over 35 minutes at under 2 s of CPU, their logs stopped right after "InnoDB
// initialization has ended". Nothing timed out, so vitest waited forever with no error. After
// `timeoutMs` the mysqld is killed, its half-made folder deleted, and the initialise tried once
// more in a fresh folder. If that one fails too, the error
// names a copy of the log kept in the temporary folder. That copy stays only while it explains a
// failure: the next successful initialise removes the copies whose process is gone.
//
// Initialises on one machine also take turns (machine-lock.ts): the hangs came with several
// running at once, and one at a time costs little, since each takes seconds and runs once per
// test run.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onExit } from 'signal-exit';
import { isProcessRunning, withMachineLock } from './machine-lock.js';

// A healthy initialise took 87 s on a Windows machine busy with other test servers, with 44 s
// between two log lines, so the limit is about twice that. The hangs it catches lasted 35 minutes.
export const INITIALIZE_TIMEOUT_MS = 180_000;
const ATTEMPTS = 2;
const DEFAULT_LOCK_FILE = join(tmpdir(), 'rr-mysql-initialize.lock');
// A killed process can take a moment to let go of its files on Windows.
const KILL_WAIT_MS = 10_000;
const REMOVAL = { recursive: true, force: true, maxRetries: 50, retryDelay: 100 } as const;

export type InitializeOptions = {
  binary: string;
  /** Put before mysqld's own arguments. Tests run a fake mysqld as `node fake-mysqld.mjs`. */
  binaryArgs?: string[];
  /** Must not exist yet: mysqld creates it and refuses a folder that is not empty. */
  dataDir: string;
  logFile: string;
  timeoutMs?: number;
  lockFile?: string;
  /** Where a failed run keeps a copy of its log: the system temporary folder by default. */
  keptLogDir?: string;
};

type Outcome = { result: 'done' } | { result: 'failed'; why: string } | { result: 'timed out' };

// On Windows mysqld is by default a monitor that starts the real server as its child; killing the
// monitor would leave that child running.
const NO_MONITOR = process.platform === 'win32' ? ['--no-monitor'] : [];

function waitForClose(child: ChildProcess, limitMs: number): Promise<void> {
  return new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) return done();
    const timer = setTimeout(done, limitMs);
    child.once('close', () => {
      clearTimeout(timer);
      done();
    });
  });
}

/** One run of mysqld --initialize-insecure, killed when it outlives `timeoutMs` or this process. */
async function runOnce(opts: InitializeOptions, timeoutMs: number): Promise<Outcome> {
  const args = [
    ...(opts.binaryArgs ?? []),
    '--no-defaults',
    ...NO_MONITOR,
    `--datadir=${opts.dataDir}`,
    '--initialize-insecure',
    `--log-error=${opts.logFile}`,
  ];
  const child = spawn(opts.binary, args, { windowsHide: true });
  const removeExitHandler = onExit(() => {
    child.kill('SIGKILL');
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += String(chunk)));
  child.stderr.on('data', (chunk) => (output += String(chunk)));

  try {
    return await new Promise<Outcome>((done) => {
      const timer = setTimeout(() => done({ result: 'timed out' }), timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        done({ result: 'failed', why: error.message });
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) done({ result: 'done' });
        else done({ result: 'failed', why: `exit code ${code}: ${output.trim()}` });
      });
    });
  } finally {
    removeExitHandler();
    child.kill('SIGKILL');
    await waitForClose(child, KILL_WAIT_MS);
  }
}

async function logTail(logFile: string): Promise<string> {
  try {
    return (await readFile(logFile, 'utf8')).trimEnd().split('\n').slice(-15).join('\n');
  } catch {
    return '(the log is empty)';
  }
}

// `rr-mysql-initialize-failed-<pid>-<time>.log`: the pid tells whether its run is still going.
const KEPT_LOG = /^rr-mysql-initialize-failed-(\d+)-\d+\.log$/;

/** The caller may delete the log's folder when this fails, so the error points at a copy. */
async function keepLog(logFile: string, keptLogDir: string): Promise<string> {
  if (!existsSync(logFile)) return `${logFile} (never written)`;
  const kept = join(keptLogDir, `rr-mysql-initialize-failed-${process.pid}-${Date.now()}.log`);
  await copyFile(logFile, kept);
  return kept;
}

/**
 * After a success, the logs kept by failed runs have done their job. Those of a process that is
 * still running stay: it may be reporting its failure right now.
 */
async function removeKeptLogs(keptLogDir: string): Promise<void> {
  for (const name of await readdir(keptLogDir)) {
    const pid = KEPT_LOG.exec(name)?.[1];
    if (pid === undefined || isProcessRunning(Number(pid))) continue;
    await rm(join(keptLogDir, name), { force: true });
  }
}

async function failure(opts: InitializeOptions, summary: string): Promise<Error> {
  const tail = await logTail(opts.logFile);
  const kept = await keepLog(opts.logFile, opts.keptLogDir ?? tmpdir());
  return new Error(`${summary}\nThe end of its log:\n${tail}\nFull log: ${kept}`);
}

/**
 * Creates a new MySQL data folder with root@localhost and no password, retrying once after a
 * hang. Rejects with an error that ends in the line `Full log: <path>`; on rejection the data
 * folder does not exist.
 */
export async function initializeDataDir(opts: InitializeOptions): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? INITIALIZE_TIMEOUT_MS;
  // Every attempt of the holder plus the kills: past that, the holder is stuck too.
  const staleAfterMs = ATTEMPTS * (timeoutMs + KILL_WAIT_MS) + 60_000;
  const lockFile = opts.lockFile ?? DEFAULT_LOCK_FILE;

  await mkdir(dirname(opts.dataDir), { recursive: true });
  await mkdir(dirname(opts.logFile), { recursive: true });
  await withMachineLock(lockFile, staleAfterMs, async () => {
    let lastOutcome: Outcome = { result: 'timed out' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      lastOutcome = await runOnce(opts, timeoutMs);
      if (lastOutcome.result === 'done') {
        await removeKeptLogs(opts.keptLogDir ?? tmpdir());
        return;
      }
      await rm(opts.dataDir, REMOVAL);
      // A clean failure (bad option, disk full) would only fail the same way again.
      if (lastOutcome.result === 'failed') break;
      if (attempt < ATTEMPTS) {
        // Said on stderr so a slow test start explains itself.
        console.warn(
          `mysqld --initialize-insecure did not finish in ${timeoutMs / 1000} s; killed it, ` +
            `trying once more. Its log: ${opts.logFile}`,
        );
      }
    }
    const summary =
      lastOutcome.result === 'failed'
        ? `mysqld --initialize-insecure failed (${lastOutcome.why}).`
        : `mysqld --initialize-insecure did not finish in ${timeoutMs / 1000} s, twice; ` +
          'both runs were killed.';
    throw await failure(opts, summary);
  });
}
