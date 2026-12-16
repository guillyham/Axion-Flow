// A whole restore as the restore program does it, on throwaway installs with PostgreSQL's real
// tools (opt-in: RR_TEST_PG_CLIENT_BIN_DIR with pg_dump, pg_restore and psql): what comes back, what
// is refused before anything is touched, and that a restore broken at any stage leaves the data,
// the files and the app as they were.
import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb } from '@rr/db';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';
import { newId, type CheckRestoreBody } from '@rr/shared';
import { beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest';
import { writeBackupFile } from '@rr/api/src/backups/backup-file.js';
import type { BackupManifestDetails } from '@rr/api/src/backups/backup-format.js';
import { pgDumpRunner } from '@rr/api/src/backups/dump.js';
import { filesArchive } from '@rr/api/src/backups/files-archive.js';
import { ensureInstallationId } from '@rr/api/src/backups/installation-id.js';
import { saveBackupSettings } from '@rr/api/src/commands/backups.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { userActor } from '@rr/api/src/commands/users.js';
import { backupLayoutOf } from '@rr/api/src/restore/backup-reader.js';
import { isAppClosed, readStoredRestore, storeRestore } from '@rr/api/src/restore/restore-state.js';
import { partKeysOf, testBackupKey } from '@rr/api/src/test/backup-files.js';
import { testConfig } from '@rr/api/src/test/helpers.js';
import {
  installForThisTest,
  query,
  restoreTools,
  rowCounts,
  taskTitles,
  withATask,
  type Install,
} from '@rr/api/src/test/install-database.js';
import type { RestoreDeps } from './restore-deps.js';
import { RestoreService } from './restore-service.js';

const { binDir, skipReason } = await restoreTools();
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
let key: { identity: string; publicKey: string };

beforeAll(async () => {
  key = await testBackupKey();
});

type Place = {
  install: Install;
  filesDir: string;
  backupsDir: string;
  /** A restore program on this install; `stop` ends it as a stopped container would. */
  program(overrides?: Partial<RestoreDeps>): { service: RestoreService; stop(): void };
};

async function aPlace(): Promise<Place> {
  const install = await installForThisTest();
  const folder = await tempDirForThisTest('restore-service');
  const [filesDir, backupsDir] = [join(folder, 'files'), join(folder, 'backups')];
  await Promise.all([mkdir(filesDir), mkdir(backupsDir)]);
  const program: Place['program'] = (overrides = {}) => {
    const db = createDb(install.migratorUrl);
    const stopping = new AbortController();
    onTestFinished(async () => {
      stopping.abort();
      await service.working.catch(() => undefined);
      await db.$client.end();
    });
    const service = new RestoreService({
      db,
      config: {
        ...testConfig,
        databaseUrl: install.migratorUrl,
        filesDir,
        backupsDir,
        backupsPgBinDir: binDir,
      },
      logger: quiet,
      now: () => new Date(),
      signal: stopping.signal,
      closeWaitMs: 0,
      finishRetryWaitsMs: [],
      finishEveryMs: 100,
      freeBytes: async () => 100 * 1024 ** 3,
      ...overrides,
    });
    return { service, stop: () => stopping.abort() };
  };
  return { install, filesDir, backupsDir, program };
}

/** A backup of `place` as it is now, outside its backups folder, as someone downloaded it. */
async function downloadedBackup(
  place: Place,
  manifest: Partial<BackupManifestDetails> = {},
): Promise<string> {
  const folder = await tempDirForThisTest('restore-downloaded');
  const signal = new AbortController().signal;
  await writeBackupFile({
    folder,
    fileName: 'baixado.tar',
    publicKey: key.publicKey,
    parts: {
      database: () => pgDumpRunner(binDir)(place.install.appUrl, signal),
      files: () => filesArchive(place.filesDir),
    },
    manifest: {
      appVersion: 'test',
      lastMigration: '0024_task_search_embedding_position',
      postgresServerVersion: '17.0',
      pgDumpVersion: '17.0',
      createdAt: '2026-12-16T13:20:00.000Z',
      ...manifest,
    },
    signal,
  });
  return join(folder, 'baixado.tar');
}

/** Sends the file and has it checked, as steps 2 and 3 do. */
async function sendAndCheck(service: RestoreService, path: string, keys?: CheckRestoreBody) {
  const bytes = await readFile(path);
  const { id } = await service.beginUpload({ fileName: 'baixado.tar', sizeBytes: bytes.length });
  const middle = Math.floor(bytes.length / 2);
  await service.receivePiece(id, 0, bytes.subarray(0, middle));
  await service.receivePiece(id, middle, bytes.subarray(middle));
  await service.check(id, keys ?? (await partKeysOf(path, key.identity)));
  await service.working;
  return id;
}

const everything = {
  includesDatabase: true,
  includesFiles: true,
  confirmation: 'RESTAURAR',
} as const;

/** An install with a task, its file and backups on; its backup; then more work on top of it. */
async function aBackupAndWorkSince() {
  const place = await aPlace();
  const { admin, addTask, t, headers } = await withATask(place.install);
  const [oldFile, newFile] = [newId(), newId()] as [string, string];
  await writeFile(join(place.filesDir, oldFile), 'antes');
  const attach = (fileKey: string) =>
    query(
      place.install.superuserUrl,
      `UPDATE users SET avatar_file_key = '${fileKey}' WHERE id = '${admin.id}'`,
    );
  await attach(oldFile);
  const settingsDb = createDb(place.install.appUrl);
  await executeCommand(
    settingsDb,
    { actor: userActor({ ...admin, role: 'admin' }), now: new Date() },
    saveBackupSettings,
    {
      isEnabled: true,
      scheduleWeekDays: ['monday'],
      scheduleTimeOfDay: '02:30',
      keepBackupCount: 2,
      includesDatabase: true,
      includesFiles: true,
      publicKey: key.publicKey,
      installationId: await ensureInstallationId(place.backupsDir),
    } as never,
  );
  await settingsDb.$client.end();
  const path = await downloadedBackup(place);
  await addTask('Depois do backup');
  await writeFile(join(place.filesDir, newFile), 'depois');
  await attach(newFile);
  const person = { id: admin.id, name: admin.name, companyId: admin.companyId };
  return { ...place, path, person, oldFile, newFile, t, headers };
}

/** A backup with two attachments this server does not have, big enough to be read in pieces. */
async function aBackupWithFilesNotHere(place: Place): Promise<string> {
  const names = [newId(), newId()];
  for (const name of names) await writeFile(join(place.filesDir, name), randomBytes(300_000));
  const path = await downloadedBackup(place);
  for (const name of names) await rm(join(place.filesDir, name));
  return path;
}

describe.skipIf(skipReason !== null)(
  `restoring a backup${skipReason ? ` (skipped: ${skipReason})` : ''}`,
  { timeout: 240_000 },
  () => {
    test('puts the backup in place, after backing up what was there', async () => {
      const { install, filesDir, backupsDir, program, path, person, oldFile, newFile, t, headers } =
        await aBackupAndWorkSince();
      const { service } = program();

      const id = await sendAndCheck(service, path);

      expect(service.current()).toMatchObject({
        phase: 'ready',
        overview: {
          createdAt: '2026-12-16T13:20:00.000Z',
          includes: { database: true, files: true },
          inBackup: { people: 2, tasks: 1, boards: 1, projects: 1 },
          here: { people: 2, tasks: 2, boards: 1, projects: 1 },
          filesInBackup: 1,
          makesSafetyBackup: true,
        },
      });
      const { token } = await service.start(id, person, everything);
      expect(await isAppClosed(backupsDir)).toBe(true);
      expect(service.holdsToken(token)).toBe(true);
      expect(service.holdsToken('outro')).toBe(false);
      await service.working;

      const ended = service.current()!;
      expect(ended).toMatchObject({ phase: 'succeeded', failure: null, stage: 'finishing' });
      expect(ended.stages).toEqual(['safety_backup', 'files', 'database', 'finishing']);
      expect(await isAppClosed(backupsDir)).toBe(false);
      expect(await taskTitles(install)).toEqual(['Antes do backup']);
      // The files of the backup, and none that only what is gone used.
      expect(await readdir(filesDir)).toEqual([oldFile]);
      expect(newFile).not.toBe(oldFile);
      // Everyone signs in again.
      const me = await t.app.inject({ url: '/api/v1/auth/me', headers });
      expect(me.statusCode).toBe(401);
      // The history says it, and nothing of the past is sent again.
      const events = await query<{ type: string; actor_id: string; payload: object }>(
        install.appUrl,
        `SELECT type, actor_id, payload FROM events WHERE dispatched_at IS NULL ORDER BY seq`,
      );
      expect(events).toEqual([
        {
          type: 'backup.restored',
          actor_id: person.id,
          payload: {
            fileName: 'baixado.tar',
            backupCreatedAt: '2026-12-16T13:20:00.000Z',
            includesDatabase: true,
            includesFiles: true,
            restoredByName: person.name,
            safetyBackupFileName: ended.safetyBackupFileName,
          },
        },
      ]);
      // The safety backup is listed, is here, and opens with the same key: it can be restored.
      const listed = await query<{ file_name: string }>(
        install.appUrl,
        'SELECT file_name FROM backup_runs WHERE deleted_at IS NULL',
      );
      expect(listed).toEqual([{ file_name: ended.safetyBackupFileName }]);
      const safetyPath = join(backupsDir, ended.safetyBackupFileName!);
      const back = await sendAndCheck(service, safetyPath);
      expect(service.current()).toMatchObject({ phase: 'ready' });
      await service.start(back, person, everything);
      await service.working;
      expect(service.current()).toMatchObject({ phase: 'succeeded' });
      expect(await taskTitles(install)).toEqual(['Antes do backup', 'Depois do backup']);
      expect(await readdir(filesDir)).toEqual([newFile]);
      // No key is ever in the file the program keeps, nor the token.
      const { fileKeys } = await partKeysOf(safetyPath, key.identity);
      const kept = await readFile(join(backupsDir, 'restore', 'state.json'), 'utf8');
      for (const { fileKey } of fileKeys) expect(kept).not.toContain(fileKey);
      expect(kept).not.toContain(token);
      expect(await readdir(join(backupsDir, 'restore'))).toEqual(['state.json']);
    });

    test('into an empty install, of another server: no safety backup, and backups wait', async () => {
      const from = await aBackupAndWorkSince();
      const { install, backupsDir, program } = await aPlace();
      await ensureInstallationId(backupsDir);
      const { service } = program();
      const stranger = { id: newId(), name: 'Instaladora', companyId: newId() };

      const id = await sendAndCheck(service, from.path);
      expect(service.current()!.overview).toMatchObject({ makesSafetyBackup: false });
      await service.start(id, stranger, everything);
      await service.working;

      expect(service.current()).toMatchObject({ phase: 'succeeded', safetyBackupFileName: null });
      expect(await taskTitles(install)).toEqual(['Antes do backup']);
      const [event] = await query<{ actor_type: string; name: string }>(
        install.appUrl,
        `SELECT actor_type, payload->>'restoredByName' AS name FROM events WHERE type = 'backup.restored'`,
      );
      expect(event).toEqual({ actor_type: 'system', name: 'Instaladora' });
      // The settings still name the other server, so this one copies nothing into its places.
      const [settings] = await query<{ installation_id: string }>(
        install.appUrl,
        'SELECT installation_id FROM company_backup_settings',
      );
      expect(settings!.installation_id).not.toBe(await ensureInstallationId(backupsDir));
    });

    test('only the attachments: nothing is erased', async () => {
      const { install, filesDir, program, path, person, oldFile, newFile } =
        await aBackupAndWorkSince();
      await rm(join(filesDir, oldFile));
      const rows = await rowCounts(install.superuserUrl);
      const { service } = program();

      const id = await sendAndCheck(service, path);
      await service.start(id, person, { ...everything, includesDatabase: false });
      await service.working;

      expect(service.current()).toMatchObject({
        phase: 'succeeded',
        stages: ['files', 'finishing'],
        safetyBackupFileName: null,
      });
      expect((await readdir(filesDir)).sort()).toEqual([oldFile, newFile].sort());
      rows.set('events', rows.get('events')! + 1);
      expect(await rowCounts(install.superuserUrl)).toEqual(rows);
    });

    test('a backup of an older version is brought to this one', async () => {
      const { install, program, person, ...place } = await aBackupAndWorkSince();
      const applied = 'SELECT count(*)::int AS count FROM __drizzle_migrations';
      const [before] = await query<{ count: number }>(install.superuserUrl, applied);
      // As the version before this one left it: its last migration not there yet.
      await query(
        install.superuserUrl,
        `DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)`,
      );
      const older = await downloadedBackup({ install, program, ...place });
      const { service } = program();

      const id = await sendAndCheck(service, older);
      await service.start(id, person, everything);
      await service.working;

      expect(service.current()).toMatchObject({ phase: 'succeeded' });
      expect(await query(install.superuserUrl, applied)).toEqual([before]);
    });

    test('refuses what it cannot restore, saying why, before touching anything', async () => {
      const { install, program, path, ...place } = await aBackupAndWorkSince();
      const rows = await rowCounts(install.superuserUrl);
      const { service } = program();
      const refusalOf = async (file: string, keys?: CheckRestoreBody) => {
        await sendAndCheck(service, file, keys);
        const { phase, refusal } = service.current()!;
        expect(phase).toBe('refused');
        return refusal;
      };

      const wrong = {
        publicKey: key.publicKey,
        fileKeys: ['database.dump.age', 'files.tar.gz.age'].map((part) => ({
          part,
          fileKey: randomBytes(16).toString('base64'),
        })),
      } as CheckRestoreBody;
      expect(await refusalOf(path, wrong)).toBe('wrong_key');

      const good = await partKeysOf(path, key.identity);
      // What is here would be backed up with a key the person does not hold.
      const another = await testBackupKey();
      expect(await refusalOf(path, { ...good, publicKey: another.publicKey })).toBe('wrong_key');

      const damaged = `${path}.damaged`;
      await writeFile(damaged, await readFile(path));
      const [database] = (await backupLayoutOf(path)).parts;
      const file = await open(damaged, 'r+');
      await file.write(Buffer.from('mudou'), 0, 5, database!.offset + database!.sizeBytes - 400);
      await file.close();
      expect(await refusalOf(damaged, good)).toBe('damaged');

      const cut = `${path}.cut`;
      await writeFile(cut, await readFile(path));
      await truncate(cut, database!.offset + 1000);
      expect(await refusalOf(cut, good)).toBe('incomplete');

      const source = { install, program, ...place };
      const newer = await downloadedBackup(source, { lastMigration: '0999_do_futuro' });
      expect(await refusalOf(newer)).toBe('newer_version');
      const newerServer = await downloadedBackup(source, { postgresServerVersion: '99.1' });
      expect(await refusalOf(newerServer)).toBe('newer_version');

      // Made by a build whose migrations are not this version's, whatever their names say.
      const ofLast = `WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)`;
      const [last] = await query<{ hash: string }>(
        install.superuserUrl,
        `SELECT hash FROM __drizzle_migrations ${ofLast}`,
      );
      const setHash = (value: string) =>
        query(install.superuserUrl, `UPDATE __drizzle_migrations SET hash = '${value}' ${ofLast}`);
      await setHash('f00d');
      const edited = await downloadedBackup(source);
      await setHash(last!.hash);
      expect(await refusalOf(edited)).toBe('newer_version');

      // Room for the file, and none for what comes after it.
      let asked = 0;
      const full = program({ freeBytes: async () => ((asked += 1) > 1 ? 1000 : 1024 ** 3) });
      await sendAndCheck(full.service, path);
      expect(full.service.current()).toMatchObject({ phase: 'refused', refusal: 'no_space' });

      // Refused, it can still be checked again.
      const id = await sendAndCheck(service, path, wrong);
      expect(service.current()!.phase).toBe('refused');
      await service.check(id, good);
      await service.working;
      expect(service.current()!.phase).toBe('ready');
      expect(await rowCounts(install.superuserUrl)).toEqual(rows);
      expect(await isAppClosed(place.backupsDir)).toBe(false);
    });

    test('a piece out of place is refused, and says where the file stands', async () => {
      const { program, backupsDir } = await aPlace();
      const { service } = program();
      const { id } = await service.beginUpload({ fileName: 'b.tar', sizeBytes: 10 });
      await service.receivePiece(id, 0, Buffer.from('12345'));

      for (const [offset, piece] of [
        [0, '12345'],
        [7, '890'],
        [5, '678901'],
      ] as const)
        await expect(service.receivePiece(id, offset, Buffer.from(piece))).rejects.toMatchObject({
          code: 'restore_piece_misplaced',
          details: { receivedBytes: 5 },
        });
      await expect(
        service.check(id, { publicKey: key.publicKey, fileKeys: [] }),
      ).rejects.toMatchObject({ status: 409 });

      // The program started again goes on from there.
      const again = program().service;
      await again.recover();
      expect(again.current()).toMatchObject({ phase: 'uploading', receivedBytes: 5 });
      await again.receivePiece(id, 5, Buffer.from('67890'));
      expect(await readFile(join(backupsDir, 'restore', 'upload.tar'), 'utf8')).toBe('1234567890');

      const noRoom = program({ freeBytes: async () => 1024 }).service;
      await expect(noRoom.beginUpload({ fileName: 'b.tar', sizeBytes: 10 })).rejects.toMatchObject({
        code: 'restore_no_space',
      });
    });

    test('a restore that breaks at any stage leaves everything as it was, and the app open', async () => {
      const { install, filesDir, backupsDir, program, path, person } = await aBackupAndWorkSince();
      const files = (await readdir(filesDir)).sort();
      const intact = async () => {
        expect(await taskTitles(install)).toEqual(['Antes do backup', 'Depois do backup']);
        expect((await readdir(filesDir)).sort()).toEqual(files);
        expect(await isAppClosed(backupsDir)).toBe(false);
      };
      const breakAt = async (overrides: Partial<RestoreDeps>, prepare?: () => Promise<void>) => {
        const { service } = program(overrides);
        const id = await sendAndCheck(service, path);
        expect(service.current()).toMatchObject({ phase: 'ready' });
        await service.start(id, person, everything);
        await prepare?.();
        await service.working;
        return service.current();
      };

      // No room for the safety backup by the time it is made.
      let asked = 0;
      const filling = async () => ((asked += 1) > 2 ? 0 : 100 * 1024 ** 3);
      expect(await breakAt({ freeBytes: filling })).toMatchObject({
        phase: 'failed',
        failure: 'safety_backup_failed',
      });
      await intact();

      // The upload is damaged on the disk after it was checked: the database part, read last.
      const damage = async () => {
        const upload = join(backupsDir, 'restore', 'upload.tar');
        const [database] = (await backupLayoutOf(upload)).parts;
        const file = await open(upload, 'r+');
        await file.write(Buffer.from('mudou'), 0, 5, database!.offset + database!.sizeBytes - 400);
        await file.close();
      };
      expect(await breakAt({ closeWaitMs: 500 }, damage)).toMatchObject({
        phase: 'failed',
        failure: 'database_failed',
      });
      await intact();
      // The attachments' part, after one of its files was added: that one is taken back.
      const twoFiles = await aBackupWithFilesNotHere({ install, filesDir, backupsDir, program });
      const damageFiles = async () => {
        const upload = join(backupsDir, 'restore', 'upload.tar');
        const archive = (await backupLayoutOf(upload)).parts[1]!;
        const file = await open(upload, 'r+');
        await file.write(Buffer.from('mudou'), 0, 5, archive.offset + archive.sizeBytes - 400);
        await file.close();
      };
      const { service } = program({ closeWaitMs: 500 });
      const withFiles = await sendAndCheck(service, twoFiles);
      await service.start(withFiles, person, everything);
      await damageFiles();
      await service.working;
      expect(service.current()).toMatchObject({ phase: 'failed', failure: 'files_failed' });
      await intact();

      // The safety backups it had made stay listed.
      const [listed] = await query<{ count: number }>(
        install.appUrl,
        `SELECT count(*)::int AS count FROM backup_runs WHERE status = 'succeeded'`,
      );
      expect(listed).toEqual({ count: 2 });
    });

    test('stopped during the safety backup, the next start leaves another restore possible', async () => {
      const { install, backupsDir, program, path, person } = await aBackupAndWorkSince();
      // No backup settings: the worker, which ends what was interrupted, never looks here.
      await query(install.superuserUrl, 'DELETE FROM company_backup_settings');
      const first = program();
      const id = await sendAndCheck(first.service, path);
      await first.service.start(id, person, everything);
      await vi.waitFor(async () => {
        const running = `SELECT 1 FROM backup_runs WHERE status = 'running'`;
        expect(await query(install.superuserUrl, running)).toHaveLength(1);
      }, 10_000);
      first.stop();
      await first.service.working;
      // As a power cut leaves it, whatever the stopping program still managed to write down.
      await query(
        install.superuserUrl,
        `UPDATE backup_runs SET status = 'running', finished_at = NULL, error_code = NULL,
           error_message = NULL, lease_until = now() + interval '10 minutes'`,
      );
      await writeFile(join(backupsDir, 'pela-metade.tar.partial'), 'x');

      const second = program().service;
      await second.recover();
      expect(second.current()).toMatchObject({ phase: 'failed', failure: 'interrupted' });
      expect((await readdir(backupsDir)).filter((name) => name.endsWith('.partial'))).toEqual([]);
      const again = await sendAndCheck(second, path);
      await second.start(again, person, everything);
      await second.working;
      expect(second.current()).toMatchObject({ phase: 'succeeded' });
    });

    test('work begun after the check is backed up too', async () => {
      const from = await aBackupAndWorkSince();
      const { install, program } = await aPlace();
      const { service } = program();
      const id = await sendAndCheck(service, from.path);
      expect(service.current()!.overview).toMatchObject({ makesSafetyBackup: false });
      const { admin } = await withATask(install);

      await service.start(id, admin, everything);
      await service.working;

      expect(service.current()).toMatchObject({ phase: 'succeeded' });
      expect(service.current()!.safetyBackupFileName).toMatch(/\.tar$/);
    });

    test('a disk that fills up while it starts leaves it ready, and the app open', async () => {
      const { backupsDir, program, path, person } = await aBackupAndWorkSince();
      const { service } = program();
      const id = await sendAndCheck(service, path);

      // The name the state is written under first is taken by a folder: no write can work.
      const taken = join(backupsDir, 'restore', 'state.json.new');
      await mkdir(taken);
      await expect(service.start(id, person, everything)).rejects.toThrow();
      expect(service.isClosed()).toBe(false);
      expect(service.current()).toMatchObject({ phase: 'ready' });

      await rm(taken, { recursive: true });
      await service.start(id, person, everything);
      await service.working;
      expect(service.current()).toMatchObject({ phase: 'succeeded' });
    });

    test('a state nobody can read does not keep the program from starting', async () => {
      const { backupsDir, program } = await aPlace();
      await mkdir(join(backupsDir, 'restore'));
      await writeFile(join(backupsDir, 'restore', 'state.json'), '{"isClo');

      const { service } = program();
      await service.recover();

      expect(service.current()).toBeNull();
      expect(await readdir(join(backupsDir, 'restore'))).toEqual(['state.json.unreadable']);
    });

    test('stopped halfway, the next start finds out whether the data was replaced', async () => {
      const { install, backupsDir, program, path, person } = await aBackupAndWorkSince();

      // Stopped before the commit.
      const first = program({ closeWaitMs: 60_000 });
      const id = await sendAndCheck(first.service, path);
      await first.service.start(id, person, everything);
      first.stop();
      await first.service.working;
      expect(await isAppClosed(backupsDir)).toBe(true);
      const second = program().service;
      await second.recover();
      expect(second.current()).toMatchObject({ phase: 'failed', failure: 'interrupted' });
      expect(await isAppClosed(backupsDir)).toBe(false);
      expect(await taskTitles(install)).toHaveLength(2);

      // The data went in, but finishing cannot: closed, until a start that can.
      const third = program().service;
      const blocker = `CREATE FUNCTION no_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no'; END $$`;
      const retry = await sendAndCheck(third, path);
      await third.start(retry, person, everything);
      await third.working;
      expect(third.current()!.phase).toBe('succeeded');
      const stored = (await readStoredRestore(backupsDir))!;
      expect(stored.run!.transactionId).toMatch(/^\d+$/);
      await storeRestore(backupsDir, {
        ...stored,
        isClosed: true,
        state: { ...stored.state, phase: 'running', stage: 'database' },
      });
      await query(install.superuserUrl, blocker);
      await query(
        install.superuserUrl,
        `CREATE TRIGGER no_dispatch BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION no_dispatch()`,
      );
      const fourth = program().service;
      await fourth.recover();
      await vi.waitFor(
        () =>
          expect(fourth.current()).toMatchObject({ phase: 'failed', failure: 'finishing_failed' }),
        10_000,
      );
      expect(await isAppClosed(backupsDir)).toBe(true);

      await query(install.superuserUrl, 'DROP TRIGGER no_dispatch ON events');
      // It goes on trying by itself.
      await fourth.working;
      expect(fourth.current()).toMatchObject({ phase: 'succeeded', failure: null });
      expect(await isAppClosed(backupsDir)).toBe(false);
      expect(await taskTitles(install)).toEqual(['Antes do backup']);
    });
  },
);
