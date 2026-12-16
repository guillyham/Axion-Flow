// Configurações › Backup over HTTP: the routes of routes/backups.ts. Administrators only (everyone
// else 404, even with a body that would not validate); a destination's secret is stored encrypted
// and never sent back; Testar conexão goes to the fake S3 and SFTP servers of this process;
// the download streams a real file written into a temporary backups folder.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import {
  attachments,
  backupCopies,
  backupDestinations,
  backupRuns,
  companyBackupSettings,
  events,
  tasks,
  type Db,
} from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { writeBackupFile } from '../backups/backup-file.js';
import { ensureInstallationId, INSTALLATION_ID_FILE } from '../backups/installation-id.js';
import { createInitialAdmin, INITIAL_ADMIN_PASSWORD } from '../initial-admin.js';
import { decryptSecret, encryptSecret, secretContext } from '../secrets.js';
import {
  insertFinishedBackup,
  KEY_A,
  OTHER_SERVER_ID,
  TEST_SECRETS_KEY,
} from '../test/backup-fixtures.js';
import { startFakeS3Server, type FakeS3Server } from '../test/fake-s3-server.js';
import {
  generateTestKeyPair,
  startFakeSftpServer,
  type FakeSftpServer,
} from '../test/fake-sftp-server.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

// Obviously fake: the fake servers of this process are the only ones that ever see them.
const S3_SECRET = 'not-a-real-secret-access-key';
const SFTP_PASSWORD = 'not-a-real-sftp-password';

const folder = useTempDir('backups-route', { per: 'file' });
const sftpRoot = useTempDir('backups-route-sftp', { per: 'file' });

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let memberCookie: string;
let s3: FakeS3Server;
let sftp: FakeSftpServer;

type Reply = { status: number; body: any; raw: string; headers: Record<string, any> };

async function call(
  cookie: string | null,
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: cookie === null ? {} : { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const isJson = String(res.headers['content-type'] ?? '').includes('json');
  return {
    status: res.statusCode,
    body: isJson && res.body !== '' ? res.json() : null,
    raw: res.body,
    headers: res.headers,
  };
}

const s3Body = (overrides: Record<string, unknown> = {}) => ({
  kind: 's3',
  name: 'Bucket do escritório',
  isEnabled: true,
  secret: S3_SECRET,
  s3Endpoint: s3.endpoint,
  s3Region: 'us-east-1',
  s3Bucket: 'backups',
  s3Prefix: 'axion',
  s3AccessKeyId: 'AKIAFAKEFAKEFAKE',
  ...overrides,
});

const sftpBody = (overrides: Record<string, unknown> = {}) => ({
  kind: 'sftp',
  name: 'Servidor SFTP',
  isEnabled: true,
  secret: SFTP_PASSWORD,
  sftpHost: '127.0.0.1',
  sftpPort: sftp.port,
  sftpUsername: 'backup-test-user',
  sftpFolder: null,
  sftpAuthentication: 'password',
  ...overrides,
});

const settingsBody = (overrides: Record<string, unknown> = {}) => ({
  isEnabled: true,
  scheduleWeekDays: ['monday', 'friday'],
  scheduleTimeOfDay: '03:15',
  keepBackupCount: 7,
  includesDatabase: true,
  includesFiles: false,
  publicKey: KEY_A,
  ...overrides,
});

/** A kept backup of the company whose file really is in the folder. */
async function keptBackup(
  content: Buffer,
  at = new Date(),
): Promise<{ id: string; fileName: string }> {
  const run = await insertFinishedBackup(db, admin.companyId, at);
  await db.update(backupRuns).set({ sizeBytes: content.length }).where(eq(backupRuns.id, run.id));
  await mkdir(folder.path, { recursive: true });
  await writeFile(join(folder.path, run.fileName!), content);
  return { id: run.id, fileName: run.fileName! };
}

beforeAll(async () => {
  t = await buildTestApp({ backupsDir: folder.path });
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  adminCookie = await loginAs(app, admin);
  memberCookie = await loginAs(app, seeded.member);
  s3 = await startFakeS3Server({ buckets: ['backups'], accessKeyId: 'AKIAFAKEFAKEFAKE' });
  sftp = await startFakeSftpServer({
    root: sftpRoot.path,
    username: 'backup-test-user',
    password: SFTP_PASSWORD,
  });
});

// Every test starts from a company with no backups set up, whatever ran before it.
beforeEach(async () => {
  await db.delete(backupCopies);
  await db.delete(backupRuns).where(eq(backupRuns.companyId, admin.companyId));
  await db.delete(backupDestinations).where(eq(backupDestinations.companyId, admin.companyId));
  await db
    .delete(companyBackupSettings)
    .where(eq(companyBackupSettings.companyId, admin.companyId));
});

afterAll(async () => {
  await s3?.close();
  await sftp?.close();
  await t.close();
});

describe('who may use it', () => {
  const routes: Array<[Parameters<typeof call>[1], string, unknown?]> = [
    ['GET', '/company/backups'],
    ['PUT', '/company/backups/settings', {}],
    ['POST', '/company/backups/destinations', {}],
    ['PUT', '/company/backups/destinations/ABC', {}],
    ['DELETE', '/company/backups/destinations/ABC'],
    ['POST', '/company/backups/destinations/test', {}],
    ['POST', '/company/backups/runs'],
    ['GET', '/company/backups/runs/ABC/download'],
    ['DELETE', '/company/backups/runs/ABC'],
    ['POST', '/company/backups/installation'],
  ];

  test.each(routes)('%s %s: 401 without a login, 404 for a Membro', async (method, path, body) => {
    expect((await call(null, method, path, body)).status).toBe(401);
    // A body that would not even validate still gets 404: who asks comes first.
    expect((await call(memberCookie, method, path, body)).status).toBe(404);
  });
});

/** Saves the schedule and key, as the tab's Salvar does. */
async function saveSettings(overrides: Record<string, unknown> = {}): Promise<Reply> {
  const res = await call(adminCookie, 'PUT', '/company/backups/settings', settingsBody(overrides));
  expect(res.status, res.raw).toBe(200);
  return res;
}

/** Saves a destination as the tab does, and gives the id. */
async function createDestination(body: Record<string, unknown>): Promise<Reply & { id: string }> {
  const res = await call(adminCookie, 'POST', '/company/backups/destinations', body);
  expect(res.status, res.raw).toBe(201);
  return { ...res, id: res.body.id };
}

async function rowOf(id: string) {
  const [row] = await db.select().from(backupDestinations).where(eq(backupDestinations.id, id));
  return row!;
}

const plainSecretOf = (row: { id: string; secretEncrypted: string | null }) =>
  decryptSecret(
    row.secretEncrypted!,
    TEST_SECRETS_KEY,
    secretContext.backupDestinationSecret(row.id),
  );

const testUrl = '/company/backups/destinations/test';

describe('the overview', () => {
  test('before anything is saved: defaults, no backups, no volume', async () => {
    const res = await call(adminCookie, 'GET', '/company/backups');

    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ isSaved: false, isEnabled: false });
    expect(res.body).toMatchObject({ destinations: [], runs: [], lastRun: null });
  });

  test('the settings are saved, with the time as HH:MM', async () => {
    const res = await saveSettings();

    expect(res.body).toMatchObject({
      isSaved: true,
      isEnabled: true,
      scheduleWeekDays: ['monday', 'friday'],
      scheduleTimeOfDay: '03:15',
      keepBackupCount: 7,
      includesFiles: false,
      publicKey: KEY_A,
    });
    expect((await call(adminCookie, 'GET', '/company/backups')).body.settings).toEqual(res.body);
  });

  test('a rejected body answers 400', async () => {
    const res = await call(
      adminCookie,
      'PUT',
      '/company/backups/settings',
      settingsBody({ keepBackupCount: 0 }),
    );
    expect(res.status).toBe(400);
  });

  test('the volume: kept backups add up, free space is read from the folder', async () => {
    // Their size is the recorded one, the file's.
    await keptBackup(randomBytes(1000), new Date(Date.now() - 86_400_000));
    await keptBackup(randomBytes(500));

    const res = await call(adminCookie, 'GET', '/company/backups');

    expect(res.body.runs).toHaveLength(2);
    expect(res.body.serverSpace.usedBytes).toBe(1500);
    expect(res.body.serverSpace.freeBytes).toBeGreaterThan(0);
  });
});

// Owner, 2026-12-16: a backup of nine minutes with nothing moving looked stuck. The real writer makes
// the file here, held halfway through each part.
describe('how far the backup being made has got', () => {
  const MB = 1024 * 1024;
  const manifest = {
    appVersion: 'test',
    lastMigration: null,
    postgresServerVersion: null,
    pgDumpVersion: null,
    createdAt: '2026-12-16T12:00:00.000Z',
  };
  const progressNow = async () =>
    (await call(adminCookie, 'GET', '/company/backups')).body.progress;
  const addRun = (values: Partial<typeof backupRuns.$inferInsert>) =>
    db.insert(backupRuns).values({
      companyId: admin.companyId,
      trigger: 'manual',
      status: 'running',
      startedAt: new Date(),
      leaseUntil: new Date(Date.now() + 600_000),
      includesDatabase: true,
      includesFiles: true,
      publicKey: KEY_A,
      ...values,
    });

  /** A backup whose parts are written as the test sends them. */
  function startBackup(fileName: string) {
    const database = new PassThrough();
    const files = new PassThrough();
    const done = writeBackupFile({
      folder: folder.path,
      fileName,
      publicKey: KEY_A,
      parts: { database: () => database, files: () => files },
      manifest,
      signal: new AbortController().signal,
    });
    return { database, files, done };
  }

  async function attachmentsOf(...files: { fileKey: string; sizeBytes: number }[]) {
    const projectId = await createTestProject(db, admin, 'Anexos do backup');
    const board = await call(adminCookie, 'POST', '/boards', { name: 'Anexos do backup' });
    const task = await call(adminCookie, 'POST', '/tasks', {
      boardId: board.body.id,
      projectId,
      title: 'Com anexos',
    });
    const [row] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, admin.companyId), eq(tasks.number, task.body.number)));
    await db.insert(attachments).values(
      files.map((file, index) => ({
        ...file,
        companyId: admin.companyId,
        taskId: row!.id,
        fileName: `anexo-${index}.bin`,
        contentType: 'application/octet-stream',
        uploadedBy: admin.id,
      })),
    );
  }

  test('no backup running: none', async () => {
    await keptBackup(randomBytes(1000));

    expect(await progressNow()).toBeNull();
  });

  test('each step in turn, the database by the last backup and the files by the attachments', async () => {
    // Two attachments share a file, which is in the backup once.
    await attachmentsOf(
      { fileKey: '01JZZZZZZZZZZZZZZZZZZZZZZA', sizeBytes: 4 * MB },
      { fileKey: '01JZZZZZZZZZZZZZZZZZZZZZZA', sizeBytes: 4 * MB },
    );
    const last = startBackup('axion-flow-backup-2026-12-15-0230.tar');
    last.database.end(randomBytes(2 * MB));
    last.files.end(randomBytes(4 * MB));
    const lastFile = await last.done;
    await addRun({
      status: 'succeeded',
      finishedAt: new Date(),
      leaseUntil: null,
      fileName: 'axion-flow-backup-2026-12-15-0230.tar',
      createdAt: new Date(Date.now() - 60_000),
      ...lastFile,
    });
    await addRun({});
    expect(await progressNow()).toMatchObject({ stage: 'database', writtenBytes: 0, percent: 0 });

    const going = startBackup('axion-flow-backup-2026-12-16-0230.tar');
    going.database.write(randomBytes(MB));
    await vi.waitFor(async () =>
      expect((await progressNow()).writtenBytes).toBeGreaterThan(0.9 * MB),
    );
    const inDatabase = await progressNow();
    expect(inDatabase).toMatchObject({ stage: 'database', stageNumber: 1, stageCount: 3 });
    expect(inDatabase.expectedBytes / MB).toBeCloseTo(2, 2);

    going.database.end(randomBytes(MB));
    going.files.write(randomBytes(3 * MB));
    await vi.waitFor(async () =>
      expect((await progressNow()).writtenBytes).toBeGreaterThan(2.9 * MB),
    );
    const inFiles = await progressNow();
    expect(inFiles).toMatchObject({ stage: 'files', stageNumber: 2, expectedBytes: 4 * MB });
    expect(inFiles.percent).toBeGreaterThan(inDatabase.percent);
    expect(inFiles.percent).toBeLessThan(90);

    going.files.end(randomBytes(MB));
    await going.done;
  });

  test('the first backup has no percentage until its database is written', async () => {
    await addRun({});
    const first = startBackup('axion-flow-backup-2026-12-16-0300.tar');
    first.database.write(randomBytes(MB));
    await vi.waitFor(async () =>
      expect((await progressNow()).writtenBytes).toBeGreaterThan(0.9 * MB),
    );
    expect(await progressNow()).toMatchObject({ expectedBytes: null, percent: null });

    first.database.end();
    first.files.write(randomBytes(MB));
    await vi.waitFor(async () => expect((await progressNow()).stage).toBe('files'));
    expect((await progressNow()).percent).toBeGreaterThan(0);

    first.files.end();
    await first.done;
  });
});

describe('destinations', () => {
  test('create: the answer and every read say hasSecret, never the secret or its ciphertext', async () => {
    const res = await call(adminCookie, 'POST', '/company/backups/destinations', s3Body());

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: 's3', hasSecret: true, s3Bucket: 'backups' });
    const row = await rowOf(res.body.id);
    const ciphertext = row.secretEncrypted!;
    expect(plainSecretOf(row)).toBe(S3_SECRET);

    const overview = await call(adminCookie, 'GET', '/company/backups');
    for (const text of [res.raw, overview.raw]) {
      expect(text).not.toContain(S3_SECRET);
      expect(text).not.toContain(ciphertext);
      expect(text).not.toContain('secretEncrypted');
    }
    expect(overview.body.destinations).toHaveLength(1);

    const saved = await db
      .select()
      .from(events)
      .where(eq(events.entityId, admin.companyId))
      .orderBy(asc(events.seq));
    const event = saved.filter((e) => e.type === 'backup.destination_saved').at(-1)!;
    expect(JSON.stringify(event.payload)).not.toContain(S3_SECRET);
    expect(event.payload).toMatchObject({ isNew: true, secret: 'changed' });
  });

  test('a second destination of the same kind is refused', async () => {
    await createDestination(s3Body());
    const res = await call(adminCookie, 'POST', '/company/backups/destinations', s3Body());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('destination_exists');
  });

  test('update keeps the secret when none is sent', async () => {
    const { id } = await createDestination(s3Body());
    const { secret: _left, ...withoutSecret } = s3Body({ name: 'Outro nome' });

    const res = await call(
      adminCookie,
      'PUT',
      `/company/backups/destinations/${id}`,
      withoutSecret,
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, name: 'Outro nome', hasSecret: true });
    expect(plainSecretOf(await rowOf(id))).toBe(S3_SECRET);
  });

  test('update replaces the secret when one is sent, and removes it with null', async () => {
    const { id } = await createDestination(s3Body());

    const replaced = await call(
      adminCookie,
      'PUT',
      `/company/backups/destinations/${id}`,
      s3Body({ secret: 'another-fake-secret' }),
    );
    expect(replaced.status).toBe(200);
    expect(plainSecretOf(await rowOf(id))).toBe('another-fake-secret');
    expect(replaced.raw).not.toContain('another-fake-secret');

    const removed = await call(
      adminCookie,
      'PUT',
      `/company/backups/destinations/${id}`,
      s3Body({ secret: null }),
    );
    expect(removed.body.hasSecret).toBe(false);
    expect((await rowOf(id)).secretEncrypted).toBeNull();
  });

  test('update of an unknown id is 404', async () => {
    const res = await call(
      adminCookie,
      'PUT',
      '/company/backups/destinations/01NOSUCHDESTINATION',
      sftpBody(),
    );
    expect(res.status).toBe(404);
  });

  test('delete answers 204 and the destination is gone', async () => {
    const { id } = await createDestination(sftpBody());

    const res = await call(adminCookie, 'DELETE', `/company/backups/destinations/${id}`);

    expect(res.status).toBe(204);
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.destinations).toEqual([]);
    expect((await call(adminCookie, 'DELETE', `/company/backups/destinations/${id}`)).status).toBe(
      404,
    );
  });

  test('a server without RR_SECRETS_KEY refuses a secret with 503 secrets_key_missing', async () => {
    const keyless = await buildTestApp({ secretsKey: null });
    try {
      const seeded = await seedCompany(keyless.db);
      const cookie = await loginAs(keyless.app, seeded.admin);
      const res = await keyless.app.inject({
        method: 'POST',
        url: '/api/v1/company/backups/destinations',
        headers: { cookie },
        payload: s3Body(),
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('secrets_key_missing');
    } finally {
      await keyless.close();
    }
  });
});

describe('Testar conexão', () => {
  test('an unsaved S3 destination: ok, and the secret is not echoed', async () => {
    const res = await call(adminCookie, 'POST', testUrl, s3Body({ name: undefined }));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(res.raw).not.toContain(S3_SECRET);
  });

  test('a saved destination without a new secret uses the saved one', async () => {
    const { id } = await createDestination(sftpBody());
    const { secret: _left, ...withoutSecret } = sftpBody();

    const res = await call(adminCookie, 'POST', testUrl, { ...withoutSecret, id });

    // The saved password is right, so the login works; it answers the key to pin.
    expect(res.body).toEqual({ ok: true, hostKeySha256: sftp.hostKeySha256 });
  });

  test('a missing bucket answers 200 with ok false and the code', async () => {
    const res = await call(adminCookie, 'POST', testUrl, s3Body({ s3Bucket: 'nope' }));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, code: 'bucket_not_found' });
  });

  test('moving the S3 endpoint while keeping the saved secret needs the secret typed again', async () => {
    const { id } = await createDestination(s3Body());
    const { secret: _left, ...withoutSecret } = s3Body({ s3Endpoint: 'http://127.0.0.1:9' });

    const res = await call(adminCookie, 'POST', testUrl, { ...withoutSecret, id });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('secret_required');
  });

  test.each([
    ['host', { sftpHost: 'localhost' }],
    ['port', { sftpPort: 2222 }],
    ['username', { sftpUsername: 'someone-else' }],
    ['method', { sftpAuthentication: 'private_key' }],
  ])(
    'moving the SFTP %s while keeping the saved secret needs it typed again',
    async (_what, change) => {
      const { id } = await createDestination(sftpBody());
      const { secret: _left, ...withoutSecret } = sftpBody(change);

      const res = await call(adminCookie, 'POST', testUrl, { ...withoutSecret, id });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('secret_required');
    },
  );

  test('a saved private key is never sent as a password: the method change is refused', async () => {
    const { privateKey } = generateTestKeyPair();
    const { id } = await createDestination(
      sftpBody({ sftpAuthentication: 'private_key', secret: privateKey }),
    );
    const { secret: _left, ...asPassword } = sftpBody({ sftpAuthentication: 'password' });

    const res = await call(adminCookie, 'POST', testUrl, { ...asPassword, id });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('secret_required');
  });

  test('with the saved secret, a body pin of null falls back to the saved pin (R20)', async () => {
    const wrong = `SHA256:${'A'.repeat(43)}`;
    const { id } = await createDestination(sftpBody({ sftpHostKeySha256: wrong }));
    const { secret: _left, ...withoutSecret } = sftpBody({ sftpHostKeySha256: null });

    const res = await call(adminCookie, 'POST', testUrl, { ...withoutSecret, id });

    // The saved password was not sent to an unchecked server: the pinned key did not match.
    expect(res.body).toEqual({
      ok: false,
      code: 'host_key_changed',
      hostKeySha256: sftp.hostKeySha256,
    });
  });

  test('an unreadable saved secret answers secret_unreadable', async () => {
    const { id } = await createDestination(sftpBody());
    // Encrypted for another destination: it cannot be opened for this one.
    const foreign = encryptSecret(
      SFTP_PASSWORD,
      TEST_SECRETS_KEY,
      secretContext.backupDestinationSecret('01OTHERDESTINATION'),
    );
    await db
      .update(backupDestinations)
      .set({ secretEncrypted: foreign })
      .where(eq(backupDestinations.id, id));
    const { secret: _left, ...withoutSecret } = sftpBody();

    const res = await call(adminCookie, 'POST', testUrl, { ...withoutSecret, id });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, code: 'secret_unreadable' });
  });

  test('an id of another company or an unknown one is 404', async () => {
    const res = await call(adminCookie, 'POST', testUrl, {
      ...sftpBody(),
      id: '01NOSUCHDESTINATION',
    });
    expect(res.status).toBe(404);
  });

  test('an SFTP server answers its key to pin', async () => {
    const res = await call(adminCookie, 'POST', testUrl, sftpBody());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, hostKeySha256: sftp.hostKeySha256 });
    expect(res.raw).not.toContain(SFTP_PASSWORD);
  });

  test('a pinned key that changed answers host_key_changed with the new one', async () => {
    const wrong = `SHA256:${'A'.repeat(43)}`;
    const res = await call(adminCookie, 'POST', testUrl, sftpBody({ sftpHostKeySha256: wrong }));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      code: 'host_key_changed',
      hostKeySha256: sftp.hostKeySha256,
    });
  });

  test('a wrong password answers authentication_failed', async () => {
    const res = await call(adminCookie, 'POST', testUrl, sftpBody({ secret: 'wrong' }));
    expect(res.body).toEqual({ ok: false, code: 'authentication_failed' });
  });

  test('an address the app never allows answers address_not_allowed', async () => {
    const res = await call(adminCookie, 'POST', testUrl, sftpBody({ sftpHost: '169.254.169.254' }));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, code: 'address_not_allowed' });
  });
});

describe('Fazer backup agora', () => {
  test('answers 202 with the queued run; asking again returns the same one', async () => {
    await saveSettings();

    const first = await call(adminCookie, 'POST', '/company/backups/runs');
    const second = await call(adminCookie, 'POST', '/company/backups/runs');

    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({
      status: 'queued',
      trigger: 'manual',
      requestedById: admin.id,
    });
    expect(second.body.id).toBe(first.body.id);
  });

  test('without a saved key: 422 public_key_required', async () => {
    const res = await call(adminCookie, 'POST', '/company/backups/runs');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('public_key_required');
  });
});

describe('download and delete', () => {
  test('streams the bytes with the tar headers, and records backup.downloaded', async () => {
    const content = randomBytes(300_000);
    const { id, fileName } = await keptBackup(content);

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/company/backups/runs/${id}/download`,
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/x-tar');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${fileName}"`);
    expect(res.headers['content-length']).toBe(String(content.length));
    // Regression (Task 11): the whole company's data, kept by no browser or proxy cache.
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.rawPayload.equals(content)).toBe(true);
    const logged = await db.select().from(events).where(eq(events.entityId, id));
    expect(logged.map((e) => e.type)).toContain('backup.downloaded');
  });

  test('404 for an unknown run, a failed run, a deleted run, a missing file, a path as name and a link', async () => {
    const missingFile = await insertFinishedBackup(
      db,
      admin.companyId,
      new Date(Date.now() - 86_400_000),
    );
    const failed = await insertFinishedBackup(db, admin.companyId, new Date());
    await db
      .update(backupRuns)
      .set({
        status: 'failed',
        errorCode: 'unexpected',
        fileName: null,
        sizeBytes: null,
        sha256: null,
      })
      .where(eq(backupRuns.id, failed.id));
    const kept = await keptBackup(Buffer.from('x'));
    expect((await call(adminCookie, 'DELETE', `/company/backups/runs/${kept.id}`)).status).toBe(
      204,
    );
    const traversal = await insertFinishedBackup(
      db,
      admin.companyId,
      new Date(Date.now() - 2 * 86_400_000),
    );
    await db
      .update(backupRuns)
      .set({ fileName: 'inner/outside.tar' })
      .where(eq(backupRuns.id, traversal.id));
    await mkdir(join(folder.path, 'inner'), { recursive: true });
    await writeFile(join(folder.path, 'inner', 'outside.tar'), 'secret');
    // A link in the folder, to a real file: not a backup file.
    const linked = await insertFinishedBackup(
      db,
      admin.companyId,
      new Date(Date.now() - 3 * 86_400_000),
    );
    await writeFile(join(folder.path, 'target.bin'), 'secret');
    const linkMade = await symlink(
      join(folder.path, 'target.bin'),
      join(folder.path, linked.fileName!),
    )
      .then(() => true)
      .catch(() => false); // Windows may refuse links without privileges.

    // A file of that name that is not the backup's size: another server's file, not this backup.
    const otherSize = await keptBackup(
      Buffer.from('this backup'),
      new Date(Date.now() - 4 * 86_400_000),
    );
    await writeFile(join(folder.path, otherSize.fileName), 'another file of that name');

    const ids = ['01NOSUCHRUN', missingFile.id, failed.id, kept.id, traversal.id, otherSize.id];
    if (linkMade) ids.push(linked.id);
    for (const id of ids) {
      const res = await call(adminCookie, 'GET', `/company/backups/runs/${id}/download`);
      expect(res.status, id).toBe(404);
    }
    const [stillThere] = await db.select().from(backupRuns).where(eq(backupRuns.id, kept.id));
    expect(stillThere!.deletedAt).not.toBeNull();
    expect((await stat(join(folder.path, 'inner', 'outside.tar'))).size).toBe(6);
    for (const id of ids) {
      const logged = await db.select().from(events).where(eq(events.entityId, id));
      expect(logged.map((e) => e.type)).not.toContain('backup.downloaded');
    }
  });

  test('delete: 204, the run leaves the list, the file stays for the worker to remove', async () => {
    const { id, fileName } = await keptBackup(Buffer.from('bytes'));

    const res = await call(adminCookie, 'DELETE', `/company/backups/runs/${id}`);

    expect(res.status).toBe(204);
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.runs.map((r: any) => r.id)).not.toContain(id);
    expect(await readFile(join(folder.path, fileName), 'utf8')).toBe('bytes');
    expect((await call(adminCookie, 'DELETE', `/company/backups/runs/${id}`)).status).toBe(404);
  });
});

describe('/auth/me', () => {
  test('an administrator of a company with no backups set up sees not_configured', async () => {
    expect((await call(adminCookie, 'GET', '/auth/me')).body.backupProblem).toBe('not_configured');
  });

  test('a Membro sees null', async () => {
    expect((await call(memberCookie, 'GET', '/auth/me')).body.backupProblem).toBeNull();
  });

  test('configured, with a recent good backup: null exactly', async () => {
    await saveSettings();
    await insertFinishedBackup(db, admin.companyId, new Date());

    expect((await call(adminCookie, 'GET', '/auth/me')).body.backupProblem).toBeNull();
  });

  test('configured, with a failed last backup: failed', async () => {
    await saveSettings();
    const run = await insertFinishedBackup(db, admin.companyId, new Date());
    await db
      .update(backupRuns)
      .set({
        status: 'failed',
        errorCode: 'dump_failed',
        fileName: null,
        sizeBytes: null,
        sha256: null,
      })
      .where(eq(backupRuns.id, run.id));

    expect((await call(adminCookie, 'GET', '/auth/me')).body.backupProblem).toBe('failed');
  });
});

describe('a database restored or copied from another server (ruling R21)', () => {
  let serverId: string;

  beforeEach(async () => {
    serverId = await ensureInstallationId(folder.path);
  });

  async function settingsInstallationId() {
    const [row] = await db
      .select({ installationId: companyBackupSettings.installationId })
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, admin.companyId));
    return row?.installationId ?? null;
  }

  /** The settings as a restore brings them: switched on, recorded for the other server. */
  async function restoredSettings() {
    await saveSettings();
    await db
      .update(companyBackupSettings)
      .set({ installationId: OTHER_SERVER_ID })
      .where(eq(companyBackupSettings.companyId, admin.companyId));
  }

  test('switching backups on records this server’s backups folder', async () => {
    await saveSettings();

    expect(await settingsInstallationId()).toBe(serverId);
  });

  test('paused: the tab and the "!" say so, and Fazer backup agora is refused', async () => {
    await restoredSettings();

    const overview = await call(adminCookie, 'GET', '/company/backups');
    const me = await call(adminCookie, 'GET', '/auth/me');
    const press = await call(adminCookie, 'POST', '/company/backups/runs');

    expect(overview.body.isRestoredCopy).toBe(true);
    expect(me.body.backupProblem).toBe('restored_copy');
    expect(press.status).toBe(409);
    expect(press.body.error.code).toBe('backups_paused');
    // Saving the settings again does not turn them on here.
    await saveSettings({ keepBackupCount: 3 });
    expect(await settingsInstallationId()).toBe(OTHER_SERVER_ID);
  });

  test('Ativar backups neste servidor keeps the backups whose file is in this folder', async () => {
    await restoredSettings();
    const here = await keptBackup(Buffer.from('this server'));
    const elsewhere = await insertFinishedBackup(
      db,
      admin.companyId,
      new Date(Date.now() - 86_400_000),
    );

    const res = await call(adminCookie, 'POST', '/company/backups/installation');

    expect(res.status, res.raw).toBe(200);
    expect(res.body).toEqual({ runsNotOnThisServer: 1, runsInterrupted: 0 });
    expect(await settingsInstallationId()).toBe(serverId);
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.isRestoredCopy).toBe(false);
    expect(overview.body.runs.map((run: { id: string }) => run.id)).toEqual([here.id]);
    expect(overview.body.runs.map((run: { id: string }) => run.id)).not.toContain(elsewhere.id);
    expect((await call(adminCookie, 'GET', '/auth/me')).body.backupProblem).toBeNull();
    expect((await call(adminCookie, 'POST', '/company/backups/runs')).status).toBe(202);
  });

  test('a file here is the backup’s only with its size: not another size, a folder or a link', async () => {
    await restoredSettings();
    const otherSize = await keptBackup(
      Buffer.from('the first server wrote this'),
      new Date(Date.now() - 2 * 86_400_000),
    );
    await writeFile(join(folder.path, otherSize.fileName), 'this server wrote another');
    const folderNamed = await insertFinishedBackup(
      db,
      admin.companyId,
      new Date(Date.now() - 86_400_000),
    );
    // The folder holds what earlier tests left: this name is a folder here, nothing else.
    await rm(join(folder.path, folderNamed.fileName!), { recursive: true, force: true });
    await mkdir(join(folder.path, folderNamed.fileName!));
    const same = await keptBackup(Buffer.from('the same file'));

    const res = await call(adminCookie, 'POST', '/company/backups/installation');

    expect(res.status, res.raw).toBe(200);
    expect(res.body).toEqual({ runsNotOnThisServer: 2, runsInterrupted: 0 });
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.runs.map((run: { id: string }) => run.id)).toEqual([same.id]);
  });

  test('before the worker made the folder’s id there is nothing to turn on: 409', async () => {
    await restoredSettings();
    await rm(join(folder.path, INSTALLATION_ID_FILE));

    const res = await call(adminCookie, 'POST', '/company/backups/installation');

    expect(res.status).toBe(409);
    expect(await settingsInstallationId()).toBe(OTHER_SERVER_ID);
  });
});

describe('who else is refused: a bot, an API token, a service token, the setup account', () => {
  let personalToken: string;
  let serviceToken: string;
  let botHeaders: Record<string, string>;
  let fileId: string;

  beforeEach(async () => {
    await saveSettings();
    fileId = (await keptBackup(Buffer.from('dump'))).id;
    const personal = await call(adminCookie, 'POST', '/api-tokens', {
      kind: 'personal',
      name: 'Integração',
      scopes: ['read:all', 'write:all'],
    });
    expect(personal.status, personal.raw).toBe(201);
    personalToken = personal.body.token;
    const service = await call(adminCookie, 'POST', '/api-tokens', {
      kind: 'service',
      name: 'Servico',
      scopes: ['read:all', 'write:all'],
    });
    expect(service.status, service.raw).toBe(201);
    serviceToken = service.body.token;
    const bot = await call(adminCookie, 'POST', '/integrations/bots', { name: 'Robô de teste' });
    expect(bot.status, bot.raw).toBe(201);
    botHeaders = {
      'app-key': bot.body.credentials.appKey,
      'user-token': bot.body.credentials.userToken,
    };
  });

  /** What an actor gets for the three routes that matter, as `[status, code, body leaks]`. */
  async function triedBy(headers: Record<string, string>) {
    const attempts = [
      ['GET', '/company/backups', undefined],
      ['GET', `/company/backups/runs/${fileId}/download`, undefined],
      ['PUT', '/company/backups/settings', settingsBody({ publicKey: null, isEnabled: false })],
    ] as const;
    const answers = [];
    for (const [method, url, payload] of attempts) {
      const res = await app.inject({
        method,
        url: `/api/v1${url}`,
        headers,
        ...(payload === undefined ? {} : { payload }),
      });
      answers.push({ status: res.statusCode, code: res.json().error?.code, raw: res.body });
    }
    return answers;
  }

  // The house answer for anything that is not a browser session on a browser-only route is
  // 403 session_required (as imports and API tokens); it comes before the 404 an administrator
  // check would give, and carries no data.
  test.each([
    ['a bot pair', () => botHeaders],
    ['a personal API token with write scope', () => ({ authorization: `Bearer ${personalToken}` })],
    ['a service token', () => ({ authorization: `Bearer ${serviceToken}` })],
  ])('%s is refused on overview, download and PUT settings', async (_name, headers) => {
    for (const answer of await triedBy(headers())) {
      expect(answer.status, answer.raw).toBe(403);
      expect(answer.code).toBe('session_required');
      expect(answer.raw).not.toContain(KEY_A);
      expect(answer.raw).not.toContain('settings');
    }
    // Nothing changed: the key saved is still the one from the administrator.
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.settings.publicKey).toBe(KEY_A);
  });

  test('every backup route refuses a bot pair', async () => {
    const routes: Array<[Parameters<typeof call>[1], string, unknown?]> = [
      ['POST', '/company/backups/destinations', s3Body()],
      ['POST', testUrl, sftpBody()],
      ['PUT', '/company/backups/destinations/ABC', s3Body()],
      ['DELETE', '/company/backups/destinations/ABC'],
      ['POST', '/company/backups/runs'],
      ['DELETE', `/company/backups/runs/${fileId}`],
      ['POST', '/company/backups/installation'],
    ];
    for (const [method, url, payload] of routes) {
      const res = await app.inject({
        method,
        url: `/api/v1${url}`,
        headers: botHeaders,
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.runs).toHaveLength(1);
  });
});

describe('the setup account', () => {
  test('gets 403 on a backup route, like on everything but people', async () => {
    const own = await createTestDb();
    const solo = await buildTestApp({ db: own.db });
    try {
      await createInitialAdmin(own.db, { company: 'Minha empresa', timezone: 'UTC' });
      const cookie = await loginAs(solo.app, {
        username: 'admin',
        password: INITIAL_ADMIN_PASSWORD,
      });
      for (const [method, url] of [
        ['GET', '/company/backups'],
        ['PUT', '/company/backups/settings'],
        ['GET', '/company/backups/runs/ABC/download'],
      ] as const) {
        const res = await solo.app.inject({
          method,
          url: `/api/v1${url}`,
          headers: { cookie },
          ...(method === 'PUT' ? { payload: settingsBody() } : {}),
        });
        expect(res.statusCode, url).toBe(403);
      }
    } finally {
      await solo.close();
      await own.drop();
    }
  });
});
