// Putting a backup's database and files in place of what is there, with PostgreSQL's real tools:
// the whole of it or nothing. Opt-in, as the backups' round trip (test/install-database.ts):
// RR_TEST_PG_CLIENT_BIN_DIR must have pg_dump, pg_restore and psql.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { createDb } from '@rr/db';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';
import { newId } from '@rr/shared';
import * as tar from 'tar-stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { pgDumpRunner } from '../backups/dump.js';
import {
  installForThisTest,
  query,
  restoreTools,
  rowCounts,
  schemaObjects,
  taskTitles,
  withATask,
  type Install,
} from '../test/install-database.js';
import { readGrants } from './database-grants.js';
import { replaceDatabase } from './replace-database.js';
import { filesNotIn, measureFiles, restoreFiles } from './restore-files.js';

const { binDir, skipReason } = await restoreTools();
const signal = new AbortController().signal;

/** The grants of everyone who is not the owner, as PostgreSQL stores them. */
const grantsOf = (install: Install) =>
  query(
    install.superuserUrl,
    `SELECT c.relname AS name, a.grantee::regrole::text AS grantee, a.privilege_type
       FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.relnamespace = 'public'::regnamespace AND a.grantee <> c.relowner
      UNION ALL
     SELECT c.relname || '.' || t.attname, a.grantee::regrole::text, a.privilege_type
       FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid, aclexplode(t.attacl) a
      WHERE c.relnamespace = 'public'::regnamespace
      UNION ALL
     SELECT p.proname, a.grantee::regrole::text, a.privilege_type
       FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.pronamespace = 'public'::regnamespace AND a.grantee <> p.proowner
      ORDER BY 1, 2, 3`,
  );

async function grantsSqlOf(install: Install): Promise<string> {
  const db = createDb(install.migratorUrl);
  try {
    return await readGrants(db);
  } finally {
    await db.$client.end();
  }
}

describe.skipIf(skipReason !== null)(
  `replacing the database${skipReason ? ` (skipped: ${skipReason})` : ''}`,
  () => {
    test('puts back every row, object and grant of the backup, and nothing made since', async () => {
      const install = await installForThisTest();
      const { addTask } = await withATask(install);
      const dump = await buffer(pgDumpRunner(binDir)(install.appUrl, signal));
      const rows = await rowCounts(install.superuserUrl);
      const objects = await schemaObjects(install.superuserUrl);
      const grants = await grantsOf(install);
      await addTask('Depois do backup');
      // A newer version's table, which the backup knows nothing of.
      await query(install.migratorUrl, 'CREATE TABLE added_later (id int); ');
      let transactionId = '';

      await replaceDatabase({
        dump: Readable.from([dump]),
        databaseUrl: install.migratorUrl,
        binDir,
        grantsSql: await grantsSqlOf(install),
        beforeCommit: async (id) => {
          transactionId = id;
          // Nobody sees any of it yet; the old tables are locked, so no reading them here.
        },
        signal,
      });

      expect(await taskTitles(install)).toEqual(['Antes do backup']);
      expect(await rowCounts(install.superuserUrl)).toEqual(rows);
      expect(await schemaObjects(install.superuserUrl)).toEqual(objects);
      expect(await grantsOf(install)).toEqual(grants);
      expect(grants.length).toBeGreaterThan(50);
      await expect(query(install.appUrl, 'DELETE FROM events')).rejects.toThrow(/permission/);
      const [status] = await query<{ status: string }>(
        install.migratorUrl,
        `SELECT pg_xact_status('${transactionId}'::xid8) AS status`,
      );
      expect(status).toEqual({ status: 'committed' });
    }, 180_000);

    test('anything that breaks on the way leaves everything as it was', async () => {
      const install = await installForThisTest();
      const { addTask } = await withATask(install);
      const dump = await buffer(pgDumpRunner(binDir)(install.appUrl, signal));
      await addTask('Depois do backup');
      const grantsSql = await grantsSqlOf(install);
      const rows = await rowCounts(install.superuserUrl);
      const grants = await grantsOf(install);
      const replace = (options: Partial<Parameters<typeof replaceDatabase>[0]>) =>
        replaceDatabase({
          dump: Readable.from([dump]),
          databaseUrl: install.migratorUrl,
          binDir,
          grantsSql,
          beforeCommit: async () => {},
          signal,
          ...options,
        });
      const half = dump.subarray(0, Math.floor(dump.length / 2));

      // Cut short.
      await expect(replace({ dump: Readable.from([half]) })).rejects.toThrow(/pg_restore/);
      // The part stops decrypting halfway.
      const breaking = Readable.from(
        (async function* () {
          yield half;
          throw new Error('does not decrypt');
        })(),
      );
      await expect(replace({ dump: breaking })).rejects.toThrow('does not decrypt');
      // The database refuses something.
      await expect(replace({ grantsSql: 'SELECT no_such_column;' })).rejects.toThrow(/no_such/);
      // The program stops in the last moment before the commit.
      const stopping = new AbortController();
      const stopped = replace({
        signal: stopping.signal,
        beforeCommit: async () => {
          stopping.abort();
          throw new Error('stopped');
        },
      });
      await expect(stopped).rejects.toThrow(/stopped|aborted/);

      expect(await taskTitles(install)).toEqual(['Antes do backup', 'Depois do backup']);
      expect(await rowCounts(install.superuserUrl)).toEqual(rows);
      expect(await grantsOf(install)).toEqual(grants);
    }, 180_000);
  },
);

describe('the uploaded files', () => {
  async function archiveOf(files: Record<string, Buffer>): Promise<Buffer> {
    const pack = tar.pack();
    for (const [name, content] of Object.entries(files)) pack.entry({ name }, content);
    pack.finalize();
    return gzipSync(await buffer(pack));
  }

  test('are added beside those here; a file already here is kept', async () => {
    const dir = await tempDirForThisTest('restore-files');
    const [here, added, unused] = [newId(), newId(), newId()] as [string, string, string];
    const bytes = randomBytes(300_000);
    await writeFile(join(dir, here), 'igual');
    await writeFile(join(dir, unused), 'sem uso');
    const archive = await archiveOf({ [here]: Buffer.from('igual'), [added]: bytes });

    expect(await measureFiles(Readable.from([archive]), dir)).toEqual({
      fileCount: 2,
      missingBytes: 300_000,
    });
    const result = await restoreFiles(Readable.from([archive]), dir);

    expect(result.added).toEqual([added]);
    expect(await readFile(join(dir, added))).toEqual(bytes);
    expect(await filesNotIn(dir, result.names)).toEqual([unused]);
  });

  test('a name that is no file key is refused, and what was added goes away', async () => {
    const dir = await tempDirForThisTest('restore-files');
    const filesDir = join(dir, 'files');
    await mkdir(filesDir);
    const archive = await archiveOf({
      [newId()]: Buffer.from('bom'),
      '../fora': Buffer.from('mau'),
    });

    await expect(restoreFiles(Readable.from([archive]), filesDir)).rejects.toMatchObject({
      code: 'damaged',
    });
    expect(await readdir(filesDir)).toEqual([]);
    expect(await readdir(dir)).toEqual(['files']);
  });

  test('an archive cut short is refused, and what was added goes away', async () => {
    const dir = await tempDirForThisTest('restore-files');
    const archive = await archiveOf({
      [newId()]: randomBytes(1000),
      [newId()]: randomBytes(90_000),
    });

    const cut = Readable.from([archive.subarray(0, 60_000)]);
    await expect(restoreFiles(cut, dir)).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});
