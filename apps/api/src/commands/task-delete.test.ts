// Deleting a task (spec §28): the row and everything that belongs only to it go in one
// transaction; the history stays in `events`, with a snapshot a person can read without the row;
// the number is never given out again; links from other tasks are cut, never left dangling.
import {
  attachments,
  deletedTasks,
  events,
  externalRefs,
  notifications,
  taskAssignees,
  taskComments,
  taskCounters,
  taskFollowups,
  tasks,
  taskTags,
  type Db,
} from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { createAttachment } from './attachments.js';
import { nextFollowupAfter } from './chain.js';
import { systemActor } from './companies.js';
import { createNotifications } from './notifications.js';
import { createTag, setTaskTags } from './tags.js';
import { deleteTask } from './task-delete.js';
import { createTask } from './tasks.js';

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

const eventsOf = (entityId: string) =>
  db.select().from(events).where(eq(events.entityId, entityId)).orderBy(asc(events.seq));

const rowsOf = async (taskId: string) => ({
  task: await db.select().from(tasks).where(eq(tasks.id, taskId)),
  comments: await db.select().from(taskComments).where(eq(taskComments.taskId, taskId)),
  attachments: await db.select().from(attachments).where(eq(attachments.taskId, taskId)),
  assignees: await db.select().from(taskAssignees).where(eq(taskAssignees.taskId, taskId)),
  tags: await db.select().from(taskTags).where(eq(taskTags.taskId, taskId)),
  chain: await db.select().from(taskFollowups).where(eq(taskFollowups.taskId, taskId)),
  notifications: await db.select().from(notifications).where(eq(notifications.taskId, taskId)),
  externalRefs: await db.select().from(externalRefs).where(eq(externalRefs.internalId, taskId)),
});

/** A task with one of everything that can hang off a task. */
async function fullTask() {
  const { admin, member, run } = world;
  const task = await world.newTask({
    title: 'Tarefa completa',
    typeId: world.revisaoTypeId,
    assigneeIds: [member.id],
    followups: [{ typeId: world.testeTypeId }],
  });
  const tag = await run(createTag, { name: `Urgente ${newId()}` });
  await run(setTaskTags, { number: task.number, tagIds: [tag.id] });
  const commentId = await world.comment(task.number, 'Com anexo');
  const file = { contentType: 'image/png', sizeBytes: 10 };
  const onComment = await run(createAttachment, {
    number: task.number,
    commentId,
    fileKey: newId(),
    fileName: 'print.png',
    ...file,
  });
  const onTask = await run(createAttachment, {
    number: task.number,
    commentId: null,
    fileKey: newId(),
    fileName: 'planilha.png',
    ...file,
  });
  await run(
    createNotifications,
    {
      sourceEventId: newId(),
      items: [
        { userId: member.id, kind: 'assigned', taskId: task.id, actorId: admin.id, data: {} },
      ],
    },
    systemActor(admin.companyId),
  );
  await db.insert(externalRefs).values({
    companyId: admin.companyId,
    source: 'runrunit',
    entityType: 'task',
    externalId: String(task.number),
    internalId: task.id,
  });
  return { task, fileKeys: [onComment.fileKey, onTask.fileKey].sort() };
}

describe('deleting a task', () => {
  test('removes the row and everything that belongs only to it', async () => {
    const { task } = await fullTask();
    const before = await rowsOf(task.id);
    expect(Object.values(before).every((rows) => rows.length > 0)).toBe(true);

    await world.run(deleteTask, { number: task.number });

    const after = await rowsOf(task.id);
    for (const [table, rows] of Object.entries(after)) expect([table, rows]).toEqual([table, []]);
  });

  test('writes a task.deleted snapshot a person can read without the row', async () => {
    const { task, fileKeys } = await fullTask();

    await world.run(deleteTask, { number: task.number });

    const deleted = (await eventsOf(task.id)).at(-1)!;
    expect(deleted.type).toBe('task.deleted');
    expect(deleted.payload).toEqual({
      number: task.number,
      // The board it was on: the live connection tells the people who could see that board.
      boardId: world.boardId,
      snapshot: {
        title: 'Tarefa completa',
        boardName: 'Produto',
        stageName: 'Backlog',
        projectName: 'Projeto de Teste',
        typeName: 'Revisão',
        assignees: [{ userId: world.member.id, name: world.member.name }],
        createdBy: { userId: world.admin.id, name: world.admin.name },
        createdAt: expect.any(String),
        commentsDeleted: 1,
        attachmentsDeleted: 2,
      },
      fileKeys,
    });
  });

  test('leaves the task’s earlier events exactly as they were', async () => {
    const { task } = await fullTask();
    const earlier = await eventsOf(task.id);

    await world.run(deleteTask, { number: task.number });

    const now = await eventsOf(task.id);
    expect(now.slice(0, -1)).toEqual(earlier);
    expect(now).toHaveLength(earlier.length + 1);
  });

  test('records the number in deleted_tasks, so it is never given out again', async () => {
    const task = await world.newTask({ title: 'Vai embora' });
    await world.run(deleteTask, { number: task.number });

    const [record] = await db.select().from(deletedTasks).where(eq(deletedTasks.taskId, task.id));
    expect(record).toMatchObject({ number: task.number, title: 'Vai embora' });

    // Even with the counter row gone, the next number comes after the deleted one.
    await db.delete(taskCounters).where(eq(taskCounters.companyId, world.admin.companyId));
    const next = await world.newTask();
    expect(next.number).toBeGreaterThan(task.number);
    await expect(
      world.run(createTask, {
        boardId: world.boardId,
        projectId: world.projectId,
        title: 'Mesmo número',
        number: task.number,
      }),
    ).rejects.toMatchObject({ code: 'conflict', status: 409 });
  });
});

describe('links from other tasks to a deleted task', () => {
  test('a task created from it keeps the number as plain text and loses the link', async () => {
    const origin = await world.newTask({ title: 'Origem' });
    const child = await world.newTask({ title: 'Filha', createdFromNumber: origin.number });

    await world.run(deleteTask, { number: origin.number });

    const [row] = await db.select().from(tasks).where(eq(tasks.id, child.id));
    expect(row).toMatchObject({ createdFromTaskId: null, createdFromTaskNumber: origin.number });
    expect((await eventsOf(child.id)).at(-1)).toMatchObject({
      type: 'task.link_cut',
      payload: { link: 'created_from', deletedTaskNumber: origin.number },
    });
  });

  test('follow-ups of a deleted main task become tasks of their own; its chain goes', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);

    await world.run(deleteTask, { number: main.number });

    const [row] = await db.select().from(tasks).where(eq(tasks.id, followup.id));
    expect(row!.mainTaskId).toBeNull();
    expect(await db.select().from(taskFollowups).where(eq(taskFollowups.taskId, main.id))).toEqual(
      [],
    );
    expect((await eventsOf(followup.id)).at(-1)).toMatchObject({
      type: 'task.link_cut',
      payload: { link: 'main_task', deletedTaskNumber: main.number },
    });
  });

  test('reminders on its follow-ups about its chain go; nothing of another company is touched', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);
    const [, nextItem] = await db
      .select()
      .from(taskFollowups)
      .where(eq(taskFollowups.taskId, main.id))
      .orderBy(asc(taskFollowups.position));
    const reminder = {
      userId: world.admin.id,
      kind: 'followup_pending' as const,
      taskId: followup.id,
      actorId: null,
      data: { followupId: nextItem!.id },
    };
    await world.run(
      createNotifications,
      { sourceEventId: newId(), items: [reminder] },
      systemActor(world.admin.companyId),
    );
    // Another company's notification naming the same id in its data (ids never repeat in
    // practice; this one is written by hand to show the delete looks only at its own company).
    const other = await createTaskWorld(db);
    const otherTask = await other.newTask();
    await db.insert(notifications).values({
      companyId: other.admin.companyId,
      userId: other.admin.id,
      kind: 'followup_pending',
      taskId: otherTask.id,
      eventId: newId(),
      data: { followupId: nextItem!.id },
      createdAt: new Date(),
    });

    await world.run(deleteTask, { number: main.number });

    expect(
      await db.select().from(notifications).where(eq(notifications.taskId, followup.id)),
    ).toEqual([]);
    expect(
      await db.select().from(notifications).where(eq(notifications.taskId, otherTask.id)),
    ).toHaveLength(1);
  });

  test('deleting a follow-up puts its chain step back to pending, offered again', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);
    const [item] = await db
      .select()
      .from(taskFollowups)
      .where(eq(taskFollowups.createdTaskId, followup.id));

    await world.run(deleteTask, { number: followup.number });

    const [pending] = await db.select().from(taskFollowups).where(eq(taskFollowups.id, item!.id));
    expect(pending!.createdTaskId).toBeNull();
    const [mainRow] = await db.select().from(tasks).where(eq(tasks.id, main.id));
    expect(await nextFollowupAfter(db, mainRow!)).toMatchObject({ id: item!.id });
    expect((await eventsOf(main.id)).at(-1)).toMatchObject({
      type: 'task.link_cut',
      payload: { link: 'followup', deletedTaskNumber: followup.number, followupId: item!.id },
    });
  });

  test('a comment copied to the main task stays there when the follow-up is deleted', async () => {
    const main = await world.chainedTask();
    const followup = await world.deliverAndCreateFollowup(main.number);
    const originalId = await world.comment(followup.number, 'Vale para as duas', {
      alsoOnMain: true,
    });

    await world.run(deleteTask, { number: followup.number });

    const onMain = await db.select().from(taskComments).where(eq(taskComments.taskId, main.id));
    expect(onMain).toHaveLength(1);
    expect(onMain[0]).toMatchObject({ body: 'Vale para as duas', copyOfCommentId: null });
    expect(await db.select().from(taskComments).where(eq(taskComments.id, originalId))).toEqual([]);
  });
});
