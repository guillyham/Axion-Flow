// Two commands at once on the same rows (spec §28, transactions): each pair queues behind a lock
// this test holds, then races for real. Whatever order PostgreSQL picks, the data ends consistent and
// the log holds exactly the events of what happened. Also: a command that fails halfway leaves
// no rows and no events behind.
import { events, taskComments, taskFollowups, tags, tasks, taskTags, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { AppError, newId } from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { as } from '../test/helpers.js';
import { holdRowLock } from '../test/lock-gate.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { defineCommand, executeCommand } from './bus.js';
import { createStage } from './boards.js';
import { createComment } from './comments.js';
import { createFollowup } from './followups.js';
import { deleteTask } from './task-delete.js';
import { moveTask } from './tasks.js';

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

/** Starts both while `table`'s row `id` is locked, then lets them race. */
async function race<A, B>(
  table: string,
  id: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
) {
  const gate = await holdRowLock(db, table, id);
  const settled = Promise.allSettled([first(), second()]);
  await gate.waitForWaiters(2);
  await gate.release();
  return settled;
}

const eventTypesOf = async (entityId: string) =>
  (
    await db.select().from(events).where(eq(events.entityId, entityId)).orderBy(asc(events.seq))
  ).map((event) => event.type);

const reason = (result: PromiseSettledResult<unknown>) =>
  result.status === 'rejected' ? (result.reason as AppError) : null;

test('delete and comment on the same task: no comment is left on a deleted task', async () => {
  const task = await world.newTask();

  const [deleted, commented] = await race(
    'tasks',
    task.id,
    () => world.run(deleteTask, { number: task.number }),
    () => world.run(createComment, { number: task.number, body: 'Ao mesmo tempo' }),
  );

  expect(deleted.status).toBe('fulfilled');
  expect(await db.select().from(taskComments).where(eq(taskComments.taskId, task.id))).toEqual([]);
  const types = await eventTypesOf(task.id);
  expect(types.filter((type) => type === 'task.deleted')).toHaveLength(1);
  const [deletedEvent] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.deleted')));
  const snapshot = (deletedEvent!.payload as { snapshot: { commentsDeleted: number } }).snapshot;
  if (commented.status === 'fulfilled') {
    // The comment came first: the delete saw it, removed it and counted it.
    expect(snapshot.commentsDeleted).toBe(1);
  } else {
    expect(reason(commented)).toMatchObject({ code: 'not_found' });
    expect(snapshot.commentsDeleted).toBe(0);
  }
});

test('two moves of the same task: both happen, one after the other', async () => {
  const task = await world.newTask();
  const doing = await world.run(createStage, { boardId: world.boardId, name: 'Fazendo' });

  const results = await race(
    'tasks',
    task.id,
    () => world.run(moveTask, { number: task.number, stageId: doing.id }),
    () => world.run(moveTask, { number: task.number, stageId: world.doneId }),
  );

  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  const moves = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')))
    .orderBy(asc(events.seq));
  expect(moves).toHaveLength(2);
  const [firstMove, secondMove] = moves.map((event) => event.payload as Record<string, string>);
  expect(secondMove!.fromStageId).toBe(firstMove!.toStageId);
  const [row] = await db.select().from(tasks).where(eq(tasks.id, task.id));
  expect(row!.stageId).toBe(secondMove!.toStageId);
});

test('delete and move of the same task: the task is gone, with exactly the events that happened', async () => {
  const task = await world.newTask();

  const [deleted, moved] = await race(
    'tasks',
    task.id,
    () => world.run(deleteTask, { number: task.number }),
    () => world.run(moveTask, { number: task.number, stageId: world.doneId }),
  );

  expect(deleted.status).toBe('fulfilled');
  expect(await db.select().from(tasks).where(eq(tasks.id, task.id))).toEqual([]);
  const types = (await eventTypesOf(task.id)).filter((type) => type !== 'task.created');
  if (moved.status === 'fulfilled') {
    expect(types).toEqual(['task.moved', 'task.deleted']);
  } else {
    expect(reason(moved)).toMatchObject({ code: 'not_found' });
    expect(types).toEqual(['task.deleted']);
  }
});

test('the same follow-up created twice at once: one task, the other asker gets 409', async () => {
  const main = await world.chainedTask();
  const { nextFollowup } = await world.run(moveTask, {
    number: main.number,
    stageId: world.doneId,
  });
  const itemId = nextFollowup!.id;

  const results = await race(
    'task_followups',
    itemId,
    () => world.run(createFollowup, { id: itemId }),
    () => world.run(createFollowup, { id: itemId }),
  );

  const statuses = results.map((result) => result.status).sort();
  expect(statuses).toEqual(['fulfilled', 'rejected']);
  expect(results.map(reason).find(Boolean)).toMatchObject({ code: 'already_created' });
  const created = await db.select().from(tasks).where(eq(tasks.mainTaskId, main.id));
  expect(created).toHaveLength(1);
  const [item] = await db.select().from(taskFollowups).where(eq(taskFollowups.id, itemId));
  expect(item!.createdTaskId).toBe(created[0]!.id);
  const followupEvents = await db
    .select()
    .from(events)
    .where(and(eq(events.type, 'followup.created'), eq(events.entityId, created[0]!.id)));
  expect(followupEvents).toHaveLength(1);
});

describe('a command that fails halfway', () => {
  test('leaves no rows and no events behind', async () => {
    const tagId = newId();
    const failingHalfway = defineCommand({
      name: 'test.failsHalfway',
      input: z.strictObject({}),
      async run(tx, ctx, _input, io) {
        await tx.insert(tags).values({ id: tagId, companyId: ctx.actor.companyId, name: tagId });
        io.emit({
          type: 'tag.created',
          entityType: 'tag',
          entityId: tagId,
          payload: { after: { name: tagId, color: null, isArchived: false } },
        });
        // A link to a task that does not exist: the foreign key refuses it.
        await tx.insert(taskTags).values({ taskId: newId(), tagId, createdAt: ctx.now });
      },
    });

    await expect(executeCommand(db, as(world.admin), failingHalfway, {})).rejects.toThrow();

    expect(await db.select().from(tags).where(eq(tags.id, tagId))).toEqual([]);
    expect(
      await db
        .select()
        .from(events)
        .where(inArray(events.entityId, [tagId])),
    ).toEqual([]);
  });
});
