// Seguidores: following a task, one person per command, like assignees (assignees.ts) and a
// board's teams (board-teams.ts). Any active person of the company may follow a task: following
// lets them read it even on a board they cannot see (packages/db/src/visibility.ts). Bots are not
// people and never follow.
//
// Who may change the list: anyone who sees the task's board, for any person (a guest, who sees
// nobody else, only for itself). Someone who sees the task only as its follower may take only
// themself off; adding anyone is a 403 `follower_only`.
//
// "Pode editar" (`setTaskFollowerEdit`): the task's owner (visibility.ts `canGrantTaskEdit`: its
// creator, its board's admins, company admins) lets one follower edit the task without its board.
import { canGrantTaskEdit, taskFollowers, users, type Tx } from '@rr/db';
import { AppError, idInput, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandIO } from './bus.js';
import { assertSeesBoardOfTask, numberInput, visibleTaskByNumber } from './tasks.js';

export type TaskFollowerRow = { userId: string; name: string; followedAt: Date; canEdit: boolean };

/** The person behind the actor, when it is one. */
function personOf(actor: Actor): string | null {
  return actor.kind === 'user' ? actor.userId : null;
}

function isSelf(actor: Actor, userId: string): boolean {
  return personOf(actor)?.toUpperCase() === userId.toUpperCase();
}

/**
 * The active person of the actor's company, as the database spells them; else `invalid_follower`.
 * Bots are not people: following would widen what their credentials read, so they never follow.
 */
async function activePersonOfCompany(tx: Tx, actor: Actor, userId: string) {
  const [person] = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.companyId, actor.companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    );
  if (!person) throw new AppError('invalid_follower', 422, { userId });
  return person;
}

async function followerRow(tx: Tx, taskId: string, userId: string) {
  const [row] = await tx
    .select()
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, userId)))
    .for('update');
  return row;
}

/**
 * Writes one follower and its `task.follower_added`. The caller has checked who may add whom.
 * `viaShare`: a share (tasks.share) made them a follower; the share's own bell entry tells them.
 */
export async function startFollowing(
  tx: Tx,
  now: Date,
  io: CommandIO,
  taskId: string,
  userId: string,
  options: { viaShare?: true } = {},
): Promise<void> {
  await tx.insert(taskFollowers).values({ taskId, userId, createdAt: now });
  io.emit({
    type: 'task.follower_added',
    entityType: 'task',
    entityId: taskId,
    payload: { after: { userId }, ...(options.viaShare ? { viaShare: true } : {}) },
  });
}

/**
 * Starts `userId` following the task. Input: `{ number, userId }`. A task the actor cannot see →
 * `not_found`; seen only as a follower → `forbidden` (`follower_only`); a guest naming someone
 * else → `forbidden`; not an active person of the company → `invalid_follower`; already following
 * → `conflict`. Emits `task.follower_added`.
 */
export const addTaskFollower = defineCommand({
  name: 'tasks.addFollower',
  input: z.strictObject({ number: numberInput, userId: idInput }),
  async run(tx, ctx, input, io): Promise<TaskFollowerRow> {
    const { actor } = ctx;
    const task = await visibleTaskByNumber(tx, actor, input.number);
    await assertSeesBoardOfTask(tx, actor, task.id);
    if (actor.role === 'guest' && !isSelf(actor, input.userId)) {
      throw new AppError('forbidden', 403, undefined, 'A guest may only follow tasks itself');
    }
    const person = await activePersonOfCompany(tx, actor, input.userId);
    if (await followerRow(tx, task.id, person.id)) {
      throw new AppError('conflict', 409, undefined, 'Already following this task');
    }

    await startFollowing(tx, ctx.now, io, task.id, person.id);
    return { userId: person.id, name: person.name, followedAt: ctx.now, canEdit: false };
  },
});

/**
 * Stops `userId` following the task. Input: `{ number, userId }`. A task the actor cannot see, or
 * someone not following it → `not_found`; someone else, by an actor who sees the task only as a
 * follower → `forbidden` (`follower_only`). Emits `task.follower_removed`.
 */
export const removeTaskFollower = defineCommand({
  name: 'tasks.removeFollower',
  input: z.strictObject({ number: numberInput, userId: idInput }),
  async run(tx, ctx, input, io): Promise<void> {
    const { actor } = ctx;
    const task = await visibleTaskByNumber(tx, actor, input.number);
    const isLeaving = isSelf(actor, input.userId);
    if (!isLeaving) await assertSeesBoardOfTask(tx, actor, task.id);
    if (actor.role === 'guest' && !isLeaving) {
      throw new AppError('forbidden', 403, undefined, 'A guest may only stop following itself');
    }
    const row = await followerRow(tx, task.id, input.userId);
    if (!row) throw new AppError('not_found', 404);

    await tx
      .delete(taskFollowers)
      .where(and(eq(taskFollowers.taskId, task.id), eq(taskFollowers.userId, row.userId)));
    io.emit({
      type: 'task.follower_removed',
      entityType: 'task',
      entityId: task.id,
      payload: { before: { userId: row.userId } },
    });
  },
});

/**
 * Gives one follower "pode editar", or takes it back. Input: `{ number, userId, canEdit }`. A task
 * the actor cannot see, or someone not following it → `not_found`; an actor who is not the task's
 * owner (`canGrantTaskEdit`) → `forbidden`. Emits `task.follower_edit_granted` or
 * `task.follower_edit_revoked`; asking for what is already so writes and emits nothing.
 */
export const setTaskFollowerEdit = defineCommand({
  name: 'tasks.setFollowerEdit',
  input: z.strictObject({ number: numberInput, userId: idInput, canEdit: z.boolean() }),
  async run(tx, ctx, input, io): Promise<TaskFollowerRow> {
    const { actor } = ctx;
    const task = await visibleTaskByNumber(tx, actor, input.number);
    if (!(await canGrantTaskEdit(tx, actor, task.id))) {
      throw new AppError('forbidden', 403, { reason: 'not_task_owner' }, 'Only the task’s owner');
    }
    const row = await followerRow(tx, task.id, input.userId);
    if (!row) throw new AppError('not_found', 404);
    const [person] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, row.userId));
    const answer = { userId: row.userId, name: person!.name, followedAt: row.createdAt };
    if (row.canEdit === input.canEdit) return { ...answer, canEdit: row.canEdit };

    await tx
      .update(taskFollowers)
      .set({ canEdit: input.canEdit })
      .where(and(eq(taskFollowers.taskId, task.id), eq(taskFollowers.userId, row.userId)));
    const subject = { entityType: 'task', entityId: task.id } as const;
    if (input.canEdit) {
      io.emit({
        ...subject,
        type: 'task.follower_edit_granted',
        payload: { after: { userId: row.userId } },
      });
    } else {
      io.emit({
        ...subject,
        type: 'task.follower_edit_revoked',
        payload: { before: { userId: row.userId } },
      });
    }
    return { ...answer, canEdit: input.canEdit };
  },
});
