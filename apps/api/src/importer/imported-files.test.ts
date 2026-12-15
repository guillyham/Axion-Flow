// The files of the imported tasks (GET /tasks/:id/documents), against the fake Runrun.it, a real
// test database and a files folder of each test's own.
import { readFile, readdir } from 'node:fs/promises';
import { PassThrough, Readable } from 'node:stream';
import { attachments, events, externalRefs, taskComments, tasks, users, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { deleteTask } from '../commands/task-delete.js';
import { FileStore } from '../files/store.js';
import { actorFor, seedCompany, type TestUser } from '../test/helpers.js';
import { fakeSource, fixture, type FakeDocument, type FakeOptions } from './fake-runrunit.js';
import { importFile, newFileTally } from './imported-files.js';
import { importFromRunrunit, ImportStoppedError } from './runrunit-import.js';
import { importFilesIn } from './test-import-files.js';
import { RunrunitRateLimitError } from './runrunit-client.js';

const importDir = useTempDir('runrunit');
const filesDir = useTempDir('files');
let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let admin: TestUser;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
});
afterEach(() => drop());

type RunOptions = FakeOptions & {
  only?: string[];
  boards?: string[];
  isDryRun?: boolean;
  assertRoomFor?: (sizeBytes: number) => Promise<void>;
};

async function runImport(options: RunOptions = {}) {
  const { source, progress, requests } = await fakeSource(importDir.path, options);
  const tally = newFileTally();
  const lines: string[] = [];
  const run = importFromRunrunit({
    db,
    source,
    progress,
    companyId,
    only: options.only ?? ['attachments'],
    boards: options.boards,
    log: (line) => lines.push(line),
    files: importFilesIn(filesDir.path, {
      tally,
      isDryRun: options.isDryRun ?? false,
      ...(options.assertRoomFor && { assertRoomFor: options.assertRoomFor }),
    }),
  });
  return { results: await run, requests, tally, lines };
}

/** Everything the files need first; the files are imported by the test itself. */
const importTasksAndComments = (options: FakeOptions = {}) =>
  runImport({
    ...options,
    only: ['users', 'clients', 'projects', 'task-types', 'boards', 'tasks', 'comments'],
  });

async function ourId(entityType: string, externalId: string | number): Promise<string> {
  const [ref] = await db
    .select({ internalId: externalRefs.internalId })
    .from(externalRefs)
    .where(
      and(eq(externalRefs.entityType, entityType), eq(externalRefs.externalId, String(externalId))),
    );
  if (!ref) throw new Error(`No ${entityType} imported from ${externalId}`);
  return ref.internalId;
}

const storedFiles = () => db.select().from(attachments).orderBy(asc(attachments.createdAt));
const filesOnDisk = () => readdir(filesDir.path);
const downloadsIn = (requests: string[]) => requests.filter((path) => path.endsWith('/download'));

/** The tasks as the fixtures list them, with task 64068 counting `count` files. */
const tasksCounting = (count: number) => ({
  tasks: fixture<{ id: number }[]>('tasks').map((task) =>
    task.id === 64068 ? { ...task, attachments_count: count } : task,
  ),
});

/** A file by Bruno on task 64068, with what the test changes. */
const aDocument = (changes: Partial<FakeDocument> = {}): FakeDocument => ({
  id: 9100,
  file_name: 'relatorio.pdf',
  file_size: 50,
  file_content_type: 'application/pdf',
  uploaded_at: '2026-11-12T09:30:00-03:00',
  uploader_id: 'bruno-lima',
  uploader_name: 'Bruno Lima',
  remote_id: null,
  ...changes,
});

describe('the files of imported tasks', () => {
  test('come with their name, type, size, author, date and bytes', async () => {
    await importTasksAndComments({ lists: tasksCounting(1) });

    const { results } = await runImport({
      documents: { 64068: [aDocument({ file_size: 8 })] },
      fileContents: { 9100: 'conteudo' },
    });

    expect(results.attachments).toMatchObject({ created: 1, skipped: 0 });
    const [file] = await storedFiles();
    expect(file).toMatchObject({
      taskId: await ourId('task', 64068),
      commentId: null,
      fileName: 'relatorio.pdf',
      contentType: 'application/pdf',
      sizeBytes: 8,
      uploadedBy: await ourId('user', 'bruno-lima'),
      createdAt: new Date('2026-11-12T12:30:00.000Z'),
    });
    expect(await ourId('attachment', 9100)).toBe(file!.id);
    const store = new FileStore(filesDir.path);
    expect(await readFile(store.pathOf(file!.fileKey), 'utf8')).toBe('conteudo');
  });

  test('are recorded by the importer, so nobody is notified', async () => {
    await importTasksAndComments({ lists: tasksCounting(1) });
    await runImport({ documents: { 64068: [aDocument()] } });

    const recorded = await db.select().from(events).where(eq(events.type, 'attachment.created'));
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ actorType: 'importer', actorId: 'importer' });
  });

  test('a file sent with a comment stays on that comment', async () => {
    await importTasksAndComments();

    await runImport();

    const files = await storedFiles();
    expect(files.map((file) => [file.fileName, file.commentId])).toEqual([
      ['changelog.pdf', null],
      ['tela.png', await ourId('comment', 791700100)],
    ]);
  });

  test('a file of a comment that is not here goes on the task', async () => {
    await importTasksAndComments();
    const commentId = await ourId('comment', 791700100);
    await db.delete(externalRefs).where(eq(externalRefs.internalId, commentId));
    await db.delete(taskComments).where(eq(taskComments.id, commentId));

    await runImport();

    const files = await storedFiles();
    expect(files.map((file) => file.commentId)).toEqual([null, null]);
  });

  test('a file by somebody who left Runrun.it keeps its author, as a former person', async () => {
    await importTasksAndComments({ lists: tasksCounting(1) });

    await runImport({
      documents: { 64068: [aDocument({ uploader_id: 'ana-velha', uploader_name: 'Ana Velha' })] },
    });

    const [author] = await db
      .select()
      .from(users)
      .where(eq(users.id, (await storedFiles())[0]!.uploadedBy));
    expect(author).toMatchObject({ name: 'Ana Velha', isActive: false });
  });

  test('only tasks that have files are asked about', async () => {
    await importTasksAndComments();

    const { requests } = await runImport();

    expect(requests.filter((path) => path.endsWith('/documents'))).toEqual([
      '/tasks/64068/documents',
    ]);
  });

  test('only the chosen boards’ files come in', async () => {
    await importTasksAndComments();
    const [record] = fixture<{ id: number; board_id: number }[]>('tasks').filter(
      (task) => task.id === 64068,
    );

    const chosen = await runImport({ boards: [String(record!.board_id)] });

    expect(chosen.results.attachments!.created).toBe(2);
    expect(
      chosen.requests
        .filter((path) => path.startsWith('/tasks?'))
        .every((path) => path.includes(`board_id=${record!.board_id}`)),
    ).toBe(true);
  });
});

describe('running it again', () => {
  test('changes nothing and downloads nothing', async () => {
    await importTasksAndComments();
    await runImport();
    const before = await storedFiles();

    const again = await runImport();

    expect(again.results.attachments).toMatchObject({ created: 0, unchanged: 2 });
    expect(downloadsIn(again.requests)).toEqual([]);
    expect(await storedFiles()).toEqual(before);
    expect(await filesOnDisk()).toHaveLength(2);
  });

  test('after a stop continues with the files that were missing', async () => {
    await importTasksAndComments();
    // Asked in order: the task's documents, the first file, the second file.
    await expect(runImport({ rateLimitAt: 3 })).rejects.toBeInstanceOf(RunrunitRateLimitError);
    expect(await storedFiles()).toHaveLength(1);

    const { requests } = await runImport();

    expect(downloadsIn(requests)).toHaveLength(1);
    expect((await storedFiles()).map((file) => file.fileName)).toEqual([
      'changelog.pdf',
      'tela.png',
    ]);
    expect(await filesOnDisk()).toHaveLength(2);
  });
});

describe('files that are left out', () => {
  const MB = 1024 * 1024;
  test.each<[string, Partial<FakeDocument>, string]>([
    ['an Android installer', { file_name: 'App.APK' }, 'android_installer'],
    [
      'an Android installer by its type',
      { file_name: 'app', file_content_type: 'application/vnd.android.package-archive' },
      'android_installer',
    ],
    ['a file over 25 MB', { file_size: 25 * MB + 1 }, 'too_large'],
    [
      'an image over 10 MB',
      { file_name: 'foto.png', file_content_type: 'image/png', file_size: 10 * MB + 1 },
      'too_large',
    ],
    ['an empty file', { file_size: 0 }, 'empty'],
    ['a file kept in another service', { remote_id: 'drive-1' }, 'kept_elsewhere'],
    ['a file without an author', { uploader_id: null }, 'no_author'],
  ])('%s is not downloaded, and the tally says why', async (_what, changes, reason) => {
    await importTasksAndComments({ lists: tasksCounting(1) });

    const { results, requests, tally } = await runImport({
      documents: { 64068: [aDocument(changes)] },
    });

    expect(results.attachments).toMatchObject({ created: 0, skipped: 1 });
    expect(tally.leftOut.map((file) => file.reason)).toEqual([reason]);
    expect(downloadsIn(requests)).toEqual([]);
    expect(await storedFiles()).toEqual([]);
  });

  test('a file that arrives with another size is not kept', async () => {
    await importTasksAndComments({ lists: tasksCounting(1) });

    const { tally } = await runImport({
      documents: { 64068: [aDocument({ file_size: 50 })] },
      fileContents: { 9100: 'metade' },
    });

    expect(tally.leftOut.map((file) => file.reason)).toEqual(['incomplete']);
    expect(await storedFiles()).toEqual([]);
    expect(await filesOnDisk()).toEqual([]);
  });

  test('a file the storage lost is skipped, and the others still come', async () => {
    await importTasksAndComments();

    const { tally } = await runImport({ missingFiles: [9001] });

    expect(tally.leftOut.map((file) => [file.documentId, file.reason])).toEqual([
      [9001, 'gone_from_source'],
    ]);
    expect((await storedFiles()).map((file) => file.fileName)).toEqual(['tela.png']);
  });

  test('a task deleted in Runrun.it since it was listed is skipped', async () => {
    await importTasksAndComments();

    const { results, tally } = await runImport({ forbidden: ['/tasks/64068/documents'] });

    expect(results.attachments).toMatchObject({ created: 0, skipped: 1 });
    expect(tally.leftOut).toMatchObject([
      { taskId: 64068, documentId: null, reason: 'task_gone_from_source' },
    ]);
  });

  test('a task with fewer files listed than Runrun.it counts says so', async () => {
    await importTasksAndComments();

    // The fixtures' list counts two files on the task.
    const { tally } = await runImport({ documents: { 64068: [aDocument()] } });

    expect(tally).toMatchObject({ files: 1 });
    expect(tally.leftOut).toMatchObject([{ taskId: 64068, reason: 'not_listed' }]);
  });

  test('a task deleted here is not asked about', async () => {
    await importTasksAndComments();
    await executeCommand(db, { actor: actorFor(admin), now: new Date() }, deleteTask, {
      number: 64068,
    });

    const { requests, tally } = await runImport();

    expect(requests.filter((path) => path.includes('/documents'))).toEqual([]);
    expect(await storedFiles()).toEqual([]);
    expect(tally.leftOut).toMatchObject([{ taskId: 64068, reason: 'task_not_here' }]);
  });

  test('with no room left the run stops and keeps nothing of that file', async () => {
    await importTasksAndComments();

    const run = runImport({
      assertRoomFor: async () => {
        throw new Error('no room');
      },
    });

    await expect(run).rejects.toThrow('no room');
    expect(await storedFiles()).toEqual([]);
    expect(await filesOnDisk()).toEqual([]);
  });
});

test('a row that cannot be written leaves no bytes behind', async () => {
  await importTasksAndComments({ lists: tasksCounting(1) });
  // The name passes the upload's own checks, and the database then refuses the date.
  const run = runImport({
    documents: { 64068: [aDocument({ uploaded_at: '+200000-01-01T00:00:00Z' })] },
  });

  await expect(run).rejects.toThrow();
  expect(await storedFiles()).toEqual([]);
  expect(await filesOnDisk()).toEqual([]);
});

test('Parar halfway through a file stops the run and keeps no part of it', async () => {
  await importTasksAndComments({ lists: tasksCounting(1) });
  const { source, progress } = await fakeSource(importDir.path, {
    documents: { 64068: [aDocument()] },
  });
  const stop = new AbortController();
  // The storage sends the start of the file, then Parar is pressed.
  const halfAFile = async () => {
    const bytes = new PassThrough();
    bytes.write('half');
    setTimeout(() => stop.abort(), 20);
    return bytes;
  };

  const run = importFromRunrunit({
    db,
    source: { ...source, download: halfAFile },
    progress,
    companyId,
    only: ['attachments'],
    files: importFilesIn(filesDir.path),
    signal: stop.signal,
  });

  await expect(run).rejects.toBeInstanceOf(ImportStoppedError);
  expect(await filesOnDisk()).toEqual([]);
});

test('the bytes stay when the row was written though its answer was lost', async () => {
  const files = importFilesIn(filesDir.path);
  const run = importFile(
    {
      files,
      download: async () => Readable.from(['x'.repeat(50)]),
      writeRow: async () => {
        throw new Error('Connection terminated');
      },
      isImported: async () => true,
    },
    { taskId: 64068, commentId: null, document: aDocument() },
  );

  await expect(run).rejects.toThrow('Connection terminated');
  expect(await filesOnDisk()).toHaveLength(1);
});

test('the files are reported as they come, not only after each page of tasks', async () => {
  await importTasksAndComments();
  const { source, progress } = await fakeSource(importDir.path);
  const created: number[] = [];

  await importFromRunrunit({
    db,
    source,
    progress,
    companyId,
    only: ['attachments'],
    files: importFilesIn(filesDir.path),
    onProgress: (reported) => created.push(reported.counts.created),
  });

  expect(created).toContain(1);
});

describe('a dry run', () => {
  test('counts the files and their size, and brings nothing in', async () => {
    await importTasksAndComments({ lists: tasksCounting(1) });
    const usersBefore = await db.select().from(users);

    const { requests, tally } = await runImport({
      isDryRun: true,
      documents: { 64068: [aDocument(), aDocument({ id: 9101, file_name: 'app.apk' })] },
    });

    expect(tally).toMatchObject({ files: 1, bytes: 50 });
    expect(tally.leftOut).toEqual([
      {
        taskId: 64068,
        documentId: 9101,
        fileName: 'app.apk',
        sizeBytes: 50,
        reason: 'android_installer',
      },
    ]);
    expect(downloadsIn(requests)).toEqual([]);
    expect(await storedFiles()).toEqual([]);
    expect(await filesOnDisk()).toEqual([]);
    expect(await db.select().from(users)).toHaveLength(usersBefore.length);
  });

  test('leaves the real run to start from the beginning', async () => {
    await importTasksAndComments();
    await runImport({ isDryRun: true });

    const { results } = await runImport();

    expect(results.attachments!.created).toBe(2);
  });
});

test('the tasks themselves are left as they are', async () => {
  await importTasksAndComments();
  const before = await db.select().from(tasks).orderBy(asc(tasks.id));

  await runImport();

  expect(await db.select().from(tasks).orderBy(asc(tasks.id))).toEqual(before);
});
