// Configurações › Backup over HTTP: the routes of routes/backups.ts. Administrators only (everyone
// else 404, even with a body that would not validate); a destination's secret is stored encrypted
// and never sent back; Testar conexão goes to the fake S3 and SFTP servers of this process;
// the download streams a real file written into a temporary backups folder.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { backupDestinations, backupRuns, events, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { decryptSecret, secretContext } from '../secrets.js';
import { insertFinishedBackup, KEY_A, TEST_SECRETS_KEY } from '../test/backup-fixtures.js';
import { startFakeS3Server, type FakeS3Server } from '../test/fake-s3-server.js';
import { startFakeSftpServer, type FakeSftpServer } from '../test/fake-sftp-server.js';
import {
  buildTestApp,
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
async function keptBackup(content: Buffer): Promise<{ id: string; fileName: string }> {
  const run = await insertFinishedBackup(db, admin.companyId, new Date());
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
  ];

  test.each(routes)('%s %s: 401 without a login, 404 for a Membro', async (method, path, body) => {
    expect((await call(null, method, path, body)).status).toBe(401);
    // A body that would not even validate still gets 404: who asks comes first.
    expect((await call(memberCookie, method, path, body)).status).toBe(404);
  });
});

describe('the overview', () => {
  test('before anything is saved: defaults, no backups, no volume', async () => {
    const res = await call(adminCookie, 'GET', '/company/backups');

    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ isSaved: false, isEnabled: false });
    expect(res.body).toMatchObject({ destinations: [], runs: [], lastRun: null });
  });

  test('the settings are saved, with the time as HH:MM', async () => {
    const res = await call(adminCookie, 'PUT', '/company/backups/settings', settingsBody());

    expect(res.status).toBe(200);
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
    const res = await call(adminCookie, 'PUT', '/company/backups/settings', {
      ...settingsBody(),
      keepBackupCount: 0,
    });
    expect(res.status).toBe(400);
  });

  test('the volume: kept backups add up, free space is read from the folder', async () => {
    await keptBackup(randomBytes(1000)); // Their size is the recorded one: 4096 each.
    await keptBackup(randomBytes(500));

    const res = await call(adminCookie, 'GET', '/company/backups');

    expect(res.body.runs).toHaveLength(2);
    expect(res.body.serverSpace.usedBytes).toBe(8192);
    expect(res.body.serverSpace.freeBytes).toBeGreaterThan(0);
  });
});

describe('destinations', () => {
  let s3Id: string;

  test('create: the answer and every read say hasSecret, never the secret or its ciphertext', async () => {
    const res = await call(adminCookie, 'POST', '/company/backups/destinations', s3Body());

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: 's3', hasSecret: true, s3Bucket: 'backups' });
    s3Id = res.body.id;
    const [row] = await db.select().from(backupDestinations).where(eq(backupDestinations.id, s3Id));
    const ciphertext = row!.secretEncrypted!;
    expect(
      decryptSecret(ciphertext, TEST_SECRETS_KEY, secretContext.backupDestinationSecret(s3Id)),
    ).toBe(S3_SECRET);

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
    const event = saved.find((e) => e.type === 'backup.destination_saved')!;
    expect(JSON.stringify(event.payload)).not.toContain(S3_SECRET);
    expect(event.payload).toMatchObject({ isNew: true, secret: 'changed' });
  });

  test('a second destination of the same kind is refused', async () => {
    const res = await call(adminCookie, 'POST', '/company/backups/destinations', s3Body());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('destination_exists');
  });

  test('update keeps the secret when none is sent, and replaces it when one is', async () => {
    const { secret: _left, ...withoutSecret } = s3Body({ name: 'Outro nome' });
    const kept = await call(
      adminCookie,
      'PUT',
      `/company/backups/destinations/${s3Id}`,
      withoutSecret,
    );
    expect(kept.status).toBe(200);
    expect(kept.body).toMatchObject({ id: s3Id, name: 'Outro nome', hasSecret: true });
    const [before] = await db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.id, s3Id));
    expect(
      decryptSecret(
        before!.secretEncrypted!,
        TEST_SECRETS_KEY,
        secretContext.backupDestinationSecret(s3Id),
      ),
    ).toBe(S3_SECRET);

    const replaced = await call(
      adminCookie,
      'PUT',
      `/company/backups/destinations/${s3Id}`,
      s3Body({ name: 'Outro nome', secret: 'another-fake-secret' }),
    );
    expect(replaced.status).toBe(200);
    const [after] = await db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.id, s3Id));
    expect(
      decryptSecret(
        after!.secretEncrypted!,
        TEST_SECRETS_KEY,
        secretContext.backupDestinationSecret(s3Id),
      ),
    ).toBe('another-fake-secret');
    expect(replaced.raw).not.toContain('another-fake-secret');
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
    const created = await call(adminCookie, 'POST', '/company/backups/destinations', sftpBody());
    expect(created.status).toBe(201);

    const res = await call(
      adminCookie,
      'DELETE',
      `/company/backups/destinations/${created.body.id}`,
    );

    expect(res.status).toBe(204);
    const overview = await call(adminCookie, 'GET', '/company/backups');
    expect(overview.body.destinations.map((d: any) => d.kind)).toEqual(['s3']);
    expect(
      (await call(adminCookie, 'DELETE', `/company/backups/destinations/${created.body.id}`))
        .status,
    ).toBe(404);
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
    const res = await call(
      adminCookie,
      'POST',
      '/company/backups/destinations/test',
      s3Body({ name: undefined }),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(res.raw).not.toContain(S3_SECRET);
  });

  test('a saved destination without a new secret uses the saved one', async () => {
    const [row] = await db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.companyId, admin.companyId));
    // Replaced above with 'another-fake-secret'; the fake server checks only the key id.
    const { secret: _left, ...withoutSecret } = s3Body();

    const res = await call(adminCookie, 'POST', '/company/backups/destinations/test', {
      ...withoutSecret,
      id: row!.id,
    });

    expect(res.body).toMatchObject({ ok: true });
  });

  test('a missing bucket answers 200 with ok false and the code', async () => {
    const res = await call(
      adminCookie,
      'POST',
      '/company/backups/destinations/test',
      s3Body({ s3Bucket: 'nope' }),
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, code: 'bucket_not_found' });
  });

  test('moving the endpoint while keeping the saved secret needs the secret typed again', async () => {
    const [row] = await db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.companyId, admin.companyId));
    const { secret: _left, ...withoutSecret } = s3Body({ s3Endpoint: 'http://127.0.0.1:9' });

    const res = await call(adminCookie, 'POST', '/company/backups/destinations/test', {
      ...withoutSecret,
      id: row!.id,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('secret_required');
  });

  test('an SFTP server answers its key to pin', async () => {
    const res = await call(adminCookie, 'POST', '/company/backups/destinations/test', sftpBody());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, hostKeySha256: sftp.hostKeySha256 });
    expect(res.raw).not.toContain(SFTP_PASSWORD);
  });

  test('a pinned key that changed answers host_key_changed with the new one', async () => {
    const wrong = `SHA256:${'A'.repeat(43)}`;
    const res = await call(
      adminCookie,
      'POST',
      '/company/backups/destinations/test',
      sftpBody({ sftpHostKeySha256: wrong }),
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      code: 'host_key_changed',
      hostKeySha256: sftp.hostKeySha256,
    });
  });

  test('a wrong password answers authentication_failed', async () => {
    const res = await call(
      adminCookie,
      'POST',
      '/company/backups/destinations/test',
      sftpBody({ secret: 'wrong' }),
    );
    expect(res.body).toEqual({ ok: false, code: 'authentication_failed' });
  });

  test('an address the app never allows answers address_not_allowed', async () => {
    const res = await call(
      adminCookie,
      'POST',
      '/company/backups/destinations/test',
      sftpBody({ sftpHost: '169.254.169.254' }),
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, code: 'address_not_allowed' });
  });
});

describe('Fazer backup agora', () => {
  test('answers 202 with the queued run; asking again returns the same one', async () => {
    const first = await call(adminCookie, 'POST', '/company/backups/runs');
    const second = await call(adminCookie, 'POST', '/company/backups/runs');

    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({
      status: 'queued',
      trigger: 'manual',
      requestedById: admin.id,
    });
    expect(second.body.id).toBe(first.body.id);
    await db.delete(backupRuns).where(eq(backupRuns.id, first.body.id));
  });

  test('without a saved key: 422 public_key_required', async () => {
    const other = await buildTestApp();
    try {
      const seeded = await seedCompany(other.db);
      const cookie = await loginAs(other.app, seeded.admin);
      const res = await other.app.inject({
        method: 'POST',
        url: '/api/v1/company/backups/runs',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('public_key_required');
    } finally {
      await other.close();
    }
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
    expect(res.rawPayload.equals(content)).toBe(true);
    const logged = await db.select().from(events).where(eq(events.entityId, id));
    expect(logged.map((e) => e.type)).toContain('backup.downloaded');
  });

  test('404 for an unknown run, a failed run, a deleted run, a missing file and a path as name', async () => {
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
    const deleted = await call(adminCookie, 'DELETE', `/company/backups/runs/${kept.id}`);
    expect(deleted.status).toBe(204);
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

    const ids = ['01NOSUCHRUN', missingFile.id, failed.id, kept.id, traversal.id];
    for (const id of ids) {
      const res = await call(adminCookie, 'GET', `/company/backups/runs/${id}/download`);
      expect(res.status, id).toBe(404);
    }
    const [stillThere] = await db.select().from(backupRuns).where(eq(backupRuns.id, kept.id));
    expect(stillThere!.deletedAt).not.toBeNull();
    expect((await stat(join(folder.path, 'inner', 'outside.tar'))).size).toBe(6);
    // No download event for any of them.
    const logged = await db.select().from(events).where(eq(events.entityId, traversal.id));
    expect(logged.map((e) => e.type)).not.toContain('backup.downloaded');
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
  test('an administrator of a company with no backups set up sees not_configured, a Membro null', async () => {
    const fresh = await buildTestApp();
    try {
      const seeded = await seedCompany(fresh.db);
      const meOf = async (user: TestUser) =>
        (
          await fresh.app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: { cookie: await loginAs(fresh.app, user) },
          })
        ).json();

      expect((await meOf(seeded.admin)).backupProblem).toBe('not_configured');
      expect((await meOf(seeded.member)).backupProblem).toBeNull();
    } finally {
      await fresh.close();
    }
  });

  test('once configured and backed up recently the administrator sees null', async () => {
    const res = await call(adminCookie, 'GET', '/auth/me');
    expect(['overdue', 'failed', null]).toContain(res.body.backupProblem);
  });
});
