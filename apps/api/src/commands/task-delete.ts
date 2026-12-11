// Deleting a task (spec §28): the task row and everything that belongs only to it go in one
// transaction, and its history stays in `events`.
//
// What happens, in order, while holding the task row:
// 1. A snapshot of the task, by name, for the `task.deleted` event (the row will be gone).
// 2. Links from other tasks are cut, each with a `task.link_cut` event on the task that keeps
//    living: tasks created from it keep its number as plain text, its follow-ups become tasks of
//    their own, and the chain step it was the follow-up of is pending again.
// 3. What no foreign key can reach is removed by hand: external refs, and `followup_pending`
//    notifications on its follow-ups that name one of its chain items.
// 4. Its number goes into `deleted_tasks`, so it is never given out again.
// 5. The row is deleted; the foreign keys (`ON DELETE CASCADE`) take its assignees, tags, chain,
//    comments, files and notifications with it, and clear comment copies made from it elsewhere.
//
// Files on disk are not touched here: a transaction cannot take back a removed file. The event
// lists them (`fileKeys`), and the worker removes them after commit (apps/worker/src/files.ts).
//
// Locks: the task, then the other tasks whose links are cut, then the chain item of another task
// it was created for. Two related tasks deleted at once can wait for each other; PostgreSQL then breaks
// the deadlock and `executeCommand` runs the loser again, which finds its links already cut.
import {
  attachments,
  boards,
  boardStages,
  deletedTasks,
  externalRefs,
  notifications,
  projects,
  taskAssignees,
  taskComments,
  taskFollowups,
  tasks,
  taskTypes,
  users,
  type Tx,
} from '@rr/db';
import type { EventPayload } from '@rr/shared';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type Emit } from './bus.js';
import { assertCan } from './permissions.js';
import {
  assertSeesBoardOfTask,
  lockTask,
  numberInput,
  visibleTaskByNumber,
  type TaskRow,
} from './tasks.js';

type TaskSnapshot = NonNullable<EventPayload<'task.deleted'>['snapshot']>;

/** The name of one row, or null when there is no row to name. */
async function nameOf(
  tx: Tx,
  table: typeof boards | typeof boardStages | typeof projects | typeof taskTypes,
  id: string | null,
): Promise<string | null> {
  if (id === null) return null;
  const [row] = await tx.select({ name: table.name }).from(table).where(eq(table.id, id));
  return row?.name ?? null;
}

/** What `task.deleted` keeps of the task, read before anything is removed. */
async function snapshotOf(tx: Tx, task: TaskRow): Promise<TaskSnapshot> {
  const assignees = await tx
    .select({ userId: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(users, eq(users.id, taskAssignees.userId))
    .where(eq(taskAssignees.taskId, task.id))
    .orderBy(asc(taskAssignees.position));
  const [creator] =
    task.createdBy === null
      ? []
      : await tx
          .select({ userId: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, task.createdBy));
  const [comments] = await tx
    .select({ total: count() })
    .from(taskComments)
    .where(eq(taskComments.taskId, task.id));
  const [files] = await tx
    .select({ total: count() })
    .from(attachments)
    .where(eq(attachments.taskId, task.id));
  return {
    title: task.title,
    boardName: (await nameOf(tx, boards, task.boardId)) ?? '',
    stageName: (await nameOf(tx, boardStages, task.stageId)) ?? '',
    projectName: await nameOf(tx, projects, task.projectId),
    typeName: await nameOf(tx, taskTypes, task.typeId),
    assignees,
    createdBy: creator ?? null,
    createdAt: task.createdAt.toISOString(),
    commentsDeleted: comments?.total ?? 0,
    attachmentsDeleted: files?.total ?? 0,
  };
}

/** The files of the task's attachments, each once, sorted: for the worker to remove. */
async function fileKeysOf(tx: Tx, taskId: string): Promise<string[]> {
  const rows = await tx
    .select({ fileKey: attachments.fileKey })
    .from(attachments)
    .where(eq(attachments.taskId, taskId));
  return [...new Set(rows.map((row) => row.fileKey))].sort();
}

function linkCut(emit: Emit, taskId: string, payload: EventPayload<'task.link_cut'>) {
  emit({ type: 'task.link_cut', entityType: 'task', entityId: taskId, payload });
}

/** Tasks created from the deleted one keep its number as plain text, without the link. */
async function cutCreatedFrom(tx: Tx, emit: Emit, deleted: TaskRow, now: Date) {
  const children = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.createdFromTaskId, deleted.id))
    .orderBy(asc(tasks.number))
    .for('update');
  for (const child of children) {
    await tx
      .update(tasks)
      .set({ createdFromTaskId: null, createdFromTaskNumber: deleted.number, updatedAt: now })
      .where(eq(tasks.id, child.id));
    linkCut(emit, child.id, { link: 'created_from', deletedTaskNumber: deleted.number });
  }
}

/**
 * The follow-ups of a deleted main task become tasks of their own: its chain goes with it, so
 * there is nothing left for them to be steps of. Their titles still carry its number.
 */
async function cutMainTask(tx: Tx, emit: Emit, deleted: TaskRow, now: Date): Promise<string[]> {
  const followups = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.mainTaskId, deleted.id))
    .orderBy(asc(tasks.number))
    .for('update');
  for (const followup of followups) {
    await tx
      .update(tasks)
      .set({ mainTaskId: null, updatedAt: now })
      .where(eq(tasks.id, followup.id));
    linkCut(emit, followup.id, { link: 'main_task', deletedTaskNumber: deleted.number });
  }
  return followups.map((followup) => followup.id);
}

/**
 * A deleted follow-up leaves its chain step pending again, so the chain can create it anew: the
 * step was never done. The main task's log says which task it was.
 */
async function cutChainStep(tx: Tx, emit: Emit, deleted: TaskRow) {
  const [item] = await tx
    .select({ id: taskFollowups.id, mainTaskId: taskFollowups.taskId })
    .from(taskFollowups)
    .where(eq(taskFollowups.createdTaskId, deleted.id))
    .for('update');
  if (!item) return;
  await tx.update(taskFollowups).set({ createdTaskId: null }).where(eq(taskFollowups.id, item.id));
  linkCut(emit, item.mainTaskId, {
    link: 'followup',
    deletedTaskNumber: deleted.number,
    followupId: item.id,
  });
}

/**
 * What points at the task, its comments, files or chain items without a foreign key: the
 * importer's external refs, and `followup_pending` reminders naming one of its chain items. A
 * reminder is on the task whose delivery offered the step: the main task itself (its own
 * notifications go by foreign key) or one of its follow-ups, `followupIds`. So the search reads
 * only those tasks' notifications (their foreign-key index), never every company's.
 */
async function removeUnlinkedReferences(tx: Tx, task: TaskRow, followupIds: string[]) {
  const commentIds = (
    await tx
      .select({ id: taskComments.id })
      .from(taskComments)
      .where(eq(taskComments.taskId, task.id))
  ).map((row) => row.id);
  const fileIds = (
    await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.taskId, task.id))
  ).map((row) => row.id);
  await tx
    .delete(externalRefs)
    .where(
      and(
        eq(externalRefs.companyId, task.companyId),
        inArray(externalRefs.internalId, [task.id, ...commentIds, ...fileIds]),
      ),
    );

  if (followupIds.length === 0) return;
  const itemIds = (
    await tx
      .select({ id: taskFollowups.id })
      .from(taskFollowups)
      .where(eq(taskFollowups.taskId, task.id))
  ).map((row) => row.id);
  if (itemIds.length === 0) return;
  await tx
    .delete(notifications)
    .where(
      and(
        eq(notifications.companyId, task.companyId),
        inArray(notifications.taskId, followupIds),
        eq(notifications.kind, 'followup_pending'),
        inArray(sql`(${notifications.data}->>'followupId')`, itemIds),
      ),
    );
}

/**
 * Deletes a task for good (spec §28). Input: `{ number }`. For whoever sees the task's board and
 * has Excluir tarefas reaching it (its own task, its team's or any; else `forbidden`, with
 * `details.reach` when out of reach), whatever their Editar tarefas; a task the actor cannot see, or already deleted →
 * `not_found`. Emits one `task.link_cut` per link cut (see the top of this file), then
 * `task.deleted` with the snapshot and the file keys. Returns the task as it was.
 */
export const deleteTask = defineCommand({
  name: 'tasks.delete',
  input: z.strictObject({ number: numberInput }),
  async run(tx, ctx, input, io) {
    const found = await visibleTaskByNumber(tx, ctx.actor, input.number);
    // Deleting is not editing: a follower with "pode editar" still may not, and how far Editar
    // tarefas reaches says nothing here.
    await assertSeesBoardOfTask(tx, ctx.actor, found.id);
    const task = await lockTask(tx, found.id);
    await assertCan(tx, ctx.actor, 'tasks.delete', { task });
    const snapshot = await snapshotOf(tx, task);
    const fileKeys = await fileKeysOf(tx, task.id);

    await cutCreatedFrom(tx, io.emit, task, ctx.now);
    const followupIds = await cutMainTask(tx, io.emit, task, ctx.now);
    await cutChainStep(tx, io.emit, task);
    await removeUnlinkedReferences(tx, task, followupIds);

    await tx.insert(deletedTasks).values({
      taskId: task.id,
      companyId: task.companyId,
      number: task.number,
      title: task.title,
      deletedAt: ctx.now,
    });
    await tx.delete(tasks).where(and(eq(tasks.id, task.id), eq(tasks.companyId, task.companyId)));

    io.emit({
      type: 'task.deleted',
      entityType: 'task',
      entityId: task.id,
      payload: { number: task.number, boardId: task.boardId, snapshot, fileKeys },
    });
    return task;
  },
});
