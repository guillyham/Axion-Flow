// The backup-now command install.sh runs before an upgrade (backups design, "Installation and
// upgrade"): it asks for a backup as Fazer backup agora does, waits for the worker to make it, and
// says how it went in its exit code: 0 made, 1 failed, 2 backups not set up yet.
import { Readable } from 'node:stream';
import { backupRuns, companies, companyBackupSettings } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { newId } from '@rr/shared';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { BackupError } from '@rr/api/src/backups/backup-error.js';
import { ensureInstallationId } from '@rr/api/src/backups/installation-id.js';
import type { DumpRunner } from '@rr/api/src/backups/dump.js';
import { saveBackupSettings } from '@rr/api/src/commands/backups.js';
import {
  dailySchedule,
  newBackupCompany,
  OTHER_SERVER_ID,
  runAs,
  type BackupCompany,
} from '@rr/api/src/test/backup-fixtures.js';
import { testBackupKey } from '@rr/api/src/test/backup-files.js';
import { buildTestApp, type TestApp } from '@rr/api/src/test/helpers.js';
import { backupNow } from './backup-now.js';
import { runBackups } from './backups.js';

const backups = useTempDir('backup-now');
let t: TestApp;
let company: BackupCompany;
let printed: string[];

beforeEach(async () => {
  t = await buildTestApp();
  company = await newBackupCompany(t.db);
  printed = [];
});

afterEach(async () => {
  await t.close();
});

const print = (line: string) => printed.push(line);

const goodDump: DumpRunner = () => Readable.from([Buffer.from('PGDMP')]);
const failingDump: DumpRunner = () =>
  new Readable({
    read() {
      this.destroy(new BackupError('dump_failed', 'pg_dump exited with code 1'));
    },
  });

/** A saved key with the schedule off: only the backup asked for runs. */
async function saveKey() {
  const { publicKey } = await testBackupKey();
  const settings = { ...dailySchedule, isEnabled: false, publicKey };
  await runAs(t.db, company.admin, saveBackupSettings, settings, new Date());
}

/** backup-now, with the worker's loop running beside it. */
async function backupNowWithWorker(dump: DumpRunner) {
  const stop = new AbortController();
  const worker = runBackups({
    db: t.db,
    config: { ...t.config, backupsDir: backups.path },
    signal: stop.signal,
    logger: { info() {}, warn() {}, error() {} },
    dump,
    freeBytes: async () => 100 * 1024 ** 3,
    sendAlert: async () => {},
    pollMs: 5,
  });
  try {
    return await backupNow({ db: t.db, backupsDir: backups.path, pollMs: 5, print });
  } finally {
    stop.abort();
    await worker;
  }
}

test('a backup made exits 0 and names its file', async () => {
  await saveKey();

  const exitCode = await backupNowWithWorker(goodDump);

  expect(exitCode).toBe(0);
  const [run] = await t.db.select().from(backupRuns);
  expect(run).toMatchObject({ trigger: 'manual', status: 'succeeded' });
  expect(printed.join('\n')).toContain(run!.fileName!);
});

test('a failed backup exits 1 and prints its code', async () => {
  await saveKey();

  const exitCode = await backupNowWithWorker(failingDump);

  expect(exitCode).toBe(1);
  expect(printed.join('\n')).toContain('dump_failed');
});

test('without a saved key backups are not set up: exit 2, and nothing is asked for', async () => {
  const exitCode = await backupNow({ db: t.db, backupsDir: backups.path, pollMs: 5, print });

  expect(exitCode).toBe(2);
  expect(printed.join('\n')).toContain('Configurações › Backup');
  expect(await t.db.select().from(backupRuns)).toEqual([]);
});

test('a worker that never finishes it gives up after the time allowed: exit 1', async () => {
  await saveKey();

  const exitCode = await backupNow({
    db: t.db,
    backupsDir: backups.path,
    pollMs: 5,
    timeoutMs: 50,
    print,
  });

  expect(exitCode).toBe(1);
  expect(printed.join('\n')).toMatch(/não terminou/);
  expect(printed.join('\n')).toMatch(/continua na fila/);
});

test('a database with a second company refuses: exit 1 with multiple_companies', async () => {
  await saveKey();
  await t.db.insert(companies).values({ id: newId(), name: 'Outra empresa', timezone: 'UTC' });

  const exitCode = await backupNow({ db: t.db, backupsDir: backups.path, pollMs: 5, print });

  expect(exitCode).toBe(1);
  expect(printed.join('\n')).toContain('multiple_companies');
});

test('a database restored from another server has its backups paused: exit 3, nothing asked for', async () => {
  await saveKey();
  await ensureInstallationId(backups.path);
  await t.db.update(companyBackupSettings).set({ installationId: OTHER_SERVER_ID });

  const exitCode = await backupNow({ db: t.db, backupsDir: backups.path, pollMs: 5, print });

  expect(exitCode).toBe(3);
  expect(printed.join('\n')).toContain('Ativar backups neste servidor');
  expect(printed.join('\n')).not.toContain('ainda não foram configurados');
  expect(await t.db.select().from(backupRuns)).toEqual([]);
});

test('settings that record a server, in a backups folder with no id yet, are paused too', async () => {
  await saveKey();
  await t.db.update(companyBackupSettings).set({ installationId: OTHER_SERVER_ID });

  const exitCode = await backupNow({ db: t.db, backupsDir: backups.path, pollMs: 5, print });

  expect(exitCode).toBe(3);
  expect(await t.db.select().from(backupRuns)).toEqual([]);
});
