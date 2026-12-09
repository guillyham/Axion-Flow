// Who is told about what (spec §26, delivery 1 A6): the worker reads each event and writes the
// in-app notifications it calls for with the `notifications.create` command, as the system,
// caused by that event. The API's live relay then pushes each new one to its recipient.
//
// The rules:
// - `task.assigned` → the person assigned (`assigned`).
// - `comment.created` → the task's assignees and its creator (`comment`), and each person
//   mentioned (`mention`, instead of `comment` for that person). A comment copied to the main task
//   of a chain is two events: the original tells the follow-up's people and the mentioned; the copy
//   tells only the main task's people who were not told already, so nobody hears of it twice.
// - `task.moved` into a `done` stage that is not aborted from one that is not `done`
//   (`offersNextFollowup`), when the chain's next follow-up is still to be created → the person who delivered it (`followup_pending`). The chain is read when the
//   event is handled: a follow-up created in the meantime is no longer waiting.
// - `task.follower_added` → the person made a follower (`follower_added`), while they still follow
//   the task when the event is handled: someone taken off in the meantime is not told. Taking a
//   follower off tells nobody. Followers are not told about comments.
// - `task.updated` that makes a task urgent → the task's assignees and its creator (`urgent`),
//   while the task is still urgent when the event is handled (owner request 2026-12-08). Taking
//   the urgency off tells nobody.
// - `task.shared` → each person the task was shared with (`shared`), with the sender's note. A
//   share that made someone a follower (`task.follower_added` with `viaShare`) adds no
//   `follower_added`: they hear of it once.
// - Your own actions never notify you, except `followup_pending`, which is a reminder to you.
// - Only active people of the company are told.
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { nextFollowupAfter, offersNextFollowup } from '@rr/api/src/commands/chain.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { createNotifications, type NotificationItem } from '@rr/api/src/commands/notifications.js';
import { boardStages, taskAssignees, taskFollowers, tasks, users, type Db } from '@rr/db';
import type { EventPayload, StoredEvent } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { EventHandler } from './outbox.js';

/** The person behind the event, or null when something else (a token, the system) did it. */
function personOf(event: StoredEvent): string | null {
  return event.actorType === 'user' ? event.actorId : null;
}

/** The task, or null when it was deleted since the event. */
async function liveTask(db: Db, taskId: string) {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  return task ?? null;
}

/** The task's assignees and its creator, each once. Empty for a deleted task. */
async function peopleOnTask(db: Db, taskId: string): Promise<Set<string>> {
  const task = await liveTask(db, taskId);
  if (!task) return new Set();
  const assignees = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, taskId));
  const people = new Set(assignees.map((row) => row.userId));
  if (task.createdBy !== null) people.add(task.createdBy);
  return people;
}

function assignedRule(event: StoredEvent): NotificationItem[] {
  const { userId } = event.payload as EventPayload<'task.assigned'>;
  return [
    {
      userId,
      kind: 'assigned',
      taskId: event.entityId,
      actorId: personOf(event),
      data: {},
    },
  ];
}

/** The person made a follower, unless they no longer follow the task (taken off, task deleted). */
async function followerAddedRule(db: Db, event: StoredEvent): Promise<NotificationItem[]> {
  const { after, viaShare } = event.payload as EventPayload<'task.follower_added'>;
  // A share made them a follower: the share's own entry tells them, once.
  if (viaShare) return [];
  const { userId } = after;
  const [stillFollowing] = await db
    .select({ userId: taskFollowers.userId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, event.entityId), eq(taskFollowers.userId, userId)));
  if (!stillFollowing) return [];
  return [
    {
      userId,
      kind: 'follower_added',
      taskId: event.entityId,
      actorId: personOf(event),
      data: {},
    },
  ];
}

async function commentRule(db: Db, event: StoredEvent): Promise<NotificationItem[]> {
  const { after, copyOf } = event.payload as EventPayload<'comment.created'>;
  const told = (userId: string, kind: 'comment' | 'mention'): NotificationItem => ({
    userId,
    kind,
    taskId: after.taskId,
    actorId: after.authorId,
    data: { commentId: event.entityId },
  });

  const people = await peopleOnTask(db, after.taskId);
  if (copyOf === undefined) {
    const mentioned = new Set(after.mentions);
    return [
      ...after.mentions.map((userId) => told(userId, 'mention')),
      ...[...people]
        .filter((userId) => !mentioned.has(userId))
        .map((userId) => told(userId, 'comment')),
    ];
  }

  // The copy on the main task: whoever the original already told is not told again.
  const toldByOriginal = await peopleOnTask(db, copyOf.taskId);
  for (const userId of after.mentions) toldByOriginal.add(userId);
  return [...people]
    .filter((userId) => !toldByOriginal.has(userId))
    .map((userId) => told(userId, 'comment'));
}

/** Each person the task was shared with, with the sender's note when there is one. */
function sharedRule(event: StoredEvent): NotificationItem[] {
  const { shares, note } = (event.payload as EventPayload<'task.shared'>).after;
  return shares.map((share) => ({
    userId: share.userId,
    kind: 'shared' as const,
    taskId: event.entityId,
    actorId: personOf(event),
    data: note === null ? {} : { note },
  }));
}

/** The task's people, when this edit made it urgent and it still is (not undone in between). */
async function urgentRule(db: Db, event: StoredEvent): Promise<NotificationItem[]> {
  const { before, after } = event.payload as EventPayload<'task.updated'>;
  if (after.isUrgent !== true || before.isUrgent === true) return [];
  const task = await liveTask(db, event.entityId);
  if (!task?.isUrgent) return [];
  const people = await peopleOnTask(db, task.id);
  return [...people].map((userId) => ({
    userId,
    kind: 'urgent' as const,
    taskId: task.id,
    actorId: personOf(event),
    data: {},
  }));
}

async function followupPendingRule(db: Db, event: StoredEvent): Promise<NotificationItem[]> {
  const deliverer = personOf(event);
  if (deliverer === null) return [];
  const { fromStageId, toStageId } = event.payload as EventPayload<'task.moved'>;
  const stages = await db
    .select({
      id: boardStages.id,
      timeBehaviour: boardStages.timeBehaviour,
      isAborted: boardStages.isAborted,
    })
    .from(boardStages)
    .where(inArray(boardStages.id, [fromStageId, toStageId]));
  const from = stages.find((stage) => stage.id === fromStageId);
  const to = stages.find((stage) => stage.id === toStageId);
  if (!to || !offersNextFollowup(from, to)) return [];

  const task = await liveTask(db, event.entityId);
  if (!task) return [];
  const next = await nextFollowupAfter(db, task);
  if (next === null) return [];
  return [
    {
      userId: deliverer,
      kind: 'followup_pending',
      taskId: task.id,
      actorId: null,
      data: { followupId: next.id },
    },
  ];
}

/** Everyone the event calls for, before leaving out the actor and inactive people. */
async function itemsFor(db: Db, event: StoredEvent): Promise<NotificationItem[]> {
  switch (event.type) {
    case 'task.assigned':
      return assignedRule(event);
    case 'task.follower_added':
      return followerAddedRule(db, event);
    case 'comment.created':
      return commentRule(db, event);
    case 'task.moved':
      return followupPendingRule(db, event);
    case 'task.updated':
      return urgentRule(db, event);
    case 'task.shared':
      return sharedRule(event);
    default:
      return [];
  }
}

/** Leaves out the person who acted (unless it is a reminder to them) and inactive people. */
async function recipientsOnly(
  db: Db,
  event: StoredEvent,
  items: NotificationItem[],
): Promise<NotificationItem[]> {
  const actor = personOf(event);
  const others = items.filter((item) => item.kind === 'followup_pending' || item.userId !== actor);
  if (others.length === 0) return [];
  const active = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.companyId, event.companyId),
        eq(users.isActive, true),
        inArray(
          users.id,
          others.map((item) => item.userId),
        ),
      ),
    );
  const activeIds = new Set(active.map((row) => row.id));
  return others.filter((item) => activeIds.has(item.userId));
}

export function createNotificationHandler(deps: { db: Db; now?: () => Date }): EventHandler {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  return {
    name: 'notifications',
    async handle(event) {
      const items = await recipientsOnly(db, event, await itemsFor(db, event));
      if (items.length === 0) return;
      await executeCommand(
        db,
        { actor: systemActor(event.companyId), now: now(), causationId: event.id },
        createNotifications,
        { sourceEventId: event.id, items },
      );
    },
  };
}
