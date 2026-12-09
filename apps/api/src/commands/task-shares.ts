// Compartilhar (owner request 2026-12-09): someone who sees a task sends it, with an optional note,
// to other people of the company. Each receiver gets a `task_shares` row and the task in their own
// tabs, where it glows until they open it (`tasks.markShareOpened`); the worker rings their bell
// (`shared`). A share grants nothing: a receiver who cannot see the task becomes its follower, the
// same way and by the same rule as Seguidores (only someone who sees the task's board may add
// followers), and only when the sender agreed (`addAsFollowers`; else a 409 `needs_followers`
// naming them, so the web app can ask). Guests may not share: they see no other people.
import { actorsWhoSeeTask, taskShares, users, type Tx } from '@rr/db';
import { AppError, normalisePreferences, shareTaskBody, type Actor } from '@rr/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { unopenedSharedTaskNumbers, withSharedTab } from './shared-tabs.js';
import { startFollowing } from './task-followers.js';
import { assertSeesBoardOfTask, numberInput, visibleTaskByNumber } from './tasks.js';
import { userActor } from './users.js';

export type ShareTaskResult = {
  sharedWith: { id: string; name: string; addedAsFollower: boolean }[];
};

type Receiver = { id: string; name: string; companyId: string; role: Actor['role'] & string };

/** The person behind the actor; only people share and open shares. */
function senderOf(actor: Actor): string {
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  return actor.userId;
}

/**
 * The receivers as the database spells them, in the order asked. Anyone who is not an active
 * person of the actor's company, a bot or the sender → 422 `invalid_share_person`.
 */
async function receiversOf(tx: Tx, actor: Actor, senderId: string, userIds: string[]) {
  const rows = await tx
    .select({ id: users.id, name: users.name, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        inArray(users.id, userIds),
        eq(users.companyId, actor.companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id.toUpperCase(), row]));
  return userIds.map((userId) => {
    const receiver = byId.get(userId.toUpperCase());
    if (!receiver || receiver.id === senderId) {
      throw new AppError('invalid_share_person', 422, { userId });
    }
    return receiver as Receiver;
  });
}

/** The receivers who cannot see the task now. */
async function receiversWhoCannotSee(tx: Tx, receivers: Receiver[], taskId: string) {
  const actors = receivers.map((receiver) => userActor(receiver));
  const seeing = await actorsWhoSeeTask(tx, actors, taskId);
  return receivers.filter((_, index) => !seeing.has(actors[index]!));
}

/** Puts the task into the receiver's stored tabs; nothing changes when it is there already. */
async function addSharedTab(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  userId: string,
  taskNumber: number,
): Promise<void> {
  const [row] = await tx
    .select({ preferences: users.preferences })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  const current = normalisePreferences(row!.preferences);
  const unopened = await unopenedSharedTaskNumbers(tx, userId);
  const taskTabs = withSharedTab(current.taskTabs, taskNumber, unopened);
  if (taskTabs.join() === current.taskTabs.join()) return;

  await tx
    .update(users)
    .set({ preferences: { ...current, taskTabs }, updatedAt: ctx.now })
    .where(eq(users.id, userId));
  io.emit({
    type: 'user.preferences_updated',
    entityType: 'user',
    entityId: userId,
    payload: { before: { taskTabs: current.taskTabs }, after: { taskTabs } },
  });
}

/**
 * Shares the task. Input: `{ number, userIds, note?, addAsFollowers? }`. A task the actor cannot
 * see → `not_found`; a guest or a non-person → `forbidden`; a receiver who cannot receive →
 * `invalid_share_person`; receivers who cannot see the task without `addAsFollowers` →
 * `needs_followers`; with it, an actor who sees the task only as a follower → `forbidden`
 * (`follower_only`). Emits `task.follower_added` (viaShare) per new follower,
 * `user.preferences_updated` per receiver whose tabs changed, then `task.shared`.
 */
export const shareTask = defineCommand({
  name: 'tasks.share',
  input: shareTaskBody.safeExtend({ number: numberInput }),
  async run(tx, ctx, input, io): Promise<ShareTaskResult> {
    const { actor } = ctx;
    const task = await visibleTaskByNumber(tx, actor, input.number);
    const senderId = senderOf(actor);
    if (actor.role === 'guest') {
      throw new AppError('forbidden', 403, undefined, 'A guest may not share tasks');
    }
    const receivers = await receiversOf(tx, actor, senderId, input.userIds);

    const unseen = await receiversWhoCannotSee(tx, receivers, task.id);
    if (unseen.length > 0 && !input.addAsFollowers) {
      throw new AppError('needs_followers', 409, { userIds: unseen.map((person) => person.id) });
    }
    if (unseen.length > 0) await assertSeesBoardOfTask(tx, actor, task.id);
    for (const person of unseen) {
      await startFollowing(tx, ctx.now, io, task.id, person.id, { viaShare: true });
    }

    const note = input.note?.trim() || null;
    const shares = await tx
      .insert(taskShares)
      .values(
        receivers.map((receiver) => ({
          companyId: task.companyId,
          taskId: task.id,
          sharedWithUserId: receiver.id,
          sharedByUserId: senderId,
          note,
          sharedAt: ctx.now,
        })),
      )
      .returning({ id: taskShares.id, userId: taskShares.sharedWithUserId });
    for (const receiver of receivers) {
      await addSharedTab(tx, ctx, io, receiver.id, task.number);
    }
    io.emit({
      type: 'task.shared',
      entityType: 'task',
      entityId: task.id,
      payload: {
        after: {
          shares: shares.map((share) => ({ shareId: share.id, userId: share.userId })),
          note,
        },
      },
    });

    const unseenIds = new Set(unseen.map((person) => person.id));
    return {
      sharedWith: receivers.map((receiver) => ({
        id: receiver.id,
        name: receiver.name,
        addedAsFollower: unseenIds.has(receiver.id),
      })),
    };
  },
});

/**
 * The actor opened (or closed) the tab of a task shared with them: its unopened shares stop
 * glowing. Input: `{ number }`. A task the actor cannot see → `not_found`. Nothing unopened →
 * nothing written, no event. Emits `task.share_opened`.
 */
export const markShareOpened = defineCommand({
  name: 'tasks.markShareOpened',
  input: z.strictObject({ number: numberInput }),
  async run(tx, ctx, input, io): Promise<void> {
    const { actor } = ctx;
    const task = await visibleTaskByNumber(tx, actor, input.number);
    const userId = senderOf(actor);
    const opened = await tx
      .update(taskShares)
      .set({ openedAt: ctx.now })
      .where(
        and(
          eq(taskShares.taskId, task.id),
          eq(taskShares.sharedWithUserId, userId),
          isNull(taskShares.openedAt),
        ),
      )
      .returning({ id: taskShares.id });
    if (opened.length === 0) return;
    io.emit({
      type: 'task.share_opened',
      entityType: 'task',
      entityId: task.id,
      payload: { after: { userId, shareIds: opened.map((share) => share.id) } },
    });
  },
});
