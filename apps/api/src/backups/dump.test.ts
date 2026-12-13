// Running pg_dump for a backup (backups design, "Running it"): which client it is, how it gets the
// connection (never the password on its command line) and how a failure reads. A real pg_dump
// runs only in round-trip.test.ts; here node stands in for it where a process is needed.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { describe, expect, test } from 'vitest';
import {
  findPgDump,
  installedPgMajors,
  pgConnectionEnvironment,
  pgDumpArguments,
  pgDumpBinDirFor,
  pgDumpRunner,
  streamFromProcess,
} from './dump.js';

const folder = useTempDir('backup-pg-bin');
const executable = process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump';
const URL_WITH_PASSWORD =
  'postgresql://rr:segredo%2Fdo%40banco@db.internal:5433/rr?sslmode=require';

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe('pgDumpBinDirFor', () => {
  test('production on PostgreSQL 17.12 uses the pg_dump 17 client', () => {
    expect(pgDumpBinDirFor(170012, ['17', '18'])).toBe('/usr/lib/postgresql/17/bin');
  });

  test('a PostgreSQL 18 server uses the pg_dump 18 client', () => {
    expect(pgDumpBinDirFor(180001, ['17', '18'])).toBe('/usr/lib/postgresql/18/bin');
  });

  test('without the same major it takes the closest newer one', () => {
    expect(pgDumpBinDirFor(170012, ['16', '19', '18'])).toBe('/usr/lib/postgresql/18/bin');
  });

  test('a server newer than every installed client is refused with pg_dump_missing', () => {
    expect(() => pgDumpBinDirFor(190000, ['17', '18'])).toThrow(
      expect.objectContaining({ code: 'pg_dump_missing' }),
    );
    expect(() => pgDumpBinDirFor(190000, ['17', '18'])).toThrow(/PostgreSQL 19.*17, 18/);
  });

  test('no client installed at all is refused with pg_dump_missing', () => {
    expect(() => pgDumpBinDirFor(170012, [])).toThrow(
      expect.objectContaining({ code: 'pg_dump_missing' }),
    );
  });
});

test('installedPgMajors lists the majors whose bin folder has a pg_dump', async () => {
  await mkdir(join(folder.path, '17', 'bin'), { recursive: true });
  await writeFile(join(folder.path, '17', 'bin', executable), '');
  await mkdir(join(folder.path, '18', 'bin'), { recursive: true });
  await mkdir(join(folder.path, 'common'), { recursive: true });

  expect(await installedPgMajors(folder.path)).toEqual(['17']);
  expect(await installedPgMajors(join(folder.path, 'absent'))).toEqual([]);
});

test('findPgDump refuses a configured folder without pg_dump with pg_dump_missing', async () => {
  const finding = findPgDump({ configuredBinDir: folder.path, serverVersionNum: 170012 });

  await expect(finding).rejects.toMatchObject({ name: 'BackupError', code: 'pg_dump_missing' });
});

test('findPgDump without a configured folder refuses when nothing is installed', async () => {
  const finding = findPgDump({
    configuredBinDir: null,
    serverVersionNum: 170012,
    installedRoot: join(folder.path, 'absent'),
  });

  await expect(finding).rejects.toMatchObject({ code: 'pg_dump_missing' });
});

test('pg_dump gets the connection from PG* variables, the password never in its arguments', () => {
  const environment = pgConnectionEnvironment(URL_WITH_PASSWORD, {
    PATH: '/usr/bin',
    PGPASSWORD: 'from-the-shell',
    PGSERVICE: 'other',
  });

  expect(environment).toEqual({
    PATH: '/usr/bin',
    PGHOST: 'db.internal',
    PGPORT: '5433',
    PGUSER: 'rr',
    PGPASSWORD: 'segredo/do@banco',
    PGDATABASE: 'rr',
    PGSSLMODE: 'require',
    PGAPPNAME: 'axion-flow-backup',
  });
  const args = pgDumpArguments().join(' ');
  expect(args).toBe('--format=custom --no-owner --no-privileges --schema=public --no-password');
});

test('a URL without port or password leaves those variables out', () => {
  const environment = pgConnectionEnvironment('postgresql://rr@[::1]/rr', {});

  expect(environment).toEqual({
    PGHOST: '::1',
    PGUSER: 'rr',
    PGDATABASE: 'rr',
    PGAPPNAME: 'axion-flow-backup',
  });
});

test('the libpq parameters of the URL reach pg_dump as their PG* variables', () => {
  const url =
    'postgresql://rr:x@db.internal/rr?sslmode=verify-full&sslrootcert=/run/ca.pem' +
    '&sslcert=/run/client.pem&sslkey=/run/client.key&options=-c%20statement_timeout%3D0' +
    '&application_name=rr-worker';

  const environment = pgConnectionEnvironment(url, {});

  expect(environment).toMatchObject({
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: '/run/ca.pem',
    PGSSLCERT: '/run/client.pem',
    PGSSLKEY: '/run/client.key',
    PGOPTIONS: '-c statement_timeout=0',
    PGAPPNAME: 'rr-worker',
  });
});

test('a socket folder in the query is the host, over the one before it', () => {
  const environment = pgConnectionEnvironment(
    'postgresql://rr@localhost/rr?host=/var/run/postgresql',
    {},
  );

  expect(environment.PGHOST).toBe('/var/run/postgresql');
});

test("the operator's PGSSL* defaults are kept unless the URL sets them", () => {
  const base = { PGSSLROOTCERT: '/etc/ssl/ca.pem', PGSSLMODE: 'verify-ca', PGHOST: 'other-host' };

  const fromUrl = pgConnectionEnvironment('postgresql://rr@db/rr?sslmode=require', base);
  const plain = pgConnectionEnvironment('postgresql://rr@db/rr', base);

  expect(fromUrl).toMatchObject({ PGSSLROOTCERT: '/etc/ssl/ca.pem', PGSSLMODE: 'require' });
  expect(plain).toMatchObject({ PGSSLMODE: 'verify-ca', PGHOST: 'db' });
});

test('pgDumpRunner with no pg_dump in its folder fails the stream with pg_dump_missing', async () => {
  const run = pgDumpRunner(folder.path);

  const reading = readAll(run(URL_WITH_PASSWORD, new AbortController().signal));

  await expect(reading).rejects.toMatchObject({ name: 'BackupError', code: 'pg_dump_missing' });
});

describe('streamFromProcess', () => {
  const node = process.execPath;

  test('gives the process output when it exits with 0', async () => {
    const script = "process.stdout.write('PGDMP'); process.stdout.write(Buffer.alloc(100000, 1))";

    const output = await readAll(
      streamFromProcess(node, ['-e', script], {
        environment: { ...process.env },
        signal: new AbortController().signal,
        secrets: [],
      }),
    );

    expect(output.length).toBe(100_005);
    expect(output.subarray(0, 5).toString()).toBe('PGDMP');
  });

  test('a process that writes and then exits with an error fails the stream with dump_failed', async () => {
    const script = [
      "process.stdout.write('PGDMP partial');",
      "process.stderr.write('pg_dump: error: connection to server failed: segredo/do@banco\\n');",
      'process.exitCode = 1;',
    ].join(' ');

    const reading = readAll(
      streamFromProcess(node, ['-e', script], {
        environment: { ...process.env },
        signal: new AbortController().signal,
        secrets: ['segredo/do@banco'],
      }),
    );

    const error = await reading.catch((failure: unknown) => failure);
    expect(error).toMatchObject({ name: 'BackupError', code: 'dump_failed' });
    expect((error as Error).message).toContain('connection to server failed');
    expect((error as Error).message).not.toContain('segredo');
  });

  test('stopping it through the signal ends the process and fails the stream as aborted', async () => {
    const controller = new AbortController();
    const script = 'setInterval(() => process.stdout.write("x"), 10)';

    const stream = streamFromProcess(node, ['-e', script], {
      environment: { ...process.env },
      signal: controller.signal,
      secrets: [],
    });
    stream.once('data', () => controller.abort());

    await expect(readAll(stream)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
