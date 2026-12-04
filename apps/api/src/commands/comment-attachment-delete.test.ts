// Deleting a comment or a file (spec §28): the row goes with what belongs only to it, each file
// gets its `attachment.deleted` naming the key the worker is to remove from disk, and a notification for something
// already gone is skipped instead of failing (and blocking the outbox) forever.
import { attachments, events, notifications, taskComments, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { createAttachment, deleteAttachment } from './attachments.js';
import { deleteComment } from './comments.js';
import { systemActor } from './companies.js';
import { createNotifications } from './notifications.js';
import { deleteTask } from './task-delete.js';

let db: Db;
let drop: () => Promise<void>;
let world: TaskWorld;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  world = await createTaskWorld(db);
});

afterAll(async () => {
  await drop();
});

const lastEventOf = async (entityId: string) =>
  (await db.select().from(events).where(eq(events.entityId, entityId)).orderBy(asc(events.seq))).at(
    -1,
  );

const upload = (number: number, commentId: string | null) =>
  world.run(createAttachment, {
    number,
    commentId,
    fileKey: newId(),
    fileName: 'print.png',
    contentType: 'image/png',
    sizeBytes: 10,
  });

const notify = (taskId: string, data: { commentId?: string } = {}) =>
  world.run(
    createNotifications,
    {
      sourceEventId: newId(),
      items: [
        {
          userId: world.member.id,
          kind: data.commentId ? 'comment' : 'assigned',
          taskId,
          actorId: world.admin.id,
          data,
        },
      ],
    },
    systemActor(world.admin.companyId),
  );

describe('deleting a comment', () => {
  test('choosing both deletes the original and its main-task copy, with history for each', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);
    const originalId = await world.comment(followup.number, 'Both sides', { alsoOnMain: true });
    const [copy] = await db
      .select()
      .from(taskComments)
      .where(eq(taskComments.copyOfCommentId, originalId));
    await world.run(deleteComment, { id: originalId, scope: 'both' });
    expect(await db.select().from(taskComments).where(eq(taskComments.id, copy!.id))).toEqual([]);
    expect((await lastEventOf(originalId))!.type).toBe('comment.deleted');
    expect((await lastEventOf(copy!.id))!.type).toBe('comment.deleted');
  });
  test('removes it, its files and the notifications about it', async () => {
    const task = await world.newTask();
    const commentId = await world.comment(task.number);
    const file = await upload(task.number, commentId);
    await notify(task.id, { commentId });

    await world.run(deleteComment, { id: commentId });

    expect(await db.select().from(taskComments).where(eq(taskComments.id, commentId))).toEqual([]);
    expect(await db.select().from(attachments).where(eq(attachments.id, file.id))).toEqual([]);
    expect(await db.select().from(notifications).where(eq(notifications.taskId, task.id))).toEqual(
      [],
    );
    expect(await lastEventOf(commentId)).toMatchObject({
      type: 'comment.deleted',
      payload: { taskId: task.id },
    });
  });

  test('writes attachment.deleted for each of its files, so the task log shows them removed', async () => {
    const task = await world.newTask();
    const commentId = await world.comment(task.number);
    const first = await upload(task.number, commentId);
    const second = await upload(task.number, commentId);

    await world.run(deleteComment, { id: commentId });

    for (const file of [first, second]) {
      expect(await lastEventOf(file.id)).toMatchObject({
        type: 'attachment.deleted',
        entityType: 'attachment',
        payload: { taskId: task.id, fileKey: file.fileKey },
      });
    }
    expect((await lastEventOf(commentId))!.payload).toEqual({ taskId: task.id });
  });

  test('leaves notifications of another company alone', async () => {
    const task = await world.newTask();
    const commentId = await world.comment(task.number);
    // Written by hand: another company's notification naming the same comment id.
    const other = await createTaskWorld(db);
    const otherTask = await other.newTask();
    await db.insert(notifications).values({
      companyId: other.admin.companyId,
      userId: other.admin.id,
      kind: 'comment',
      taskId: otherTask.id,
      eventId: newId(),
      data: { commentId },
      createdAt: new Date(),
    });

    await world.run(deleteComment, { id: commentId });

    expect(
      await db.select().from(notifications).where(eq(notifications.taskId, otherTask.id)),
    ).toHaveLength(1);
  });

  test('leaves its copy on the main task, cut from the original', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);
    const originalId = await world.comment(followup.number, 'Nas duas', { alsoOnMain: true });

    await world.run(deleteComment, { id: originalId });

    const onMain = await db.select().from(taskComments).where(eq(taskComments.taskId, main.id));
    expect(onMain).toMatchObject([{ body: 'Nas duas', copyOfCommentId: null }]);
  });
});

describe('deleting a file', () => {
  test('removes its row; attachment.deleted names the file key for the worker', async () => {
    const task = await world.newTask();
    const file = await upload(task.number, null);

    await world.run(deleteAttachment, { id: file.id });

    expect(await db.select().from(attachments).where(eq(attachments.id, file.id))).toEqual([]);
    expect(await lastEventOf(file.id)).toMatchObject({
      type: 'attachment.deleted',
      payload: { taskId: task.id, fileKey: file.fileKey },
    });
  });
});

describe('notifications for something already deleted', () => {
  test('a notification about a deleted task is skipped, not an error', async () => {
    const task = await world.newTask();
    await world.run(deleteTask, { number: task.number });

    await expect(notify(task.id)).resolves.toEqual([]);
  });

  test('a notification about a deleted comment is skipped, not an error', async () => {
    const task = await world.newTask();
    const commentId = await world.comment(task.number);
    await world.run(deleteComment, { id: commentId });

    await expect(notify(task.id, { commentId })).resolves.toEqual([]);
  });
});
