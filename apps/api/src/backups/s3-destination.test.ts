import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { BackupDestinationRow } from '../commands/backup-overview.js';
import { encryptSecret, secretContext } from '../secrets.js';
import {
  startFakeS3Server,
  type FakeS3Server,
  type FakeS3ServerOptions,
} from '../test/fake-s3-server.js';
import { testConfig } from '../test/helpers.js';
import { startSilentTcpServer } from '../test/silent-tcp-server.js';
import {
  clientForSettings,
  destinationClientFor,
  type S3DestinationSettings,
} from './destinations.js';
import { s3ObjectKey, s3PartSizeFor } from './s3-destination.js';

// Obviously fake test credentials; the fake server lives in this process.
const ACCESS_KEY_ID = 'FAKEACCESSKEYFORTESTS';
const SECRET_ACCESS_KEY = 'fake-secret-access-key-for-tests';
const BUCKET = 'backups-test';
const FILE_NAME = 'axion-flow-backup-2026-12-13-0230.tar';
const MiB = 1024 * 1024;

const localFiles = useTempDir('s3-destination-local');

const started: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => server.close()));
});

async function startServer(options: Partial<FakeS3ServerOptions> = {}): Promise<FakeS3Server> {
  const server = await startFakeS3Server({
    buckets: [BUCKET],
    accessKeyId: ACCESS_KEY_ID,
    ...options,
  });
  started.push(server);
  return server;
}

function settingsFor(
  server: { endpoint: string },
  overrides: Partial<S3DestinationSettings> = {},
): S3DestinationSettings {
  return {
    kind: 's3',
    s3Endpoint: server.endpoint,
    s3Region: 'us-east-1',
    s3Bucket: BUCKET,
    s3Prefix: 'axion-flow',
    s3AccessKeyId: ACCESS_KEY_ID,
    ...overrides,
  };
}

/** Compares by SHA-256: comparing megabytes byte by byte through `toEqual` takes seconds. */
function sha256Of(data: Buffer | undefined): string | undefined {
  return data && createHash('sha256').update(data).digest('hex');
}

async function backupFile(sizeBytes: number): Promise<{ path: string; sha256: string }> {
  const bytes = randomBytes(sizeBytes);
  const path = join(localFiles.path, FILE_NAME);
  await writeFile(path, bytes);
  return { path, sha256: sha256Of(bytes)! };
}

const deps = { config: testConfig };

describe('object keys and part sizes', () => {
  test('the key is the prefix and the file name, with one slash between them', () => {
    expect(s3ObjectKey('axion-flow', FILE_NAME)).toBe(`axion-flow/${FILE_NAME}`);
    expect(s3ObjectKey('/axion-flow/', FILE_NAME)).toBe(`axion-flow/${FILE_NAME}`);
    expect(s3ObjectKey('company//backups', FILE_NAME)).toBe(`company/backups/${FILE_NAME}`);
    expect(s3ObjectKey(null, FILE_NAME)).toBe(FILE_NAME);
    expect(s3ObjectKey('/', FILE_NAME)).toBe(FILE_NAME);
  });

  test('parts stay at 8 MiB until a file would need more than 9 000 of them', () => {
    expect(s3PartSizeFor(1_000)).toBe(8 * MiB);
    expect(s3PartSizeFor(9_000 * 8 * MiB)).toBe(8 * MiB);
    const huge = 200 * 1024 * MiB;
    expect(Math.ceil(huge / s3PartSizeFor(huge))).toBeLessThanOrEqual(9_000);
    expect(s3PartSizeFor(huge) % MiB).toBe(0);
  });
});

describe('upload', () => {
  test('a small backup lands under <prefix>/<fileName> with the same bytes', async () => {
    const server = await startServer();
    const file = await backupFile(200_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    const objects = server.objectsIn(BUCKET);
    expect([...objects.keys()]).toEqual([`axion-flow/${FILE_NAME}`]);
    expect(sha256Of(objects.get(`axion-flow/${FILE_NAME}`))).toBe(file.sha256);
  });

  test('a backup larger than one part goes up in parts and is whole at the end', async () => {
    const server = await startServer();
    const file = await backupFile(8 * MiB + 300_000);
    const client = clientForSettings(
      settingsFor(server, { s3Prefix: null }),
      SECRET_ACCESS_KEY,
      deps,
    );

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(sha256Of(server.objectsIn(BUCKET).get(FILE_NAME))).toBe(file.sha256);
    const partUploads = server.requests.filter((request) => request.query.includes('partNumber'));
    expect(partUploads).toHaveLength(2);
    expect(server.openUploadCount()).toBe(0);
  });

  test('a stop in the middle of a large upload leaves no unfinished upload behind', async () => {
    const controller = new AbortController();
    const server = await startServer({
      beforeUploadPart: async () => {
        controller.abort();
        await sleep(200);
      },
    });
    const file = await backupFile(8 * MiB + 300_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await expect(client.upload(file.path, FILE_NAME, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });

    await vi.waitFor(() => expect(server.openUploadCount()).toBe(0));
    expect(server.requests.some((request) => request.query.includes('uploads'))).toBe(true);
    expect(server.objectsIn(BUCKET).size).toBe(0);
  });

  test('a deadline in the middle of a large upload leaves no unfinished upload behind', async () => {
    const server = await startServer({ beforeUploadPart: () => sleep(1_000) });
    const file = await backupFile(8 * MiB + 300_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, {
      ...deps,
      deadlines: { uploadMs: 400 },
    });

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'timeout' });

    await vi.waitFor(() => expect(server.openUploadCount()).toBe(0), { timeout: 5_000 });
    expect(server.objectsIn(BUCKET).size).toBe(0);
  });

  test('an endpoint that is not an address is refused without repeating it', async () => {
    const client = clientForSettings(
      settingsFor({ endpoint: 'not a url with fake-login:fake-password' }),
      SECRET_ACCESS_KEY,
      deps,
    );

    const failure = await client
      .test(new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: 'unexpected' });
    expect(String((failure as Error).message)).not.toContain('fake-password');
    expect((failure as Error).cause).toBeUndefined();
  });

  test('a bucket that does not exist is bucket_not_found', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(
      settingsFor(server, { s3Bucket: 'no-such-bucket' }),
      SECRET_ACCESS_KEY,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'bucket_not_found' });
  });

  test('a wrong access key is authentication_failed', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(
      settingsFor(server, { s3AccessKeyId: 'FAKEWRONGACCESSKEY' }),
      SECRET_ACCESS_KEY,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'authentication_failed' });
  });

  test('a key that may not write is write_refused', async () => {
    const server = await startServer({ isReadOnly: true });
    const file = await backupFile(1_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'write_refused' });
  });

  test('no saved secret access key is authentication_failed, without a request', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(settingsFor(server), null, deps);

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'authentication_failed' });
    expect(server.requests).toEqual([]);
  });

  test("stopping the run rejects as an AbortError, not as the service's fault", async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);
    const controller = new AbortController();
    controller.abort();

    await expect(client.upload(file.path, FILE_NAME, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

describe('a file of that name in the bucket already (ruling R21)', () => {
  // A restored test copy names its backups as production does: an upload must never replace the
  // production copy of the same minute.
  async function bucketHolding(bytes: Buffer, options: Partial<FakeS3ServerOptions> = {}) {
    const server = await startServer(options);
    server.objectsIn(BUCKET).set(`axion-flow/${FILE_NAME}`, bytes);
    return server;
  }

  test.each([
    ['in one request', 200_000],
    ['in parts', 8 * MiB + 300_000],
  ])('%s, every upload asks S3 to keep an object that exists', async (_how, sizeBytes) => {
    const server = await startServer();
    const file = await backupFile(sizeBytes);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    const finishing = server.requests.filter(
      (request) =>
        (request.method === 'PUT' && !request.query.includes('partNumber')) ||
        (request.method === 'POST' && request.query.includes('uploadId')),
    );
    expect(finishing.map((request) => request.ifNoneMatch)).toEqual(['*']);
  });

  test.each([
    ['in one request', 200_000],
    ['in parts', 8 * MiB + 300_000],
  ])('%s, another file of that name is never replaced: write_refused', async (_how, sizeBytes) => {
    const production = randomBytes(1000);
    const server = await bucketHolding(production);
    const file = await backupFile(sizeBytes);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    const copy = client.upload(file.path, FILE_NAME, new AbortController().signal);

    await expect(copy).rejects.toMatchObject({ code: 'write_refused' });
    expect(sha256Of(server.objectsIn(BUCKET).get(`axion-flow/${FILE_NAME}`))).toBe(
      sha256Of(production),
    );
    expect(server.openUploadCount()).toBe(0);
  });

  test('the same file there already, of the same size, counts as copied', async () => {
    // A copy that went through while its answer was lost, tried again.
    const file = await backupFile(200_000);
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);
    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(sha256Of(server.objectsIn(BUCKET).get(`axion-flow/${FILE_NAME}`))).toBe(file.sha256);
  });

  test('a key that may not read the file there is still refused, never replacing it', async () => {
    const server = await bucketHolding(randomBytes(1000), { canRead: false });
    const file = await backupFile(200_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    const copy = client.upload(file.path, FILE_NAME, new AbortController().signal);

    await expect(copy).rejects.toMatchObject({ code: 'write_refused' });
  });

  test('a service that refuses the condition fails the copy with its own code', async () => {
    const server = await startServer({ rejectsIfNoneMatch: true });
    const file = await backupFile(200_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    const copy = client.upload(file.path, FILE_NAME, new AbortController().signal);

    await expect(copy).rejects.toMatchObject({ code: 'conditional_write_unsupported' });
  });

  test('a service that ignores the condition takes the upload as before', async () => {
    const server = await bucketHolding(randomBytes(1000), { ignoresIfNoneMatch: true });
    const file = await backupFile(200_000);
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(sha256Of(server.objectsIn(BUCKET).get(`axion-flow/${FILE_NAME}`))).toBe(file.sha256);
  });
});

describe('test', () => {
  test('puts and deletes a test object under the prefix', async () => {
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await expect(client.test(new AbortController().signal)).resolves.toEqual({});

    const puts = server.requests.filter((request) => request.method === 'PUT');
    const deletes = server.requests.filter((request) => request.method === 'DELETE');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.key).toMatch(/^axion-flow\/axion-flow-test-[0-9A-Z]{26}\.txt$/);
    // As every backup's upload: a service that refuses the header fails here, not at night.
    expect(puts[0]!.ifNoneMatch).toBe('*');
    expect(deletes.map((request) => request.key)).toEqual([puts[0]!.key]);
    expect(server.objectsIn(BUCKET).size).toBe(0);
  });

  test('a key that may write but not delete still passes the test, and says the file stayed', async () => {
    const server = await startServer({ canDelete: false });
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await expect(client.test(new AbortController().signal)).resolves.toEqual({
      testFileLeft: true,
    });
  });

  test('a service that does not support If-None-Match fails the test with its own code', async () => {
    const server = await startServer({ rejectsIfNoneMatch: true });
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, deps);

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'conditional_write_unsupported',
    });
  });

  test('a closed port is not_reachable', async () => {
    const server = await startServer();
    const { endpoint } = server;
    await server.close();

    const client = clientForSettings(settingsFor({ endpoint }), SECRET_ACCESS_KEY, deps);

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'not_reachable',
    });
  });

  test('a service that never answers is a timeout', async () => {
    const silent = await startSilentTcpServer();
    started.push(silent);
    const client = clientForSettings(
      settingsFor({ endpoint: `http://127.0.0.1:${silent.port}` }),
      SECRET_ACCESS_KEY,
      { ...deps, deadlines: { testMs: 300 } },
    );

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'timeout',
    });
  });
});

describe('where it may connect', () => {
  test('127.0.0.1 is refused with address_not_allowed unless RR_BACKUPS_ALLOW_LOCAL', async () => {
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), SECRET_ACCESS_KEY, {
      config: { ...testConfig, backupsAllowLocal: false },
    });

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'address_not_allowed',
    });
    expect(server.requests).toEqual([]);
  });

  test('the metadata address is always refused', async () => {
    const client = clientForSettings(
      settingsFor({ endpoint: 'http://169.254.169.254' }),
      SECRET_ACCESS_KEY,
      deps,
    );

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'address_not_allowed',
    });
  });

  test('a host name connects to the address it was pinned to, and keeps its name', async () => {
    const server = await startServer();
    const client = clientForSettings(
      settingsFor({ endpoint: `http://s3.office.test:${server.port}` }),
      SECRET_ACCESS_KEY,
      { ...deps, lookup: async () => [{ address: '127.0.0.1', family: 4 }] },
    );

    await client.test(new AbortController().signal);

    expect(server.requests[0]!.host).toBe(`s3.office.test:${server.port}`);
  });
});

describe('destinationClientFor', () => {
  function rowFor(
    server: FakeS3Server,
    id: string,
    secretEncrypted: string | null,
  ): BackupDestinationRow {
    return {
      id,
      companyId: '01JCOMPANY0000000000000000',
      kind: 's3',
      name: 'Bucket de teste',
      isEnabled: true,
      s3Endpoint: server.endpoint,
      s3Region: 'us-east-1',
      s3Bucket: BUCKET,
      s3Prefix: null,
      s3AccessKeyId: ACCESS_KEY_ID,
      sftpHost: null,
      sftpPort: null,
      sftpUsername: null,
      sftpFolder: null,
      sftpAuthentication: null,
      sftpHostKeySha256: null,
      secretEncrypted,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  test("decrypts the saved secret access key, bound to the destination's id", async () => {
    const server = await startServer();
    const id = '01JDESTINATIONS3000000000000';
    const encrypted = encryptSecret(
      SECRET_ACCESS_KEY,
      testConfig.secretsKey!,
      secretContext.backupDestinationSecret(id),
    );
    const file = await backupFile(5_000);

    await destinationClientFor(rowFor(server, id, encrypted), deps).upload(
      file.path,
      FILE_NAME,
      new AbortController().signal,
    );

    expect(sha256Of(server.objectsIn(BUCKET).get(FILE_NAME))).toBe(file.sha256);
  });

  test('a secret the key cannot open is secret_unreadable, without a request', async () => {
    const server = await startServer();
    const id = '01JDESTINATIONS3000000000000';
    const encrypted = encryptSecret(
      SECRET_ACCESS_KEY,
      'fedcba9876543210'.repeat(4),
      secretContext.backupDestinationSecret(id),
    );

    await expect(
      destinationClientFor(rowFor(server, id, encrypted), deps).test(new AbortController().signal),
    ).rejects.toMatchObject({ code: 'secret_unreadable' });
    expect(server.requests).toEqual([]);
  });
});
