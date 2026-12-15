// The one entry point the command line (`pnpm import:runrunit`) and Configurações › Importar share
// (runrunit-run.ts): the credentials check before a run, Parar (an abort signal), the progress a
// screen shows, and the command line itself, all against the fake Runrun.it.
import { externalRefs, type Db } from '@rr/db';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { runrunitStages } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { seedCompany } from '../test/helpers.js';
import {
  FAKE_APP_KEY,
  FAKE_USER_TOKEN,
  fakeRunrunitFetch,
  type FakeOptions,
} from './fake-runrunit.js';
import { importCommand } from './import-runrunit.js';
import { ENTITY_NAMES, ImportStoppedError, type ImportProgress } from './runrunit-import.js';
import {
  checkRunrunitCredentials,
  connectToRunrunit,
  hasUnfinishedRunrunitImport,
  runRunrunitImport,
} from './runrunit-run.js';
import { importFilesIn } from './test-import-files.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
const importDir = useTempDir('runrunit-run');
const filesDir = useTempDir('files');

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
  } = await seedCompany(db));
});

afterEach(async () => {
  await drop();
});

function connect(options: FakeOptions & { appKey?: string; fetch?: typeof globalThis.fetch } = {}) {
  const requests: string[] = [];
  const connection = connectToRunrunit({
    appKey: options.appKey ?? FAKE_APP_KEY,
    userToken: FAKE_USER_TOKEN,
    dir: importDir.path,
    refresh: false,
    fetch: options.fetch ?? fakeRunrunitFetch(options, requests),
    pauseMs: 0,
  });
  return { connection, requests };
}

const importedCount = async (entityType: string) =>
  (
    await db
      .select()
      .from(externalRefs)
      .where(and(eq(externalRefs.companyId, companyId), eq(externalRefs.entityType, entityType)))
  ).length;

describe('the credentials check', () => {
  it('passes with one small GET when Runrun.it takes the pair', async () => {
    const { connection, requests } = connect();

    expect(await checkRunrunitCredentials(connection)).toEqual({ ok: true });
    expect(requests).toEqual(['/users?limit=1&page=1']);
  });

  it('says the pair is wrong when Runrun.it answers 401', async () => {
    const { connection } = connect({ appKey: 'chave-errada' });

    expect(await checkRunrunitCredentials(connection)).toEqual({
      ok: false,
      reason: 'wrong_credentials',
    });
  });

  it('says Runrun.it is limiting requests when it answers 429', async () => {
    const { connection } = connect({ rateLimitAt: 1 });

    expect(await checkRunrunitCredentials(connection)).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
  });

  it('says Runrun.it could not be reached when the request fails', async () => {
    const { connection } = connect({
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });

    expect(await checkRunrunitCredentials(connection)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});

describe('a run', () => {
  it('names its stages as the form does', () => {
    expect(ENTITY_NAMES).toEqual([...runrunitStages]);
  });

  it('reports each stage as it goes, with the tasks done of the task-by-task stages', async () => {
    const { connection } = connect();
    const progress: ImportProgress[] = [];

    await runRunrunitImport(connection, {
      db,
      companyId,
      files: importFilesIn(filesDir.path),
      onProgress: (p) => progress.push(p),
    });

    const stagesSeen = [...new Set(progress.map((p) => p.entity))];
    expect(stagesSeen).toEqual([...runrunitStages]);
    const lastOfDetails = progress.filter((p) => p.entity === 'task-details').at(-1)!;
    expect(lastOfDetails.isDone).toBe(true);
    expect(lastOfDetails.tasks).toEqual({ done: 2, total: 2 });
    expect(progress.find((p) => p.entity === 'users' && p.isDone)!.counts.created).toBeGreaterThan(
      0,
    );
  });

  it('stops before its next request when the signal aborts (Parar), and continues later', async () => {
    const stop = new AbortController();
    const first = connect();

    const stopped = runRunrunitImport(first.connection, {
      db,
      companyId,
      files: importFilesIn(filesDir.path),
      signal: stop.signal,
      onProgress: (p) => {
        if (p.entity === 'users' && p.isDone) stop.abort();
      },
    });

    await expect(stopped).rejects.toBeInstanceOf(ImportStoppedError);
    expect(first.requests.some((path) => path.startsWith('/teams'))).toBe(false);
    expect(await importedCount('user')).toBeGreaterThan(0);
    expect(await importedCount('team')).toBe(0);

    const second = connect();
    await runRunrunitImport(second.connection, {
      db,
      companyId,
      files: importFilesIn(filesDir.path),
      only: ['teams'],
    });
    expect(await importedCount('team')).toBeGreaterThan(0);
    // The people's list came from the saved answers: not asked again.
    expect(second.requests.some((path) => path.startsWith('/users'))).toBe(false);
  });

  it('leaves the progress file saying a pass stopped halfway', async () => {
    expect(await hasUnfinishedRunrunitImport(importDir.path)).toBe(false);
    const { connection } = connect({ rateLimitAt: 3 });

    const files = importFilesIn(filesDir.path);
    await expect(runRunrunitImport(connection, { db, companyId, files })).rejects.toThrow(/429/);

    expect(await hasUnfinishedRunrunitImport(importDir.path)).toBe(true);
  });
});

describe('pnpm import:runrunit', () => {
  function cli(
    args: string[],
    fake: FakeOptions = {},
    appKey = FAKE_APP_KEY,
    signal?: AbortSignal,
  ) {
    const lines: string[] = [];
    const run = importCommand(args, {
      db,
      env: {
        RUNRUNIT_APP_KEY: appKey,
        RUNRUNIT_USER_TOKEN: FAKE_USER_TOKEN,
        RR_RUNRUNIT_DIR: importDir.path,
      },
      config: { filesDir: filesDir.path, uploadsCompanyMaxBytes: 0 },
      fetch: fakeRunrunitFetch(fake),
      pauseMs: 0,
      signal,
      print: (line) => lines.push(line),
    });
    return { run, lines };
  }

  it('still imports what --only names and says how it went', async () => {
    const { run, lines } = cli(['--', '--only=users,teams']);

    expect(await run).toBe(0);
    expect(await importedCount('user')).toBeGreaterThan(0);
    expect(await importedCount('team')).toBeGreaterThan(0);
    expect(lines).toContain('Import finished.');
    expect(lines.join('\n')).not.toContain(FAKE_USER_TOKEN);
  });

  it('stops at a 429 with the message that running it again continues', async () => {
    const { run, lines } = cli(['--only=users'], { rateLimitAt: 1 });

    expect(await run).toBe(1);
    expect(lines.join('\n')).toContain('run the same command to continue');
  });

  it('never prints the credentials, not even when Runrun.it refuses them', async () => {
    const { run, lines } = cli(['--only=users'], {}, 'chave-secreta-errada');

    expect(await run).toBe(1);
    expect(lines.join('\n')).not.toContain('chave-secreta-errada');
    expect(lines.join('\n')).not.toContain(FAKE_USER_TOKEN);
  });

  /** The one report of files left out that the test's run wrote. */
  async function leftOutReport(): Promise<string> {
    const reports = (await readdir(importDir.path)).filter((name) => name.endsWith('.csv'));
    expect(reports).toEqual([expect.stringMatching(/^files-left-out-\d{8}T\d{6}Z\.csv$/)]);
    return readFile(join(importDir.path, reports[0]!), 'utf8');
  }

  it('Ctrl+C stops it before its next request, and running it again continues', async () => {
    const interrupt = new AbortController();
    interrupt.abort();

    const { run, lines } = cli(['--only=users'], {}, FAKE_APP_KEY, interrupt.signal);

    expect(await run).toBe(1);
    expect(lines.join('\n')).toContain('run the same command to continue');
    expect(await importedCount('user')).toBe(0);
  });

  it('says how many files came in', async () => {
    const { run, lines } = cli([]);

    expect(await run).toBe(0);
    expect(lines.join('\n')).toContain('Brought in 2 files, 0.0 MB');
    expect(await importedCount('attachment')).toBe(2);
  });

  describe('--dry-run', () => {
    it('says how many files would come, lists what stays out, and brings none', async () => {
      const everythingElse =
        '--only=users,clients,projects,task-types,boards,tasks,task-details,comments';
      expect(await cli([everythingElse]).run).toBe(0);
      const documents = [
        { id: 1, file_name: 'a.pdf', file_size: 1_500_000, uploader_id: 'bruno-lima' },
        { id: 2, file_name: 'app.apk', file_size: 20_000_000, uploader_id: 'bruno-lima' },
      ];

      const { run, lines } = cli(['--only=attachments,description-images', '--dry-run'], {
        documents: { 64068: documents },
      });

      expect(await run).toBe(0);
      const said = lines.join('\n');
      expect(said).toContain('Would bring in 1 file, 1.5 MB');
      expect(said).toContain('Left out 1 file, 20.0 MB: Android installer (.apk)');
      expect(await leftOutReport()).toBe(
        '\ufefftask,document,file_name,size_bytes,reason\r\n' +
          '64068,2,app.apk,20000000,Android installer (.apk)\r\n',
      );
      expect(await importedCount('attachment')).toBe(0);
    });

    it('says the same of a run that is not dry', async () => {
      const documents = [
        { id: 1, file_name: 'a.pdf', file_size: 10, uploader_id: 'bruno-lima' },
        { id: 2, file_name: 'app.apk', file_size: 20, uploader_id: 'bruno-lima' },
      ];

      expect(await cli([], { documents: { 64068: documents } }).run).toBe(0);

      expect(await leftOutReport()).toContain('64068,2,app.apk,20,Android installer (.apk)');
    });

    it('is refused for anything but files', async () => {
      const { run, lines } = cli(['--only=users,attachments', '--dry-run']);

      expect(await run).toBe(1);
      expect(lines.join('\n')).toContain('A dry run only counts files');
      expect(await importedCount('user')).toBe(0);
    });
  });
});
