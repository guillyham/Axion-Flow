// The worker's backup loop (backups design, "Running it (worker)" and "Alerts"): it makes the
// scheduled and asked-for backups one at a time, copies each to its destinations with retries,
// keeps only the newest ones and removes deleted files. Here pg_dump is a fake runner, the
// destinations are fake clients, the clock is the test's and the free space is told; the real
// pg_dump is apps/api/src/backups/round-trip.test.ts.
import { existsSync, readFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import {
  backupCopies,
  backupRuns,
  companies,
  companyBackupSettings,
  lastAppliedMigration,
} from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { newId } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '@rr/db';
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { BackupError } from '@rr/api/src/backups/backup-error.js';
import {
  ensureInstallationId,
  INSTALLATION_ID_FILE,
  readInstallationId,
} from '@rr/api/src/backups/installation-id.js';
import type { DumpRunner } from '@rr/api/src/backups/dump.js';
import type { BackupDestinationClient } from '@rr/api/src/backups/destinations.js';
import { claimBackupRun } from '@rr/api/src/commands/backup-runs.js';
import {
  adoptBackupInstallation,
  backupProblemOf,
  deleteBackup,
  requestBackupRun,
  saveBackupDestination,
  saveBackupSettings,
} from '@rr/api/src/commands/backups.js';
import {
  dailySchedule,
  newBackupCompany,
  OTHER_SERVER_ID,
  runAs,
  s3Settings,
  type BackupCompany,
} from '@rr/api/src/test/backup-fixtures.js';
import { decryptPart, tarEntriesOfFile, testBackupKey } from '@rr/api/src/test/backup-files.js';
import { buildTestApp, type TestApp } from '@rr/api/src/test/helpers.js';
import type { BackupAlert } from './backup-alert.js';
import { BACKUP_LEASE_MS } from './backup-run.js';
import { runBackupPass, runBackups, type BackupLoopOptions } from './backups.js';

const MINUTE = 60_000;
const GIB = 1024 ** 3;
/** Sunday 2026-12-13, 02:30 in São Paulo (UTC−3): the default schedule's time. */
const TODAYS_SLOT = new Date('2026-12-13T05:30:00.000Z');
const TODAYS_FILE = 'axion-flow-backup-2026-12-13-0230.tar';
const DUMP_BYTES = Buffer.from('PGDMP: the fake dump of the database');
const rootPackageVersion = (
  JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

const backups = useTempDir('backups-loop');
let identity: string;
let publicKey: string;
let t: TestApp;
let company: BackupCompany;
let clock: Date;
let dumpCalls: number;
let alerts: { companyId: string; alert: BackupAlert }[];
let uploads: { fileName: string; destinationId: string }[];

beforeAll(async () => {
  ({ identity, publicKey } = await testBackupKey());
});

beforeEach(async () => {
  t = await buildTestApp();
  company = await newBackupCompany(t.db);
  await t.db
    .update(companies)
    .set({ timezone: 'America/Sao_Paulo' })
    .where(eq(companies.id, company.companyId));
  clock = TODAYS_SLOT;
  dumpCalls = 0;
  alerts = [];
  uploads = [];
});

afterEach(async () => {
  await t.close();
});

const quietLogger = { info() {}, warn() {}, error() {} };

/** A pg_dump that writes a few known bytes. */
const fakeDump: DumpRunner = () => {
  dumpCalls += 1;
  return Readable.from([DUMP_BYTES]);
};

/** A pg_dump that sends `chunks` chunks of 64 KiB, `pauseMs` apart: a big database. */
function slowDump(chunks: number, pauseMs: number): DumpRunner {
  return (_url, signal) => {
    dumpCalls += 1;
    return Readable.from(
      (async function* () {
        for (let chunk = 0; chunk < chunks; chunk++) {
          await delay(pauseMs, undefined, { signal });
          yield Buffer.alloc(64 * 1024, chunk % 256);
        }
      })(),
    );
  };
}

/** Destination clients whose uploads go through `upload` (default: every one succeeds). */
function fakeClients(
  upload: (
    fileName: string,
    destinationId: string,
    signal: AbortSignal,
  ) => Promise<void> = async () => {},
): BackupLoopOptions['clientFor'] {
  return (row) =>
    ({
      async upload(_filePath, fileName, signal) {
        uploads.push({ fileName, destinationId: row.id });
        await upload(fileName, row.id, signal);
      },
      async test() {
        return {};
      },
    }) satisfies BackupDestinationClient;
}

function loopOptions(overrides: Partial<BackupLoopOptions> = {}): BackupLoopOptions {
  return {
    db: t.db,
    config: { ...t.config, backupsDir: backups.path },
    signal: new AbortController().signal,
    logger: quietLogger,
    now: () => clock,
    dump: fakeDump,
    clientFor: fakeClients(),
    freeBytes: async () => 100 * GIB,
    sendAlert: async (_deps, companyId, alert) => {
      alerts.push({ companyId, alert });
    },
    pollMs: 5,
    ...overrides,
  };
}

/** One pass of the loop, as the worker makes every few seconds. */
async function pass(overrides: Partial<BackupLoopOptions> = {}, isFirstPass = false) {
  await runBackupPass(loopOptions(overrides), { isFirstPass });
}

/** Runs the loop until `isDone`, then stops it. */
async function runUntil(
  isDone: () => Promise<boolean>,
  overrides: Partial<BackupLoopOptions> = {},
) {
  const stop = new AbortController();
  const loop = runBackups(loopOptions({ ...overrides, signal: stop.signal }));
  try {
    await expect.poll(isDone, { timeout: 15_000 }).toBe(true);
  } finally {
    stop.abort();
    await loop;
  }
}

async function saveSettings(changes: Partial<typeof dailySchedule> = {}) {
  await runAs(
    t.db,
    company.admin,
    saveBackupSettings,
    { ...dailySchedule, publicKey, ...changes },
    clock,
  );
}

async function switchOff(destinationId: string) {
  await runAs(
    t.db,
    company.admin,
    saveBackupDestination,
    {
      mode: 'update',
      id: destinationId,
      settings: { ...s3Settings, isEnabled: false },
      secret: { kind: 'keep' },
    },
    clock,
  );
}

/**
 * The database, except that once today's backup file is in the folder its next `failures`
 * transactions fail, as when the database goes away just as the backup is to be recorded.
 */
function databaseGoneOnceTheFileIsWritten(failures: number): Db {
  let left = failures;
  return new Proxy(t.db, {
    get(target, key, receiver) {
      if (key === 'transaction' && left > 0 && existsSync(join(backups.path, TODAYS_FILE))) {
        left -= 1;
        return () => Promise.reject(new Error('database gone'));
      }
      return Reflect.get(target, key, receiver);
    },
  });
}

/**
 * The database as the worker sees it when the answer to its first commit after the backup file
 * is written is lost: the commit holds, but the worker is told it failed.
 */
function databaseLosingOneAnswerOnceTheFileIsWritten(): Db {
  let isAnswerLost = false;
  return new Proxy(t.db, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (key !== 'transaction' || isAnswerLost) return value;
      if (!existsSync(join(backups.path, TODAYS_FILE))) return value;
      isAnswerLost = true;
      const transaction = value as Db['transaction'];
      return async (...args: Parameters<Db['transaction']>) => {
        await transaction.apply(target, args);
        throw new Error('answer lost');
      };
    },
  });
}

async function addS3Destination(): Promise<string> {
  const destination = await runAs(
    t.db,
    company.admin,
    saveBackupDestination,
    { mode: 'create', id: newId(), settings: s3Settings, secret: { kind: 'keep' } },
    clock,
  );
  return destination.id;
}

async function runs() {
  return t.db.select().from(backupRuns).orderBy(asc(backupRuns.createdAt), asc(backupRuns.id));
}

async function copies() {
  return t.db.select().from(backupCopies);
}

/** The backup files and partials in the folder; its id (`.installation-id`) is no backup. */
async function filesInBackupsFolder(): Promise<string[]> {
  try {
    return (await readdir(backups.path)).filter((name) => name !== INSTALLATION_ID_FILE).sort();
  } catch {
    return [];
  }
}

async function hasSucceededRun(): Promise<boolean> {
  return (await runs()).some((run) => run.status === 'succeeded');
}

/** A good backup made earlier, written straight into the table, with its file in the folder. */
const EARLIER_BACKUP = 'an earlier backup';

/** A backup made before, its file in the folder; the size recorded is the file's unless given. */
async function earlierBackup(
  fileName: string,
  createdAt: Date,
  sizeBytes = Buffer.byteLength(EARLIER_BACKUP),
) {
  await writeFile(join(backups.path, fileName), EARLIER_BACKUP);
  const [run] = await t.db
    .insert(backupRuns)
    .values({
      companyId: company.companyId,
      trigger: 'schedule',
      status: 'succeeded',
      startedAt: createdAt,
      finishedAt: createdAt,
      includesDatabase: true,
      includesFiles: true,
      publicKey,
      fileName,
      sizeBytes,
      sha256: 'ab'.repeat(32),
      createdAt,
      updatedAt: createdAt,
    })
    .returning();
  return run!;
}

describe('the schedule', () => {
  test('a due slot makes one backup and one file, named in the company’s time zone', async () => {
    await saveSettings();

    await pass();

    const [run] = await runs();
    expect(run).toMatchObject({ status: 'succeeded', trigger: 'schedule', fileName: TODAYS_FILE });
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
    const entries = await tarEntriesOfFile(join(backups.path, TODAYS_FILE));
    expect([...entries.keys()]).toEqual(['manifest.json', 'database.dump.age', 'files.tar.gz.age']);
    expect(await decryptPart(entries.get('database.dump.age')!, identity)).toEqual(DUMP_BYTES);
    expect(dumpCalls).toBe(1);
    expect(alerts).toEqual([]);
  });

  test('the manifest names the app version the image was built from and the last migration', async () => {
    // Regression (Task 11, B4): appVersion was always the root package.json's "0.0.0".
    await saveSettings();

    await pass({ config: { ...t.config, backupsDir: backups.path, appVersion: 'e126227' } });

    const entries = await tarEntriesOfFile(join(backups.path, TODAYS_FILE));
    const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
    expect(manifest).toMatchObject({
      appVersion: 'e126227',
      lastMigration: await lastAppliedMigration(t.db),
    });
    expect(manifest.lastMigration).toMatch(/^\d{4}_/);
  });

  test('without a version from the image build, the manifest has the root package.json’s', async () => {
    await saveSettings();

    await pass();

    const entries = await tarEntriesOfFile(join(backups.path, TODAYS_FILE));
    const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
    expect(manifest.appVersion).toBe(rootPackageVersion);
  });

  test('the same slot never runs twice', async () => {
    await saveSettings();
    await pass();

    clock = new Date(TODAYS_SLOT.getTime() + 30 * MINUTE);
    await pass();
    await pass();

    expect(await runs()).toHaveLength(1);
    expect(dumpCalls).toBe(1);
  });

  test('slots missed while the worker was down run once, not once each', async () => {
    await saveSettings();
    await t.db
      .update(companyBackupSettings)
      .set({ lastScheduledSlotAt: new Date('2026-12-10T05:30:00.000Z') })
      .where(eq(companyBackupSettings.companyId, company.companyId));
    clock = new Date('2026-12-13T13:00:00.000Z');

    await pass();
    await pass();

    expect(await runs()).toEqual([expect.objectContaining({ status: 'succeeded' })]);
    const [settings] = await t.db.select().from(companyBackupSettings);
    expect(settings!.lastScheduledSlotAt).toEqual(TODAYS_SLOT);
  });

  test('two loops at once make one backup', async () => {
    await saveSettings();
    const options = { dump: slowDump(10, 10) };
    const stop = new AbortController();
    const first = runBackups(loopOptions({ ...options, signal: stop.signal }));
    const second = runBackups(loopOptions({ ...options, signal: stop.signal }));
    try {
      await expect.poll(hasSucceededRun, { timeout: 15_000 }).toBe(true);
      // Both keep looking for work a while longer.
      await delay(100);
    } finally {
      stop.abort();
      await Promise.all([first, second]);
    }

    expect(await runs()).toHaveLength(1);
    expect(dumpCalls).toBe(1);
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
  });

  test('a backup asked for by hand runs at once, even with the schedule off', async () => {
    await saveSettings({ isEnabled: false });
    await runAs(t.db, company.admin, requestBackupRun, {}, clock);

    await runUntil(hasSucceededRun);

    expect(await runs()).toEqual([
      expect.objectContaining({ trigger: 'manual', status: 'succeeded', fileName: TODAYS_FILE }),
    ]);
  });

  test('a second backup in the same minute gets its own name: none is replaced', async () => {
    await saveSettings({ isEnabled: false });
    await writeFile(join(backups.path, TODAYS_FILE), 'made by hand earlier');
    await runAs(t.db, company.admin, requestBackupRun, {}, clock);

    await pass();

    const [run] = await runs();
    expect(run).toMatchObject({
      status: 'succeeded',
      fileName: 'axion-flow-backup-2026-12-13-0230-2.tar',
    });
  });
});

describe('a failing backup', () => {
  const failingDump: DumpRunner = () => {
    dumpCalls += 1;
    return new Readable({
      read() {
        this.destroy(new BackupError('dump_failed', 'pg_dump exited with code 1'));
      },
    });
  };

  test('is tried once: no new dump until the next slot', async () => {
    await saveSettings();

    await pass({ dump: failingDump });
    clock = new Date(TODAYS_SLOT.getTime() + 60 * MINUTE);
    await pass({ dump: failingDump });
    await pass({ dump: failingDump });
    const beforeNextSlot = dumpCalls;
    clock = new Date(TODAYS_SLOT.getTime() + 24 * 60 * MINUTE);
    await pass({ dump: failingDump });

    expect(beforeNextSlot).toBe(1);
    expect(dumpCalls).toBe(2);
    expect((await runs()).map((run) => run.errorCode)).toEqual(['dump_failed', 'dump_failed']);
    expect(await filesInBackupsFolder()).toEqual([]);
  });

  test('records its code and sends one alert', async () => {
    await saveSettings();

    await pass({ dump: failingDump });

    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'dump_failed' });
    expect(alerts).toEqual([
      {
        companyId: company.companyId,
        alert: { kind: 'run_failed', run: expect.objectContaining({ id: run!.id }) },
      },
    ]);
  });

  test('with a second company in the database it refuses: multiple_companies, nothing written (Review Focus 1)', async () => {
    await saveSettings();
    await t.db.insert(companies).values({ id: newId(), name: 'Outra empresa', timezone: 'UTC' });

    await pass();

    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'multiple_companies' });
    expect(dumpCalls).toBe(0);
    expect(await filesInBackupsFolder()).toEqual([]);
    expect(alerts).toHaveLength(1);
  });

  test('with less free space than twice the last backup it refuses: not_enough_space (Review Focus 3)', async () => {
    await saveSettings();
    await earlierBackup(
      'axion-flow-backup-2026-12-12-0230.tar',
      new Date('2026-12-12T05:30Z'),
      GIB,
    );

    await pass({ freeBytes: async () => 1.5 * GIB });

    const [, run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'not_enough_space' });
    expect(run!.errorMessage).toMatch(/free/);
    expect(dumpCalls).toBe(0);
    expect(await filesInBackupsFolder()).toEqual(['axion-flow-backup-2026-12-12-0230.tar']);
  });

  test('with no backup yet it needs 1 GiB free', async () => {
    await saveSettings();

    await pass({ freeBytes: async () => GIB - 1 });

    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'not_enough_space' });
    expect(dumpCalls).toBe(0);
  });
});

describe('a worker that stops', () => {
  test('a backup whose lease ran out fails as interrupted, and its partial files go (Review Focus 2)', async () => {
    await saveSettings();
    const run = await runAs(
      t.db,
      company.system,
      claimBackupRun,
      {
        companyId: company.companyId,
        installationId: await ensureInstallationId(backups.path),
        scheduledSlotAt: TODAYS_SLOT,
        leaseUntil: new Date(TODAYS_SLOT.getTime() + 10 * MINUTE),
      },
      clock,
    );
    await writeFile(join(backups.path, `${TODAYS_FILE}.database.dump.age.partial`), 'half');
    await writeFile(join(backups.path, `${TODAYS_FILE}.partial`), 'half');
    clock = new Date(TODAYS_SLOT.getTime() + 11 * MINUTE);

    await pass({}, true);

    expect(await runs()).toEqual([
      expect.objectContaining({ id: run!.id, status: 'failed', errorCode: 'interrupted' }),
    ]);
    expect(await filesInBackupsFolder()).toEqual([]);
    expect(alerts.map((sent) => sent.alert.kind)).toEqual(['run_failed']);
  });

  test('partial files of a backup another worker is still making are left alone', async () => {
    await saveSettings();
    await runAs(
      t.db,
      company.system,
      claimBackupRun,
      {
        companyId: company.companyId,
        installationId: await ensureInstallationId(backups.path),
        scheduledSlotAt: TODAYS_SLOT,
        leaseUntil: new Date(TODAYS_SLOT.getTime() + 10 * MINUTE),
      },
      clock,
    );
    await writeFile(join(backups.path, `${TODAYS_FILE}.partial`), 'being written');
    clock = new Date(TODAYS_SLOT.getTime() + MINUTE);

    await pass({}, true);

    expect((await runs())[0]).toMatchObject({ status: 'running' });
    expect(await filesInBackupsFolder()).toEqual([`${TODAYS_FILE}.partial`]);
  });

  test('stopping the worker mid-backup marks it interrupted at once and leaves no file', async () => {
    await saveSettings();
    const stop = new AbortController();
    const loop = runBackups(loopOptions({ dump: slowDump(10_000, 5), signal: stop.signal }));
    await expect.poll(async () => (await runs())[0]?.status, { timeout: 15_000 }).toBe('running');
    await expect.poll(filesInBackupsFolder, { timeout: 15_000 }).not.toEqual([]);

    stop.abort();
    await loop;

    expect((await runs())[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(await filesInBackupsFolder()).toEqual([]);
  });

  test('a backup that cannot be recorded leaves no file behind, however good it was', async () => {
    await saveSettings();
    const gone = databaseGoneOnceTheFileIsWritten(Infinity);

    const attempt = pass({ db: gone, finishRetryWaitsMs: [1, 1] });

    await expect(attempt).rejects.toThrow('database gone');
    expect(await filesInBackupsFolder()).toEqual([]);
    // Still running: its lease runs out and the next pass marks it interrupted.
    expect((await runs())[0]).toMatchObject({ status: 'running' });
  });

  test('recording a backup is tried again when the database comes back at once', async () => {
    await saveSettings();
    const blip = databaseGoneOnceTheFileIsWritten(1);

    await pass({ db: blip, finishRetryWaitsMs: [1, 1] });

    expect((await runs())[0]).toMatchObject({ status: 'succeeded', fileName: TODAYS_FILE });
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
  });

  test('a backup recorded whose answer was lost keeps its file when recording is tried again', async () => {
    await saveSettings();
    const answerLost = databaseLosingOneAnswerOnceTheFileIsWritten();

    await pass({ db: answerLost, finishRetryWaitsMs: [1, 1] });

    expect((await runs())[0]).toMatchObject({ status: 'succeeded', fileName: TODAYS_FILE });
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
  });

  test('the lease is renewed while a long backup goes', async () => {
    await saveSettings();
    const stop = new AbortController();
    const loop = runBackups(
      loopOptions({ dump: slowDump(10_000, 5), signal: stop.signal, leaseRenewMs: 10 }),
    );
    try {
      await expect.poll(async () => (await runs())[0]?.status, { timeout: 15_000 }).toBe('running');
      clock = new Date(TODAYS_SLOT.getTime() + 5 * MINUTE);

      await expect
        .poll(async () => (await runs())[0]?.leaseUntil?.getTime(), { timeout: 15_000 })
        .toBe(clock.getTime() + BACKUP_LEASE_MS);
    } finally {
      stop.abort();
      await loop;
    }
  });

  test('other work keeps its turns while a big dump streams: nothing blocks the event loop', async () => {
    await saveSettings();
    let ticks = 0;
    let longestGapMs = 0;
    let lastTick = performance.now();
    const timer = setInterval(() => {
      const tick = performance.now();
      longestGapMs = Math.max(longestGapMs, tick - lastTick);
      lastTick = tick;
      ticks += 1;
    }, 5);
    try {
      // 40 chunks of 64 KiB, through age and SHA-256 like a real dump.
      await pass({ dump: slowDump(40, 5) });
    } finally {
      clearInterval(timer);
    }

    expect((await runs())[0]).toMatchObject({ status: 'succeeded' });
    expect(ticks).toBeGreaterThanOrEqual(20);
    expect(longestGapMs).toBeLessThan(1000);
  });
});

describe('copies to the destinations', () => {
  const unreachable = () => new BackupError('not_reachable', 'The destination did not answer');

  test('a copy failing twice and then going through ends succeeded after 3 attempts', async () => {
    await saveSettings();
    const destinationId = await addS3Destination();
    let attempts = 0;
    const clientFor = fakeClients(async () => {
      attempts += 1;
      if (attempts <= 2) throw unreachable();
    });

    await pass({ clientFor });
    await pass({ clientFor });
    const attemptsBeforeTheWait = attempts;
    clock = new Date(clock.getTime() + MINUTE);
    await pass({ clientFor });
    clock = new Date(clock.getTime() + 10 * MINUTE);
    await pass({ clientFor });

    expect(attemptsBeforeTheWait).toBe(1);
    expect(await copies()).toEqual([
      expect.objectContaining({ destinationId, status: 'succeeded', attemptCount: 3 }),
    ]);
    expect(uploads.map((upload) => upload.fileName)).toEqual([
      TODAYS_FILE,
      TODAYS_FILE,
      TODAYS_FILE,
    ]);
    expect(alerts).toEqual([]);
  });

  test('a copy failing three times is given up and sends one alert', async () => {
    await saveSettings();
    const destinationId = await addS3Destination();
    const clientFor = fakeClients(async () => {
      throw unreachable();
    });

    await pass({ clientFor });
    clock = new Date(clock.getTime() + MINUTE);
    await pass({ clientFor });
    clock = new Date(clock.getTime() + 10 * MINUTE);
    await pass({ clientFor });
    clock = new Date(clock.getTime() + 60 * MINUTE);
    await pass({ clientFor });

    expect(uploads).toHaveLength(3);
    expect(await copies()).toEqual([
      expect.objectContaining({ status: 'failed', attemptCount: 3, errorCode: 'not_reachable' }),
    ]);
    expect(alerts).toEqual([
      {
        companyId: company.companyId,
        alert: {
          kind: 'copy_failed',
          run: expect.objectContaining({ status: 'succeeded', fileName: TODAYS_FILE }),
          destination: expect.objectContaining({ id: destinationId }),
          copy: expect.objectContaining({ status: 'failed', errorCode: 'not_reachable' }),
        },
      },
    ]);
    // The backup itself stays good on the server.
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
  });

  test('a copy whose destination was switched off meanwhile is given up, with no alert (R18)', async () => {
    await saveSettings();
    const destinationId = await addS3Destination();
    const clientFor = fakeClients(async () => {
      throw unreachable();
    });
    await pass({ clientFor });

    await switchOff(destinationId);
    clock = new Date(clock.getTime() + MINUTE);
    await pass({ clientFor });

    expect(uploads).toHaveLength(1);
    expect(await copies()).toEqual([
      expect.objectContaining({
        status: 'failed',
        attemptCount: 1,
        errorCode: 'destination_disabled',
      }),
    ]);
    expect(alerts).toEqual([]);
  });

  test('a worker stopped during a copy does not use up an attempt, and the copy is due again', async () => {
    await saveSettings();
    await addS3Destination();
    const clientFor = fakeClients(
      (_fileName, _destinationId, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    const stop = new AbortController();
    const loop = runBackups(loopOptions({ clientFor, signal: stop.signal }));
    await expect.poll(() => uploads.length, { timeout: 15_000 }).toBe(1);

    stop.abort();
    await loop;

    expect(await copies()).toEqual([
      expect.objectContaining({
        status: 'pending',
        attemptCount: 0,
        errorCode: 'interrupted',
        nextAttemptAt: clock,
      }),
    ]);
    expect(alerts).toEqual([]);
  });

  test('a backup deleted while its copy goes ends that attempt quietly, and its file goes', async () => {
    await saveSettings();
    await addS3Destination();
    const clientFor = fakeClients(async () => {
      const [run] = await runs();
      await runAs(t.db, company.admin, deleteBackup, { id: run!.id }, clock);
      throw new BackupError('unexpected', 'The backup file cannot be read (ENOENT)');
    });

    await pass({ clientFor });

    expect(await copies()).toEqual([
      expect.objectContaining({ status: 'failed', attemptCount: 0, errorCode: 'backup_deleted' }),
    ]);
    expect(alerts).toEqual([]);
    expect(await filesInBackupsFolder()).toEqual([]);
  });
});

describe('the files kept on the server', () => {
  test('retention keeps the newest 14 and deletes the 15th file', async () => {
    await saveSettings();
    const oldest = 'axion-flow-backup-2026-11-29-0230.tar';
    for (let day = 29; day <= 42; day++) {
      const date = new Date(Date.UTC(2026, 10, day, 5, 30));
      const fileName = `axion-flow-backup-${date.toISOString().slice(0, 10)}-0230.tar`;
      await earlierBackup(fileName, date);
    }

    await pass();

    const files = await filesInBackupsFolder();
    expect(files).toHaveLength(14);
    expect(files).not.toContain(oldest);
    expect(files).toContain(TODAYS_FILE);
    const removed = (await runs()).filter((run) => run.deletedAt !== null);
    expect(removed).toEqual([
      expect.objectContaining({ fileName: oldest, deleteReason: 'retention' }),
    ]);
  });

  test('a backup deleted by hand has its file removed', async () => {
    await saveSettings();
    await pass();
    const [run] = await runs();

    await runAs(t.db, company.admin, deleteBackup, { id: run!.id }, clock);
    await pass();

    expect(await filesInBackupsFolder()).toEqual([]);
  });
});

describe('a database restored or copied from another server (ruling R21)', () => {
  /** A backup of the server the database was copied from, started 20 minutes ago. */
  async function otherServersRun(
    fields: Partial<typeof backupRuns.$inferInsert> & { status: 'succeeded' | 'running' },
  ) {
    const startedAt = new Date(clock.getTime() - 20 * MINUTE);
    const [run] = await t.db
      .insert(backupRuns)
      .values({
        companyId: company.companyId,
        trigger: 'schedule',
        startedAt,
        includesDatabase: true,
        includesFiles: true,
        publicKey,
        createdAt: startedAt,
        updatedAt: startedAt,
        ...fields,
      })
      .returning();
    return run!;
  }

  async function runRow(id: string) {
    const [row] = await t.db.select().from(backupRuns).where(eq(backupRuns.id, id));
    return row!;
  }

  test('the first pass gives the backups folder its id, and the first backup records it', async () => {
    await saveSettings();

    await pass({}, true);

    const folderId = await readInstallationId(backups.path);
    expect(folderId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const [settings] = await t.db.select().from(companyBackupSettings);
    expect(settings!.installationId).toBe(folderId);
    expect(await runs()).toEqual([expect.objectContaining({ status: 'succeeded' })]);
  });

  test('settings of another server: nothing is made or copied, until backups are turned on here', async () => {
    // As a restore leaves it: the other server's settings, a destination, a backup it made
    // (its file is there, not here), one it was making, and this server's own folder.
    await saveSettings();
    const destinationId = await addS3Destination();
    const ownId = await ensureInstallationId(backups.path);
    await t.db
      .update(companyBackupSettings)
      .set({ installationId: OTHER_SERVER_ID })
      .where(eq(companyBackupSettings.companyId, company.companyId));
    const yesterday = new Date(clock.getTime() - 24 * 60 * MINUTE);
    const madeThere = await otherServersRun({
      status: 'succeeded',
      finishedAt: yesterday,
      fileName: 'axion-flow-backup-2026-12-12-0230.tar',
      sizeBytes: 4096,
      sha256: 'ab'.repeat(32),
    });
    await t.db.insert(backupCopies).values({
      runId: madeThere.id,
      destinationId,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: clock,
    });
    const beingMadeThere = await otherServersRun({
      status: 'running',
      leaseUntil: new Date(clock.getTime() - 10 * MINUTE),
    });

    await pass({}, true);
    await pass();

    expect(dumpCalls).toBe(0);
    expect(uploads).toEqual([]);
    expect(await filesInBackupsFolder()).toEqual([]);
    // Its lease ran out: ended, but quietly, since it was the other server's backup.
    expect((await runRow(beingMadeThere.id)).status).toBe('failed');
    expect(alerts).toEqual([]);
    expect(await backupProblemOf(t.db, company.admin, clock, ownId)).toBe('restored_copy');

    expect(await filesInBackupsFolder()).toEqual([]);
    await runAs(
      t.db,
      company.admin,
      adoptBackupInstallation,
      { installationId: ownId, presentFiles: [] },
      clock,
    );
    await pass();

    expect((await runRow(madeThere.id)).deleteReason).toBe('not_on_this_server');
    expect(uploads).toEqual([{ fileName: TODAYS_FILE, destinationId }]);
    expect(await filesInBackupsFolder()).toEqual([TODAYS_FILE]);
    expect(await backupProblemOf(t.db, company.admin, clock, ownId)).toBeNull();
  });

  test('this server’s own files never go for the other server’s deleted backups of that name', async () => {
    await saveSettings();
    const ownId = await ensureInstallationId(backups.path);
    await t.db
      .update(companyBackupSettings)
      .set({ installationId: OTHER_SERVER_ID })
      .where(eq(companyBackupSettings.companyId, company.companyId));
    const deletedThere = 'axion-flow-backup-2026-12-10-0230.tar';
    const keptThere = 'axion-flow-backup-2026-12-11-0230.tar';
    await otherServersRun({
      status: 'succeeded',
      finishedAt: clock,
      fileName: deletedThere,
      sizeBytes: 4096,
      sha256: 'ab'.repeat(32),
      deletedAt: clock,
      deleteReason: 'by_hand',
    });
    await otherServersRun({
      status: 'succeeded',
      finishedAt: clock,
      fileName: keptThere,
      sizeBytes: 4096,
      sha256: 'cd'.repeat(32),
    });
    // This server's own backups, made before the restore, under the same names.
    await writeFile(join(backups.path, deletedThere), 'made on this server');
    await writeFile(join(backups.path, keptThere), 'made on this server too');

    await pass({}, true);
    expect(await filesInBackupsFolder()).toEqual([deletedThere, keptThere]);

    await runAs(
      t.db,
      company.admin,
      adoptBackupInstallation,
      {
        installationId: ownId,
        presentFiles: [
          { name: deletedThere, sizeBytes: 19 },
          { name: keptThere, sizeBytes: 23 },
        ],
      },
      clock,
    );
    await pass();

    expect(await filesInBackupsFolder()).toEqual(expect.arrayContaining([deletedThere, keptThere]));
  });

  test('a backups folder whose id file holds no id stops the pass: nothing is made', async () => {
    await saveSettings();
    await writeFile(join(backups.path, INSTALLATION_ID_FILE), 'copied by hand\n');

    await expect(pass({}, true)).rejects.toThrow(INSTALLATION_ID_FILE);

    expect(dumpCalls).toBe(0);
  });
});
