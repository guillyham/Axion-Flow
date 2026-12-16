// A backup restores (backups design, "Restore (documented, and tested)"): a seeded throwaway
// database with tasks and an uploaded file is backed up with the real pg_dump, as the app's
// runtime role, then decrypted and restored the documented way into a new, empty database of a
// fresh install on the same server: the superuser creates the extensions a `public`-only dump
// leaves out, the migrator restores with `pg_restore --no-owner --no-privileges
// --single-transaction`, `db-grants` gives the runtime role its rows back, and `migrate` finds
// nothing to do. Every table must have the same rows, and the file the same bytes.
//
// Opt-in: the bundled test PostgreSQL has no client tools. It uses RR_TEST_PG_CLIENT_BIN_DIR, or
// else RR_TEST_POSTGRES_BIN_DIR when that folder has pg_dump and pg_restore; otherwise it skips.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb, runMigrations } from '@rr/db';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';
import { createTestDb, runDeploySqlFile } from '@rr/db/testing';
import { describe, expect, onTestFinished, test } from 'vitest';
import {
  decryptPart,
  filesInArchive,
  tarEntriesOfFile,
  testBackupKey,
} from '../test/backup-files.js';
import { buildTestApp, createTestProject, loginAs, seedCompany } from '../test/helpers.js';
import {
  clientTools,
  connect,
  createExtensions,
  dropDatabaseAndRoles,
  rowCounts,
  schemaObjects,
  serverVersionNumAt,
  setting,
  urlFor,
} from '../test/install-database.js';
import { writeBackupFile } from './backup-file.js';
import type { BackupManifest } from './backup-format.js';
import {
  findPgDump,
  majorOfVersionNum,
  pgConnectionEnvironment,
  pgDumpRunner,
  pgToolPath,
} from './dump.js';
import { filesArchive } from './files-archive.js';

const tools = await clientTools();
const skipReason = 'skipReason' in tools ? tools.skipReason : null;
const title = 'a backup restores into a fresh install with every row and file';

describe.skipIf(skipReason !== null)(
  skipReason ? `${title} (skipped: ${skipReason})` : title,
  () => {
    const clientFolder = 'folder' in tools ? tools.folder : '';

    test('pg_dump as the runtime role, pg_restore as the migrator, on the same server', async () => {
      // The roles of an install (deploy/postgres). The source plays the running install: its
      // runtime role gets the grants `db-grants` gives. The target is a fresh install's empty
      // database, owned by its migrator.
      const suffix = randomBytes(4).toString('hex');
      const target = `rr_restored_${suffix}`;
      const roles = {
        migrator_role: `rr_migrator_${suffix}`,
        app_role: `rr_app_${suffix}`,
        migrator_password: randomBytes(24).toString('hex'),
        app_password: randomBytes(24).toString('hex'),
      };
      const source = await createTestDb();
      const sourceName = new URL(source.url).pathname.slice(1);
      const t = await buildTestApp({ db: source.db });
      onTestFinished(async () => {
        await t.close();
        // The source first: its grants name the runtime role.
        await source.drop();
        await dropDatabaseAndRoles(target, [roles.app_role, roles.migrator_role]);
      });

      // Seed: a company, two tasks, one with an uploaded file, through the API like the app.
      const { admin } = await seedCompany(t.db);
      const cookie = await loginAs(t.app, admin);
      const call = async (url: string, payload: object) => {
        const res = await t.app.inject({ method: 'POST', url, headers: { cookie }, payload });
        expect(res.statusCode).toBe(201);
        return res.json();
      };
      const board = await call('/api/v1/boards', { name: 'Produto' });
      const projectId = await createTestProject(t.db, admin);
      const task = await call('/api/v1/tasks', {
        boardId: board.id,
        projectId,
        title: 'Com anexo',
      });
      await call('/api/v1/tasks', { boardId: board.id, projectId, title: 'Sem anexo' });
      const uploadedBytes = Buffer.concat([Buffer.from('%PDF-1.4 '), randomBytes(50_000)]);
      const form = new FormData();
      form.append('file', new Blob([uploadedBytes]), 'contrato.pdf');
      const request = new Request('http://localhost/', { method: 'POST', body: form });
      const upload = await t.app.inject({
        method: 'POST',
        url: `/api/v1/tasks/${task.number}/attachments`,
        headers: { cookie, 'content-type': request.headers.get('content-type')! },
        payload: Buffer.from(await request.arrayBuffer()),
      });
      expect(upload.statusCode).toBe(201);

      await runDeploySqlFile(urlFor('postgres'), 'create-roles.sql', {
        ...roles,
        database: target,
      });
      await runDeploySqlFile(urlFor(sourceName), 'grant-runtime-role.sql', {
        ...roles,
        database: sourceName,
      });
      const app = { user: roles.app_role, password: roles.app_password };
      const migrator = { user: roles.migrator_role, password: roles.migrator_password };

      // Back up, as the worker does.
      const key = await testBackupKey();
      const serverVersionNum = await serverVersionNumAt(urlFor(sourceName, app));
      const pgDump = await findPgDump({ configuredBinDir: clientFolder, serverVersionNum });
      const folder = await tempDirForThisTest('backup-round-trip');
      const signal = new AbortController().signal;
      await writeBackupFile({
        folder,
        fileName: 'axion-flow-backup-2026-12-13-0230.tar',
        publicKey: key.publicKey,
        parts: {
          database: () => pgDumpRunner(pgDump.binDir)(urlFor(sourceName, app), signal),
          files: () => filesArchive(t.filesDir),
        },
        manifest: {
          appVersion: '0.0.0',
          lastMigration: '0023_backups',
          postgresServerVersion: await setting(urlFor(sourceName, app), 'server_version'),
          pgDumpVersion: pgDump.version,
          createdAt: new Date().toISOString(),
        },
        signal,
      });

      // Restore, as docs/self-hosting.md says: unpack, decrypt, extensions, pg_restore.
      const entries = await tarEntriesOfFile(join(folder, 'axion-flow-backup-2026-12-13-0230.tar'));
      const manifest = JSON.parse(entries.get('manifest.json')!.toString()) as BackupManifest;
      const dump = await decryptPart(entries.get('database.dump.age')!, key.identity);
      const files = await filesInArchive(
        await decryptPart(entries.get('files.tar.gz.age')!, key.identity),
      );
      await runDeploySqlFile(urlFor(target), 'database-privileges.sql', {
        ...roles,
        database: target,
      });
      await createExtensions(urlFor(target));
      await pgRestore(clientFolder, urlFor(target, migrator), target, dump);
      await runDeploySqlFile(urlFor(target, migrator), 'grant-runtime-role.sql', {
        ...roles,
        database: target,
      });
      const restored = createDb(urlFor(target, migrator));
      try {
        await runMigrations(restored);
      } finally {
        await restored.$client.end();
      }

      // The same server, so the same major, as the dump came from.
      const targetVersionNum = await serverVersionNumAt(urlFor(target, migrator));
      expect(majorOfVersionNum(targetVersionNum)).toBe(majorOfVersionNum(serverVersionNum));
      expect(Number.parseInt(manifest.postgresServerVersion!, 10)).toBe(
        majorOfVersionNum(targetVersionNum),
      );
      const schema = await schemaObjects(urlFor(sourceName));
      expect(schema).toEqual(expect.arrayContaining(['collation rr_ci', 'function rr_fold']));
      expect(await schemaObjects(urlFor(target))).toEqual(schema);
      const before = await rowCounts(urlFor(sourceName));
      const after = await rowCounts(urlFor(target, app));
      expect(after).toEqual(before);
      expect(after.get('tasks')).toBe(2);
      expect(after.get('attachments')).toBe(1);
      const attachment = await firstAttachmentKey(urlFor(target, app));
      expect(files.get(attachment)).toEqual(uploadedBytes);
      expect(files.get(attachment)).toEqual(await readFile(join(t.filesDir, attachment)));
    }, 180_000);
  },
);

/** `pg_restore` of the decrypted dump from its standard input, as `migratorUrl`'s user. */
async function pgRestore(
  clientFolder: string,
  migratorUrl: string,
  database: string,
  dump: Buffer,
): Promise<void> {
  const args = [
    `--dbname=${database}`,
    // The dump's own `CREATE SCHEMA public` is left out: the new database has that schema already.
    '--schema=public',
    '--no-owner',
    '--no-privileges',
    '--single-transaction',
    '--exit-on-error',
    '--no-password',
  ];
  const child = spawn(pgToolPath(clientFolder, 'pg_restore'), args, {
    env: pgConnectionEnvironment(migratorUrl),
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let errorOutput = '';
  child.stderr.on('data', (part: Buffer) => {
    errorOutput += part.toString();
  });
  child.stdin.end(dump);
  const code = await new Promise<number | null>((done, fail) => {
    child.once('error', fail);
    child.once('close', done);
  });
  expect({ code, errorOutput }).toEqual({ code: 0, errorOutput: '' });
}

async function firstAttachmentKey(url: string): Promise<string> {
  const client = connect(url);
  try {
    const { rows } = await client.query<{ file_key: string }>('SELECT file_key FROM attachments');
    return rows[0]!.file_key;
  } finally {
    await client.end();
  }
}
