// The worker removes the files of deleted tasks, comments and attachments after the delete has
// committed (spec §28). A file stays while any attachment row still uses its key (a clone's
// copy shares the original's file), and a file it cannot remove is logged, never retried.
import { stat, writeFile } from 'node:fs/promises';
import { attachments, users, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { FileStore } from '@rr/api/src/files/store.js';
import { createTaskWorld, type TaskWorld } from '@rr/api/src/test/task-fixtures.js';
import { newId, type EventType, type StoredEvent } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { createFileCleanupHandler } from './files.js';
import type { DispatcherLogger } from './outbox.js';

let db: Db;
let drop: () => Promise<void>;
let world: TaskWorld;
const filesFolder = useTempDir('files');
let folder: string;
let files: FileStore;
let logged: { message: string; fields?: Record<string, unknown> }[];

const logger: DispatcherLogger = {
  info() {},
  warn() {},
  error(message, fields) {
    logged.push({ message, fields });
  },
};

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  world = await createTaskWorld(db);
});
afterAll(() => drop());

beforeEach(async () => {
  folder = filesFolder.path;
  files = new FileStore(folder);
  logged = [];
});

async function storedFile(): Promise<string> {
  const fileKey = newId();
  await writeFile(files.pathOf(fileKey), 'conteúdo');
  return fileKey;
}

async function exists(fileKey: string): Promise<boolean> {
  return stat(files.pathOf(fileKey)).then(
    () => true,
    () => false,
  );
}

function event(type: EventType, payload: unknown): StoredEvent {
  return {
    id: newId(),
    seq: 1,
    companyId: world.admin.companyId,
    type,
    entityType: 'task',
    entityId: newId(),
    actorType: 'user',
    actorId: world.admin.id,
    causationId: null,
    payload,
    occurredAt: new Date(),
    dispatchedAt: null,
  };
}

test('the files of a deleted task are removed from disk', async () => {
  const first = await storedFile();
  const second = await storedFile();
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(event('task.deleted', { number: 7, fileKeys: [first, second] }));

  expect(await exists(first)).toBe(false);
  expect(await exists(second)).toBe(false);
});

test('the file of a deleted attachment is removed (a deleted comment writes one per file)', async () => {
  const fileKey = await storedFile();
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(event('attachment.deleted', { taskId: newId(), fileKey }));

  expect(await exists(fileKey)).toBe(false);
});

test('a file another attachment row still uses stays on disk', async () => {
  const shared = await storedFile();
  const task = await world.newTask();
  await db.insert(attachments).values({
    companyId: world.admin.companyId,
    taskId: task.id,
    fileKey: shared,
    fileName: 'copia.txt',
    contentType: 'text/plain',
    sizeBytes: 8,
    uploadedBy: world.admin.id,
    createdAt: new Date(),
  });
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(event('attachment.deleted', { taskId: newId(), fileKey: shared }));

  expect(await exists(shared)).toBe(true);
});

test("a replaced or removed photo's file is removed; the new photo stays", async () => {
  const oldPhoto = await storedFile();
  const newPhoto = await storedFile();
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(
    event('user.photo_changed', { before: { fileKey: oldPhoto }, after: { fileKey: newPhoto } }),
  );

  expect(await exists(oldPhoto)).toBe(false);
  expect(await exists(newPhoto)).toBe(true);
});

test("an old photo someone's profile still uses stays on disk", async () => {
  const photo = await storedFile();
  await db
    .update(users)
    .set({ avatarFileKey: photo, avatarContentType: 'image/png' })
    .where(eq(users.id, world.admin.id));
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(
    event('user.photo_changed', { before: { fileKey: photo }, after: { fileKey: null } }),
  );

  expect(await exists(photo)).toBe(true);
});

test('handling the same deletion twice is fine', async () => {
  const fileKey = await storedFile();
  const handler = createFileCleanupHandler({ db, files, logger });
  const deleted = event('task.deleted', { number: 8, fileKeys: [fileKey] });

  await handler.handle(deleted);
  await handler.handle(deleted);

  expect(await exists(fileKey)).toBe(false);
  expect(logged).toEqual([]);
});

test('a file that cannot be removed is logged and the event still counts as handled', async () => {
  const fileKey = newId();
  // A folder where the file should be: unlink fails with something other than "no such file".
  await import('node:fs/promises').then((fs) => fs.mkdir(files.pathOf(fileKey)));
  const handler = createFileCleanupHandler({ db, files, logger });

  await expect(
    handler.handle(event('task.deleted', { number: 9, fileKeys: [fileKey] })),
  ).resolves.toBeUndefined();

  expect(logged).toHaveLength(1);
  expect(logged[0]!.fields).toMatchObject({ fileKey });
});

test('other events and deletions without files leave the folder alone', async () => {
  const fileKey = await storedFile();
  const handler = createFileCleanupHandler({ db, files, logger });

  await handler.handle(event('task.deleted', { number: 10 }));
  await handler.handle(event('task.created', { number: 11 }));

  expect(await exists(fileKey)).toBe(true);
});
