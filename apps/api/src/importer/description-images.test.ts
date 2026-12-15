// The images inside imported descriptions: brought in as files of the task and put back where
// they were, unless somebody has edited the description here since.
import { attachments, events, tasks, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { newId, TASK_DESCRIPTION_MAX } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { seedCompany } from '../test/helpers.js';
import { fakeSource, type FakeDocument, type FakeOptions } from './fake-runrunit.js';
import { newFileTally } from './imported-files.js';
import { importFromRunrunit } from './runrunit-import.js';
import { importFilesIn } from './test-import-files.js';

const importDir = useTempDir('runrunit');
const filesDir = useTempDir('files');
let db: Db;
let drop: () => Promise<void>;
let companyId: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
  } = await seedCompany(db));
});
afterEach(() => drop());

const image = (id: number): FakeDocument => ({
  id,
  file_name: 'image.png',
  file_size: 30,
  file_content_type: 'image/png',
  uploaded_at: '2026-11-12T09:30:00-03:00',
  uploader_id: 'bruno-lima',
  uploader_name: 'Bruno Lima',
});

/** Runrun.it's answers: task 64068's description has the image 9500 between two paragraphs. */
const WITH_IMAGE: FakeOptions = {
  descriptions: {
    64068: {
      id: 64068,
      description:
        '<p>Antes</p><p><img src="https://runrun.it/api/documents/9500/download"></p><p>Depois</p>',
    },
  },
  descriptionDocuments: [image(9500)],
};

async function runImport(
  only: string[],
  options: FakeOptions & { refresh?: boolean; isDryRun?: boolean } = {},
) {
  const { source, progress, requests } = await fakeSource(importDir.path, options);
  const tally = newFileTally();
  const results = await importFromRunrunit({
    db,
    source,
    progress,
    companyId,
    only,
    files: importFilesIn(filesDir.path, { tally, isDryRun: options.isDryRun ?? false }),
  });
  return { results, requests, tally };
}

const importTasks = (options: FakeOptions) =>
  runImport(
    ['users', 'clients', 'projects', 'task-types', 'boards', 'tasks', 'task-details'],
    options,
  );

async function taskNumbered(number: number) {
  const [task] = await db.select().from(tasks).where(eq(tasks.number, number));
  return task!;
}

const filesOf = (taskId: string) =>
  db.select().from(attachments).where(eq(attachments.taskId, taskId)).orderBy(asc(attachments.id));

const imageTag = (attachmentId: string) =>
  `<img data-attachment-id="${attachmentId}" src="/api/v1/attachments/${attachmentId}/download" alt="" />`;

test('an image comes in as a file of the task and goes back to its place', async () => {
  await importTasks(WITH_IMAGE);
  const before = await taskNumbered(64068);
  expect(before.description).toBe('<p>Antes</p><p>Depois</p>');

  const { results } = await runImport(['description-images'], WITH_IMAGE);

  const task = await taskNumbered(64068);
  const [file] = await filesOf(task.id);
  expect(file).toMatchObject({ fileName: 'image.png', contentType: 'image/png', commentId: null });
  expect(task.description).toBe(`<p>Antes</p><p>${imageTag(file!.id)}</p><p>Depois</p>`);
  // Bringing an image back is not work on the task: it keeps its place in "atualizadas por último".
  expect(task.updatedAt).toEqual(before.updatedAt);
  expect(results['description-images']).toMatchObject({ created: 1, updated: 1, skipped: 0 });
});

test('the description’s change is in the task’s history, by the importer', async () => {
  await importTasks(WITH_IMAGE);
  const { id } = await taskNumbered(64068);

  await runImport(['description-images'], WITH_IMAGE);

  const recorded = await db
    .select()
    .from(events)
    .where(and(eq(events.type, 'task.imported'), eq(events.entityId, id)))
    .orderBy(asc(events.seq));
  expect(recorded.at(-1)).toMatchObject({
    actorType: 'importer',
    payload: { before: { description: '<p>Antes</p><p>Depois</p>' } },
  });
});

test('a description that was only an image is no longer empty', async () => {
  const onlyImage: FakeOptions = {
    ...WITH_IMAGE,
    descriptions: {
      64068: { id: 64068, description: '<p><img src="/api/documents/9500/download"></p>' },
    },
  };
  await importTasks(onlyImage);
  expect((await taskNumbered(64068)).description).toBeNull();

  await runImport(['description-images'], onlyImage);

  const task = await taskNumbered(64068);
  const [file] = await filesOf(task.id);
  expect(task.description).toBe(`<p>${imageTag(file!.id)}</p>`);
});

test('a description edited here is left as it is, and the image is only among the files', async () => {
  await importTasks(WITH_IMAGE);
  const { id } = await taskNumbered(64068);
  await db.update(tasks).set({ description: '<p>Reescrita aqui</p>' }).where(eq(tasks.id, id));

  const { results } = await runImport(['description-images'], WITH_IMAGE);

  expect((await taskNumbered(64068)).description).toBe('<p>Reescrita aqui</p>');
  expect(await filesOf(id)).toHaveLength(1);
  expect(results['description-images']).toMatchObject({ created: 1, updated: 0, skipped: 1 });
});

// Regression (review, 2026-12-15): the check compared the texts without any image, so a screenshot
// pasted here in place of a lost one was thrown away when Runrun.it's images came back.
test('a description whose only change here is an image is left as it is', async () => {
  await importTasks(WITH_IMAGE);
  const { id } = await taskNumbered(64068);
  const pastedHere = `<p>Antes</p><p>${imageTag(newId())}</p><p>Depois</p>`;
  await db.update(tasks).set({ description: pastedHere }).where(eq(tasks.id, id));

  const { results } = await runImport(['description-images'], WITH_IMAGE);

  expect((await taskNumbered(64068)).description).toBe(pastedHere);
  expect(results['description-images']).toMatchObject({ updated: 0, skipped: 1 });
});

test('an image somebody took out of the description here does not come back', async () => {
  await importTasks(WITH_IMAGE);
  await runImport(['description-images'], WITH_IMAGE);
  const { id } = await taskNumbered(64068);
  await db.update(tasks).set({ description: '<p>Antes</p><p>Depois</p>' }).where(eq(tasks.id, id));

  await runImport(['description-images'], WITH_IMAGE);

  expect((await taskNumbered(64068)).description).toBe('<p>Antes</p><p>Depois</p>');
});

test('a run stopped between the file and the description puts the image back when it continues', async () => {
  const twoImages: FakeOptions = {
    descriptions: {
      64068: {
        id: 64068,
        description:
          '<p><img src="/api/documents/9500/download"></p><p><img src="/api/documents/9501/download"></p>',
      },
    },
    descriptionDocuments: [image(9500), image(9501)],
  };
  await importTasks(twoImages);
  // The requests: two for the first image, then the one that gets the 429.
  await expect(runImport(['description-images'], { ...twoImages, rateLimitAt: 3 })).rejects.toThrow(
    /429/,
  );
  const task = await taskNumbered(64068);
  expect(await filesOf(task.id)).toHaveLength(1);
  expect(task.description).toBeNull();

  await runImport(['description-images'], twoImages);

  const files = await filesOf(task.id);
  expect((await taskNumbered(64068)).description).toBe(
    files.map((file) => `<p>${imageTag(file.id)}</p>`).join(''),
  );
});

test('running it again changes nothing and asks Runrun.it nothing', async () => {
  await importTasks(WITH_IMAGE);
  await runImport(['description-images'], WITH_IMAGE);
  const before = await taskNumbered(64068);

  const { results, requests } = await runImport(['description-images'], WITH_IMAGE);

  expect(requests).toEqual([]);
  expect(results['description-images']).toMatchObject({ created: 0, updated: 0 });
  expect(await taskNumbered(64068)).toEqual(before);
});

// Regression guard: the Descrições stage writes Runrun.it's text over ours, and Runrun.it's images
// are not ours to show: without knowing the files that came in, it would wipe them.
test('importing the descriptions again keeps the images', async () => {
  await importTasks(WITH_IMAGE);
  await runImport(['description-images'], WITH_IMAGE);
  const before = await taskNumbered(64068);

  await runImport(['task-details'], { ...WITH_IMAGE, refresh: true });

  expect(await taskNumbered(64068)).toEqual(before);
});

test('an image used in two descriptions is downloaded once, and each task has its own file', async () => {
  const shared = '<p><img src="https://runrun.it/api/documents/9500/download"></p>';
  const inBoth: FakeOptions = {
    ...WITH_IMAGE,
    descriptions: {
      64068: { id: 64068, description: shared },
      63950: { id: 63950, description: shared },
    },
  };
  await importTasks(inBoth);

  const { requests } = await runImport(['description-images'], inBoth);

  expect(requests.filter((path) => path.endsWith('/download'))).toHaveLength(1);
  const [first, second] = [await taskNumbered(64068), await taskNumbered(63950)];
  const [firstFile] = await filesOf(first.id);
  const [secondFile] = await filesOf(second.id);
  expect(first.description).toContain(firstFile!.id);
  expect(second.description).toContain(secondFile!.id);
  expect(secondFile!.fileKey).toBe(firstFile!.fileKey);
  expect(secondFile!.createdAt).toEqual(new Date('2026-11-12T12:30:00.000Z'));
});

test('an image Runrun.it no longer has is tallied, and the text stays', async () => {
  await importTasks(WITH_IMAGE);

  const { tally } = await runImport(['description-images'], {
    ...WITH_IMAGE,
    forbidden: ['/documents/9500'],
  });

  expect(tally.leftOut.map((file) => [file.taskId, file.documentId, file.reason])).toEqual([
    [64068, 9500, 'gone_from_source'],
  ]);
  expect((await taskNumbered(64068)).description).toBe('<p>Antes</p><p>Depois</p>');
});

test('a task Runrun.it answers 403 for does not stop the run', async () => {
  await runImport(['users', 'clients', 'projects', 'task-types', 'boards', 'tasks'], WITH_IMAGE);

  const { results } = await runImport(['description-images'], {
    ...WITH_IMAGE,
    forbidden: ['/tasks/64068/description'],
  });

  expect(results['description-images']).toMatchObject({ skipped: 1 });
});

test('images from other sites are not fetched', async () => {
  const elsewhere: FakeOptions = {
    descriptions: {
      64068: { id: 64068, description: '<p>Texto <img src="https://example.com/a.png"></p>' },
    },
  };
  await importTasks(elsewhere);

  const { requests } = await runImport(['description-images'], elsewhere);

  expect(requests).toEqual([]);
  expect((await taskNumbered(64068)).description).toBe('<p>Texto </p>');
});

test('a description too long to keep its images says so', async () => {
  const long: FakeOptions = {
    ...WITH_IMAGE,
    descriptions: {
      64068: {
        id: 64068,
        description:
          `<p>${'a'.repeat(TASK_DESCRIPTION_MAX - 50)}</p>` +
          '<p><img src="/api/documents/9500/download"></p>',
      },
    },
  };
  await importTasks(long);
  const before = await taskNumbered(64068);

  const { results } = await runImport(['description-images'], long);

  expect((await taskNumbered(64068)).description).toBe(before.description);
  expect(results['description-images']).toMatchObject({ created: 1, updated: 0, skipped: 1 });
});

test('a dry run counts an image used in two descriptions once', async () => {
  const shared = '<p><img src="/api/documents/9500/download"></p>';
  const inBoth: FakeOptions = {
    ...WITH_IMAGE,
    descriptions: {
      64068: { id: 64068, description: shared },
      63950: { id: 63950, description: shared },
    },
  };
  await importTasks(inBoth);

  const { tally } = await runImport(['description-images'], { ...inBoth, isDryRun: true });

  expect(tally).toMatchObject({ files: 1, bytes: 30 });
});

test('a dry run counts the images and changes no description', async () => {
  await importTasks(WITH_IMAGE);

  const { tally } = await runImport(['description-images'], { ...WITH_IMAGE, isDryRun: true });

  expect(tally).toMatchObject({ files: 1, bytes: 30 });
  expect((await taskNumbered(64068)).description).toBe('<p>Antes</p><p>Depois</p>');
});
