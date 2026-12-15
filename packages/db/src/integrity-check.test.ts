// `pnpm db:check`, the read-only integrity report (spec §28): each kind of problem it looks for,
// made by hand in a database that is otherwise sound. Raw inserts on purpose, like
// visibility.test.ts: the commands live in apps/api, which depends on this package.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { Db } from './client.js';
import { checkIntegrity } from './integrity-check.js';
import { useTempDir } from './temp-dirs-vitest.js';
import {
  attachments,
  boards,
  boardStages,
  companies,
  deletedTasks,
  events,
  externalRefs,
  notifications,
  taskComments,
  taskCounters,
  tasks,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
const files = useTempDir('check');
let filesDir: string;
let companyId: string;
let userId: string;
let taskId: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  filesDir = files.path;

  companyId = newId();
  userId = newId();
  const boardId = newId();
  const stageId = newId();
  taskId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Empresa', timezone: 'UTC' });
  await db.insert(users).values({
    id: userId,
    companyId,
    username: 'ana',
    email: 'a@example.com',
    name: 'Ana',
    role: 'admin',
    profileId: await builtInProfileIdFor(db, companyId, 'admin'),
  });
  await db.insert(boards).values({ id: boardId, companyId, name: 'Produto' });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId, boardId, name: 'A fazer', position: 'a0' });
  await db
    .insert(tasks)
    .values({ id: taskId, companyId, number: 1, title: 'Uma', boardId, stageId, position: 'a0' });
  await db.insert(taskCounters).values({ companyId, lastNumber: 1 });
  await event('task.created', 'task', taskId, { number: 1 });
});

afterEach(async () => {
  await drop();
});

async function event(type: string, entityType: string, entityId: string, payload: object) {
  await db.insert(events).values({
    id: newId(),
    companyId,
    type,
    entityType,
    entityId,
    actorType: 'user',
    actorId: userId,
    payload,
    occurredAt: new Date(),
  });
}

async function attachment(fileKey: string) {
  await db.insert(attachments).values({
    companyId,
    taskId,
    fileKey,
    fileName: 'a.txt',
    contentType: 'text/plain',
    sizeBytes: 1,
    uploadedBy: userId,
  });
}

const check = () => checkIntegrity(db, { filesDir });
const kinds = async () => (await check()).map((problem) => problem.check);

test('a sound database has nothing to report', async () => {
  const fileKey = newId();
  await writeFile(join(filesDir, fileKey), 'x');
  await attachment(fileKey);

  expect(await check()).toEqual([]);
});

test('an external ref to a row that is gone', async () => {
  const missing = newId();
  await db.insert(externalRefs).values([
    { companyId, source: 'runrunit', entityType: 'task', externalId: '1', internalId: taskId },
    { companyId, source: 'runrunit', entityType: 'task', externalId: '2', internalId: missing },
  ]);

  expect(await check()).toEqual([
    {
      check: 'broken_external_ref',
      companyId,
      detail: `runrunit task 2 → ${missing}, which does not exist`,
    },
  ]);
});

test('an imported file’s external ref to a row that is gone', async () => {
  const missing = newId();
  await db.insert(externalRefs).values({
    companyId,
    source: 'runrunit',
    entityType: 'attachment',
    externalId: '9001',
    internalId: missing,
  });

  expect(await check()).toEqual([
    {
      check: 'broken_external_ref',
      companyId,
      detail: `runrunit attachment 9001 → ${missing}, which does not exist`,
    },
  ]);
});

test('a notification naming a comment or chain item that is gone', async () => {
  const missingComment = newId();
  await db.insert(notifications).values({
    companyId,
    userId,
    kind: 'mention',
    taskId,
    eventId: newId(),
    data: { commentId: missingComment },
    createdAt: new Date(),
  });

  expect(await kinds()).toEqual(['broken_notification_ref']);
});

test('an attachment row without its file, and a file without a row', async () => {
  const withoutFile = newId();
  const withoutRow = newId();
  await attachment(withoutFile);
  await writeFile(join(filesDir, withoutRow), 'x');

  const problems = await check();

  expect(problems.map((problem) => problem.check).sort()).toEqual([
    'attachment_without_file',
    'file_without_attachment',
  ]);
  expect(problems.find((problem) => problem.check === 'file_without_attachment')!.detail).toContain(
    withoutRow,
  );
});

test("a person's photo counts as a used file; a photo without its file is listed", async () => {
  const photo = newId();
  const lostPhoto = newId();
  await writeFile(join(filesDir, photo), 'x');
  await db
    .update(users)
    .set({ avatarFileKey: photo, avatarContentType: 'image/png' })
    .where(eq(users.id, userId));

  expect(await check()).toEqual([]);

  await db.update(users).set({ avatarFileKey: lostPhoto }).where(eq(users.id, userId));
  const problems = await check();

  expect(problems.map((problem) => problem.check).sort()).toEqual([
    'file_without_attachment',
    'photo_without_file',
  ]);
  expect(problems.find((problem) => problem.check === 'photo_without_file')!.detail).toContain(
    lostPhoto,
  );
});

test('a counter behind the highest number used, deleted numbers included', async () => {
  await db
    .insert(deletedTasks)
    .values({ taskId: newId(), companyId, number: 5, title: 'Apagada', deletedAt: new Date() });

  expect(await check()).toEqual([
    {
      check: 'counter_behind',
      companyId,
      detail: 'task counter is at 1, but #5 is already used',
    },
  ]);
});

test('a counter missing while the company has tasks', async () => {
  await db.delete(taskCounters).where(eq(taskCounters.companyId, companyId));

  expect(await kinds()).toEqual(['counter_behind']);
});

test('history of a row that is gone without its deletion event', async () => {
  const vanishedTask = newId();
  const deletedComment = newId();
  const commentOfDeletedTask = newId();
  const deletedTask = newId();
  await event('task.created', 'task', vanishedTask, { number: 2 });
  // Gone with its own deletion event: fine.
  await event('comment.created', 'comment', deletedComment, { taskId });
  await event('comment.deleted', 'comment', deletedComment, { taskId });
  // Gone with its task, which has a deletion event: fine.
  await event('comment.created', 'comment', commentOfDeletedTask, { taskId: deletedTask });
  await event('task.deleted', 'task', deletedTask, { number: 3 });
  await db.update(taskCounters).set({ lastNumber: 3 });

  expect(await check()).toEqual([
    {
      check: 'event_entity_gone',
      companyId,
      detail: `task ${vanishedTask} is gone, but no task.deleted event says so`,
    },
  ]);
});

test('a file gone with its deleted comment is not reported, linked either way', async () => {
  // Before 0017 a deleted comment wrote only `comment.deleted`; the migration then purged its
  // files, which have no `attachment.deleted` of their own.
  const uploadedOntoComment = newId();
  const linkedByComment = newId();
  const firstComment = newId();
  const secondComment = newId();
  await event('attachment.created', 'attachment', uploadedOntoComment, {
    after: { taskId, commentId: firstComment },
  });
  await event('comment.deleted', 'comment', firstComment, { taskId });
  await event('attachment.created', 'attachment', linkedByComment, {
    after: { taskId, commentId: null },
  });
  await event('comment.created', 'comment', secondComment, {
    after: { taskId, attachmentIds: [linkedByComment] },
  });
  await event('comment.deleted', 'comment', secondComment, { taskId });

  expect(await check()).toEqual([]);
});

test('a file gone while its comment is still there is reported', async () => {
  const fileId = newId();
  const commentId = newId();
  await db
    .insert(taskComments)
    .values({ id: commentId, companyId, taskId, authorId: userId, body: 'oi', mentions: [] });
  await event('comment.created', 'comment', commentId, { after: { taskId } });
  await event('attachment.created', 'attachment', fileId, { after: { taskId, commentId } });

  expect(await check()).toEqual([
    {
      check: 'event_entity_gone',
      companyId,
      detail: `attachment ${fileId} is gone, but no attachment.deleted event says so`,
    },
  ]);
});

test('a live comment is not reported', async () => {
  const commentId = newId();
  await db.insert(taskComments).values({
    id: commentId,
    companyId,
    taskId,
    authorId: userId,
    body: 'oi',
    mentions: [],
  });
  await event('comment.created', 'comment', commentId, { taskId });

  expect(await check()).toEqual([]);
});
