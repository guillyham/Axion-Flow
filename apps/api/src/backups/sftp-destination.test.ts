import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { afterEach, describe, expect, test } from 'vitest';
import { encryptSecret, secretContext } from '../secrets.js';
import {
  fingerprintOfPublicKey,
  generateTestKeyPair,
  startFakeSftpServer,
  type FakeSftpServer,
  type FakeSftpServerOptions,
} from '../test/fake-sftp-server.js';
import { testConfig } from '../test/helpers.js';
import { startSilentTcpServer } from '../test/silent-tcp-server.js';
import type { BackupDestinationRow } from '../commands/backup-overview.js';
import {
  clientForSettings,
  destinationClientFor,
  type SftpDestinationSettings,
} from './destinations.js';

// Obviously fake test credentials; the fake server lives in this process.
const USERNAME = 'backup-test-user';
const PASSWORD = 'not-a-real-password';
const FILE_NAME = 'axion-flow-backup-2026-12-13-0230.tar';
/** `<name>.<ulid>.partial`: every attempt writes a partial file of its own. */
const PARTIAL_NAME = /^axion-flow-backup-2026-12-13-0230\.tar\.[0-9A-Z]{26}\.partial$/;

const serverRoot = useTempDir('sftp-destination-root');
const localFiles = useTempDir('sftp-destination-local');

const started: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => server.close()));
});

async function startServer(options: Partial<FakeSftpServerOptions> = {}): Promise<FakeSftpServer> {
  const server = await startFakeSftpServer({
    root: serverRoot.path,
    username: USERNAME,
    password: PASSWORD,
    ...options,
  });
  started.push(server);
  return server;
}

function settingsFor(
  server: { port: number },
  overrides: Partial<SftpDestinationSettings> = {},
): SftpDestinationSettings {
  return {
    kind: 'sftp',
    sftpHost: '127.0.0.1',
    sftpPort: server.port,
    sftpUsername: USERNAME,
    sftpFolder: null,
    sftpAuthentication: 'password',
    sftpHostKeySha256: null,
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

describe('upload', () => {
  test('a backup lands under its final name with the same bytes, and no .partial is left', async () => {
    const server = await startServer();
    await mkdir(join(serverRoot.path, 'backups'));
    const file = await backupFile(300_000);
    const client = clientForSettings(
      settingsFor(server, { sftpFolder: 'backups', sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(await readdir(join(serverRoot.path, 'backups'))).toEqual([FILE_NAME]);
    expect(sha256Of(await readFile(join(serverRoot.path, 'backups', FILE_NAME)))).toBe(file.sha256);
    expect(server.seen.openedForWriting).toHaveLength(1);
    expect(server.seen.openedForWriting[0]).toMatch(/^backups\//);
    expect(server.seen.openedForWriting[0]!.slice('backups/'.length)).toMatch(PARTIAL_NAME);
    // posix-rename replaces a file that exists; a copy only ever uses the plain rename.
    expect(server.seen.posixRenamed).toEqual([]);
  });

  test('a private key logs in as well as a password does', async () => {
    const login = generateTestKeyPair();
    const server = await startServer({ password: undefined, publicKey: login.publicKey });
    const file = await backupFile(10_000);
    const client = clientForSettings(
      settingsFor(server, {
        sftpAuthentication: 'private_key',
        sftpHostKeySha256: server.hostKeySha256,
      }),
      login.privateKey,
      deps,
    );

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(sha256Of(await readFile(join(serverRoot.path, FILE_NAME)))).toBe(file.sha256);
  });

  test('a cut connection leaves only the .partial file, never one under the final name', async () => {
    const server = await startServer({ dropAfterBytes: 200_000 });
    const file = await backupFile(1_000_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'not_reachable' });

    const left = await readdir(serverRoot.path);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(PARTIAL_NAME);
  });

  test('every attempt writes a .partial of its own, so two uploads never write one file', async () => {
    const server = await startServer({ dropAfterBytes: 200_000 });
    const file = await backupFile(1_000_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'not_reachable' });
    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'not_reachable' });

    const [first, second] = server.seen.openedForWriting;
    expect(first).toMatch(PARTIAL_NAME);
    expect(second).toMatch(PARTIAL_NAME);
    expect(second).not.toBe(first);
  });

  test('a retry after a rename whose answer was lost finds the backup in place and is done', async () => {
    const server = await startServer();
    const file = await backupFile(50_000);
    await copyFile(file.path, join(serverRoot.path, FILE_NAME));
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(server.seen.openedForWriting).toEqual([]);
    expect(await readdir(serverRoot.path)).toEqual([FILE_NAME]);
  });

  test('a rename refused because the whole backup is already under its name counts as done', async () => {
    const server = await startServer({
      // The earlier attempt's rename lands just before this one's.
      beforeRename: (fromPath, toPath) => copyFile(fromPath, toPath),
    });
    const file = await backupFile(50_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await client.upload(file.path, FILE_NAME, new AbortController().signal);

    expect(sha256Of(await readFile(join(serverRoot.path, FILE_NAME)))).toBe(file.sha256);
    // This attempt's own .partial is removed.
    expect(await readdir(serverRoot.path)).toEqual([FILE_NAME]);
  });

  test('another file under the name is never replaced: the copy is write_refused', async () => {
    const server = await startServer();
    const file = await backupFile(50_000);
    await writeFile(join(serverRoot.path, FILE_NAME), "someone else's file");
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'write_refused' });
    expect(await readFile(join(serverRoot.path, FILE_NAME), 'utf8')).toBe("someone else's file");
    expect(await readdir(serverRoot.path)).toEqual([FILE_NAME]);
  });

  test('a file that appears under the name during the copy is never replaced either', async () => {
    const server = await startServer({
      // Another installation's backup of the same minute lands while this one uploads.
      beforeRename: (_fromPath, toPath) => writeFile(toPath, "another server's backup"),
    });
    const file = await backupFile(50_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'write_refused' });
    expect(await readFile(join(serverRoot.path, FILE_NAME), 'utf8')).toBe(
      "another server's backup",
    );
    // This attempt's own .partial is removed; nothing else is.
    expect(await readdir(serverRoot.path)).toEqual([FILE_NAME]);
    expect(server.seen.removed).toHaveLength(1);
    expect(server.seen.removed[0]).toMatch(PARTIAL_NAME);
  });

  test('a changed host key fails the copy before the password is sent', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const otherServerKey = fingerprintOfPublicKey(generateTestKeyPair().publicKey);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: otherServerKey }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'host_key_changed' });

    expect(server.seen.authentications).toEqual([]);
    expect(await readdir(serverRoot.path)).toEqual([]);
  });

  test('a copy with no pinned host key is refused without connecting', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(settingsFor(server), PASSWORD, deps);

    await expect(
      client.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'host_key_changed' });

    expect(server.seen.authentications).toEqual([]);
  });

  test('a folder that does not exist, or a server that refuses writes, is write_refused', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const missingFolder = clientForSettings(
      settingsFor(server, {
        sftpFolder: 'no-such-folder',
        sftpHostKeySha256: server.hostKeySha256,
      }),
      PASSWORD,
      deps,
    );
    await expect(
      missingFolder.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'write_refused' });

    const readOnly = await startServer({ isReadOnly: true });
    const refused = clientForSettings(
      settingsFor(readOnly, { sftpHostKeySha256: readOnly.hostKeySha256 }),
      PASSWORD,
      deps,
    );
    await expect(
      refused.upload(file.path, FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'write_refused' });
  });

  test('a backup file this server cannot read is unexpected, not a lost connection', async () => {
    const server = await startServer();
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(join(localFiles.path, 'missing.tar'), FILE_NAME, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'unexpected' });
    expect(await readdir(serverRoot.path)).toEqual([]);
  });

  test('a file name with a folder in it is refused', async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );

    await expect(
      client.upload(file.path, '../elsewhere.tar', new AbortController().signal),
    ).rejects.toThrow();
    expect(server.seen.authentications).toEqual([]);
  });

  test("stopping the run rejects as an AbortError, not as the server's fault", async () => {
    const server = await startServer();
    const file = await backupFile(1_000);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: server.hostKeySha256 }),
      PASSWORD,
      deps,
    );
    const controller = new AbortController();
    controller.abort();

    await expect(client.upload(file.path, FILE_NAME, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

describe('test', () => {
  test('writes and removes a test file, and answers the host key to pin', async () => {
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), PASSWORD, deps);

    const result = await client.test(new AbortController().signal);

    expect(result).toEqual({ hostKeySha256: server.hostKeySha256 });
    expect(server.seen.openedForWriting).toHaveLength(1);
    expect(server.seen.openedForWriting[0]).toMatch(/^axion-flow-test-[0-9A-Z]{26}\.txt$/);
    // Opened with EXCL: the test file never replaces a file that is already there.
    expect(server.seen.openedExclusively).toEqual(server.seen.openedForWriting);
    expect(server.seen.removed).toEqual(server.seen.openedForWriting);
    expect(await readdir(serverRoot.path)).toEqual([]);
  });

  test('a wrong password is authentication_failed', async () => {
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), 'wrong-password', deps);

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'authentication_failed',
    });
  });

  test('a private key that cannot be read is authentication_failed', async () => {
    const server = await startServer();
    const client = clientForSettings(
      settingsFor(server, { sftpAuthentication: 'private_key' }),
      'not a private key',
      deps,
    );

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'authentication_failed',
    });
    expect(server.seen.authentications).toEqual([]);
  });

  test('a pinned key the server no longer shows is host_key_changed, with the new key', async () => {
    const server = await startServer();
    const otherServerKey = fingerprintOfPublicKey(generateTestKeyPair().publicKey);
    const client = clientForSettings(
      settingsFor(server, { sftpHostKeySha256: otherServerKey }),
      PASSWORD,
      deps,
    );

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'host_key_changed',
      hostKeySha256: server.hostKeySha256,
    });
    expect(server.seen.authentications).toEqual([]);
  });

  test('a closed port is not_reachable', async () => {
    const server = await startServer();
    const { port } = server;
    await server.close();

    const client = clientForSettings(settingsFor({ port }), PASSWORD, deps);

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'not_reachable',
    });
  });

  test('a server that never answers is a timeout', async () => {
    const silent = await startSilentTcpServer();
    started.push(silent);
    const client = clientForSettings(settingsFor(silent), PASSWORD, {
      ...deps,
      deadlines: { testMs: 300 },
    });

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'timeout',
    });
  });
});

describe('where it may connect', () => {
  test('127.0.0.1 is refused with address_not_allowed unless RR_BACKUPS_ALLOW_LOCAL', async () => {
    const server = await startServer();
    const client = clientForSettings(settingsFor(server), PASSWORD, {
      config: { ...testConfig, backupsAllowLocal: false },
    });

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'address_not_allowed',
    });
    expect(server.seen.authentications).toEqual([]);
  });

  test('a host name that resolves to the metadata address is always refused', async () => {
    const client = clientForSettings(
      settingsFor({ port: 22 }, { sftpHost: 'nas.office.test' }),
      PASSWORD,
      { ...deps, lookup: async () => [{ address: '169.254.169.254', family: 4 }] },
    );

    await expect(client.test(new AbortController().signal)).rejects.toMatchObject({
      code: 'address_not_allowed',
    });
  });

  test('a host name connects to the address it was pinned to', async () => {
    const server = await startServer();
    const client = clientForSettings(
      settingsFor(server, { sftpHost: 'nas.office.test' }),
      PASSWORD,
      { ...deps, lookup: async () => [{ address: '127.0.0.1', family: 4 }] },
    );

    await expect(client.test(new AbortController().signal)).resolves.toEqual({
      hostKeySha256: server.hostKeySha256,
    });
  });
});

describe('destinationClientFor', () => {
  function rowFor(
    server: FakeSftpServer,
    secretEncrypted: string | null,
    id = '01JDESTINATIONSFTP000000000',
  ): BackupDestinationRow {
    return {
      id,
      companyId: '01JCOMPANY0000000000000000',
      kind: 'sftp',
      name: 'NAS de teste',
      isEnabled: true,
      s3Endpoint: null,
      s3Region: null,
      s3Bucket: null,
      s3Prefix: null,
      s3AccessKeyId: null,
      sftpHost: '127.0.0.1',
      sftpPort: server.port,
      sftpUsername: USERNAME,
      sftpFolder: null,
      sftpAuthentication: 'password',
      sftpHostKeySha256: server.hostKeySha256,
      secretEncrypted,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  test("decrypts the saved password, bound to the destination's id", async () => {
    const server = await startServer();
    const id = '01JDESTINATIONSFTP000000000';
    const encrypted = encryptSecret(
      PASSWORD,
      testConfig.secretsKey!,
      secretContext.backupDestinationSecret(id),
    );
    const file = await backupFile(5_000);

    await destinationClientFor(rowFor(server, encrypted, id), deps).upload(
      file.path,
      FILE_NAME,
      new AbortController().signal,
    );

    expect(sha256Of(await readFile(join(serverRoot.path, FILE_NAME)))).toBe(file.sha256);
  });

  test('a secret encrypted for another destination is secret_unreadable', async () => {
    const server = await startServer();
    const encrypted = encryptSecret(
      PASSWORD,
      testConfig.secretsKey!,
      secretContext.backupDestinationSecret('01JDESTINATIONOTHER00000000'),
    );

    await expect(
      destinationClientFor(rowFor(server, encrypted), deps).test(new AbortController().signal),
    ).rejects.toMatchObject({ code: 'secret_unreadable' });
    expect(server.seen.authentications).toEqual([]);
  });
});
