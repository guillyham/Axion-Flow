// Regression: on 2026-11-28 two sessions ran the db tests at the same moment on Windows, and three
// `mysqld --initialize-insecure` processes sat for over 35 minutes at under 2 s of CPU, their logs
// stopped right after "InnoDB initialization has ended". Vitest waited forever with no error.
// The initialise now has a time limit, kills the hung mysqld, retries once with a fresh folder and
// then fails naming the log. A fake mysqld (a small Node script) plays the hang; no real server.
import { existsSync, readFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initializeDataDir } from './mysql-initialize.js';
import { useTempDir } from './temp-dirs-vitest.js';

// Collects the exit handlers the code registers, so a test can play "the process is exiting".
const exitHandlers = vi.hoisted(() => new Set<() => void>());
vi.mock('signal-exit', () => ({
  onExit: (handler: () => void) => {
    exitHandlers.add(handler);
    return () => exitHandlers.delete(handler);
  },
}));

type Behaviour = 'hang' | 'succeed' | 'slow-succeed';

// Each run of the fake appends one JSON line to attempts.log; the plan says what run N does.
const FAKE_MYSQLD = `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [stateDir, ...args] = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const attemptsFile = join(stateDir, 'attempts.log');
let earlier = '';
try { earlier = readFileSync(attemptsFile, 'utf8'); } catch {}
const attempt = earlier.split('\\n').filter(Boolean).length;
const plan = JSON.parse(readFileSync(join(stateDir, 'plan.json'), 'utf8'));
const behaviour = plan[Math.min(attempt, plan.length - 1)];
const start = Date.now();
appendFileSync(attemptsFile, JSON.stringify({ pid: process.pid, args, behaviour, start }) + '\\n');
const dataDir = option('datadir');
mkdirSync(dataDir);
writeFileSync(join(dataDir, 'ibdata1'), '');
appendFileSync(option('log-error'), 'InnoDB initialization has ended.\\n');
const succeed = () => {
  writeFileSync(join(dataDir, 'mysql.ibd'), '');
  appendFileSync(join(stateDir, 'spans.log'), JSON.stringify({ start, end: Date.now() }) + '\\n');
  process.exit(0);
};
if (behaviour === 'hang') setInterval(() => {}, 1_000);
else if (behaviour === 'slow-succeed') setTimeout(succeed, 400);
else succeed();
`;

type Attempt = { pid: number; args: string[]; behaviour: Behaviour };

// Before the afterEach below, so it runs after it: the fake mysqlds are killed first.
const state = useTempDir('fake-mysqld');
let stateDir: string;
let fakeScript: string;

/** A pid no process has: the highest Windows and Linux pids are far below this. */
const GONE_PID = 2_000_000_000;

const warnings = () => vi.mocked(console.warn).mock.calls.map((call) => String(call[0]));

beforeEach(async () => {
  exitHandlers.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stateDir = state.path;
  fakeScript = join(stateDir, 'fake-mysqld.mjs');
  await writeFile(fakeScript, FAKE_MYSQLD);
});

afterEach(async () => {
  vi.mocked(console.warn).mockRestore();
  for (const attempt of attempts()) killQuietly(attempt.pid);
});

async function planRuns(...behaviours: Behaviour[]): Promise<void> {
  await writeFile(join(stateDir, 'plan.json'), JSON.stringify(behaviours));
}

function attempts(): Attempt[] {
  const file = join(stateDir, 'attempts.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Attempt);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM';
  }
}

function killQuietly(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

function options(name: string, timeoutMs: number) {
  return {
    binary: process.execPath,
    binaryArgs: [fakeScript, stateDir],
    dataDir: join(stateDir, name, 'data'),
    logFile: join(stateDir, name, 'mysql-initialize.log'),
    lockFile: join(stateDir, 'initialize.lock'),
    keptLogDir: stateDir,
    timeoutMs,
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((done) => setTimeout(done, 25));
  }
}

test('a hung initialise is killed after the time limit and retried once with a fresh folder', async () => {
  await planRuns('hang', 'succeed');
  // The retry must finish inside the limit, and starting even the fake mysqld (a node process)
  // took over 1 s on a busy Windows machine (main red, 2026-11-29); the hang is killed either way.
  const opts = options('server', 10_000);

  await initializeDataDir(opts);

  const [hung, retry] = attempts();
  expect(attempts()).toHaveLength(2);
  expect(hung!.behaviour).toBe('hang');
  expect(isRunning(hung!.pid)).toBe(false);
  expect(retry!.args).toContain(`--datadir=${opts.dataDir}`);
  // Only the retry's files: the hung attempt's folder was deleted before it.
  expect((await readdir(opts.dataDir)).sort()).toEqual(['ibdata1', 'mysql.ibd']);
});

test('when the retry hangs too, it fails with an error naming the log, and leaves no mysqld or folder', async () => {
  await planRuns('hang', 'hang');
  const opts = options('server', 1_000);

  const failure = await initializeDataDir(opts).then(
    () => undefined,
    (error: Error) => error,
  );

  expect(failure?.message).toMatch(/did not finish in 1 s, twice/);
  const logPath = /log: (.+)$/m.exec(failure!.message)?.[1];
  expect(logPath).toBeDefined();
  expect(readFileSync(logPath!, 'utf8')).toContain('InnoDB initialization has ended');
  expect(failure!.message).toContain('InnoDB initialization has ended');
  expect(logPath!.startsWith(stateDir)).toBe(true);
  expect(warnings()).toEqual([
    expect.stringMatching(/did not finish in 1 s; killed it, trying once more/),
  ]);
  expect(attempts()).toHaveLength(2);
  for (const attempt of attempts()) expect(isRunning(attempt.pid)).toBe(false);
  expect(existsSync(opts.dataDir)).toBe(false);
});

test('an initialise still running when the process exits is killed', async () => {
  await planRuns('hang');
  const running = initializeDataDir(options('server', 60_000)).catch((error: Error) => error);
  await waitFor(() => attempts().length === 1);
  const [hung] = attempts();

  for (const handler of [...exitHandlers]) handler();

  await waitFor(() => !isRunning(hung!.pid));
  killQuietly(hung!.pid);
  await running;
});

test('a successful initialise removes the logs kept by failed runs whose process is gone', async () => {
  await planRuns('succeed');
  const ofGoneRun = join(stateDir, `rr-mysql-initialize-failed-${GONE_PID}-1.log`);
  const ofLiveRun = join(stateDir, `rr-mysql-initialize-failed-${process.pid}-1.log`);
  await writeFile(ofGoneRun, 'a failed run');
  await writeFile(ofLiveRun, 'a run that is still reporting its failure');

  await initializeDataDir(options('server', 30_000));

  expect(existsSync(ofGoneRun)).toBe(false);
  expect(existsSync(ofLiveRun)).toBe(true);
});

test('a failed initialise keeps its own log, and the earlier ones', async () => {
  await planRuns('hang', 'hang');
  const ofGoneRun = join(stateDir, `rr-mysql-initialize-failed-${GONE_PID}-1.log`);
  await writeFile(ofGoneRun, 'a failed run');

  await expect(initializeDataDir(options('server', 1_000))).rejects.toThrow(/Full log/);

  const kept = (await readdir(stateDir)).filter((name) =>
    name.startsWith('rr-mysql-initialize-failed-'),
  );
  expect(kept).toHaveLength(2);
  expect(existsSync(ofGoneRun)).toBe(true);
});

test('initialises on one machine take turns', async () => {
  await planRuns('slow-succeed');

  await Promise.all([
    initializeDataDir(options('first', 30_000)),
    initializeDataDir(options('second', 30_000)),
  ]);

  const spans = readFileSync(join(stateDir, 'spans.log'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { start: number; end: number })
    .sort((a, b) => a.start - b.start);
  expect(spans).toHaveLength(2);
  expect(spans[1]!.start).toBeGreaterThanOrEqual(spans[0]!.end);
});

test('a turn left behind by a process that is gone does not block the next initialise', async () => {
  await planRuns('succeed');
  const opts = options('server', 30_000);
  await writeFile(opts.lockFile, JSON.stringify({ pid: GONE_PID, takenAt: Date.now() }));

  await initializeDataDir(opts);

  expect(attempts()).toHaveLength(1);
  expect(existsSync(opts.lockFile)).toBe(false);
});
