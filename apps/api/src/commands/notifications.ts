// In-app notifications (spec §26, delivery 1 A6).
//
// The worker decides who is told about an event (apps/worker/src/notifications.ts) and writes the
// rows with `notifications.create`, as the system. The recipient then reads them and marks them
// read. A notification is visible only to its recipient, while they see its task
// (`visibility.ts`, kind `notification`); anything else is a 404.
import {
  assertCanSee,
  notifications,
  taskComments,
  taskFollowups,
  tasks,
  visibleNotifications,
  type Tx,
} from '@rr/db';
import { AppError, idInput, newId, notificationKinds, TASK_SHARE_NOTE_MAX } from '@rr/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type Emit } from './bus.js';

export type NotificationRow = typeof notifications.$inferSelect;

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);

/** One person to tell, as the worker hands it over. */
const notificationItem = z.strictObject({
  userId: ulid,
  kind: z.enum(notificationKinds),
  taskId: ulid,
  actorId: ulid.nullable(),
  data: z.strictObject({
    commentId: ulid.optional(),
    followupId: ulid.optional(),
    /** The sender's note, for `shared`. */
    note: z.string().max(TASK_SHARE_NOTE_MAX).optional(),
  }),
});
export type NotificationItem = z.infer<typeof notificationItem>;

/**
 * The items whose task, comment and chain item all still exist, locked for share so they are
 * not deleted before this commits. The worker handles an event after it committed, and a task or
 * comment can be deleted in between: telling someone about it then would leave a dangling row
 * (or, for a task, fail on its foreign key and hold up every later event).
 */
async function itemsStillAbout(tx: Tx, items: NotificationItem[]): Promise<NotificationItem[]> {
  const ids = (pick: (item: NotificationItem) => string | undefined) => [
    ...new Set(items.flatMap((item) => pick(item) ?? [])),
  ];
  const existing = async (
    table: typeof tasks | typeof taskComments | typeof taskFollowups,
    wanted: string[],
  ) => {
    if (wanted.length === 0) return new Set<string>();
    const rows = await tx
      .select({ id: table.id })
      .from(table)
      .where(inArray(table.id, wanted))
      .for('share');
    return new Set(rows.map((row) => row.id));
  };
  const liveTasks = await existing(
    tasks,
    ids((item) => item.taskId),
  );
  // In the lock order of bus.ts: tasks, chain items, comments.
  const liveItems = await existing(
    taskFollowups,
    ids((item) => item.data.followupId),
  );
  const liveComments = await existing(
    taskComments,
    ids((item) => item.data.commentId),
  );
  return items.filter(
    (item) =>
      liveTasks.has(item.taskId) &&
      (item.data.commentId === undefined || liveComments.has(item.data.commentId)) &&
      (item.data.followupId === undefined || liveItems.has(item.data.followupId)),
  );
}

/**
 * Writes the notifications one event calls for. Only the system may (the worker), so a person
 * cannot notify someone else by hand. Input: `{ sourceEventId, items }`.
 *
 * Idempotent: an item already written for this event (same person and kind) is skipped, so an
 * event the dispatcher delivers twice notifies nobody twice. An item about a task, comment or
 * chain item deleted since the event is skipped (`itemsStillAbout`). Emits one
 * `notification.created` per row written. Returns the rows written, in item order.
 */
export const createNotifications = defineCommand({
  name: 'notifications.create',
  input: z.strictObject({ sourceEventId: ulid, items: z.array(notificationItem) }),
  async run(tx, ctx, input, io) {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    if (input.items.length === 0) return [];

    const existing = await tx
      .select({ userId: notifications.userId, kind: notifications.kind })
      .from(notifications)
      .where(eq(notifications.eventId, input.sourceEventId));
    const written = new Set(existing.map((row) => `${row.userId} ${row.kind}`));
    const items = await itemsStillAbout(tx, input.items);
    const rows: NotificationRow[] = items
      .filter((item) => !written.has(`${item.userId} ${item.kind}`))
      .map((item) => ({
        id: newId(),
        companyId: ctx.actor.companyId,
        userId: item.userId,
        kind: item.kind,
        taskId: item.taskId,
        actorId: item.actorId,
        eventId: input.sourceEventId,
        data: item.data,
        createdAt: ctx.now,
        readAt: null,
      }));
    if (rows.length === 0) return [];

    await tx.insert(notifications).values(rows);
    for (const row of rows) {
      io.emit({
        type: 'notification.created',
        entityType: 'notification',
        entityId: row.id,
        payload: {
          after: {
            userId: row.userId,
            kind: row.kind,
            taskId: row.taskId,
            actorId: row.actorId,
            sourceEventId: row.eventId,
            data: row.data,
          },
        },
      });
    }
    return rows;
  },
});

/** Sets `read_at` on unread rows already locked, with one `notification.read` each. */
async function markRead(tx: Tx, rows: NotificationRow[], now: Date, emit: Emit): Promise<void> {
  const unread = rows.filter((row) => row.readAt === null);
  if (unread.length === 0) return;
  await tx
    .update(notifications)
    .set({ readAt: now })
    .where(
      inArray(
        notifications.id,
        unread.map((row) => row.id),
      ),
    );
  for (const row of unread) {
    row.readAt = now;
    emit({
      type: 'notification.read',
      entityType: 'notification',
      entityId: row.id,
      payload: { before: { readAt: null }, after: { readAt: now.toISOString() } },
    });
  }
}

/**
 * Marks one of the actor's notifications read. Someone else's, or one whose task the actor no
 * longer sees → `not_found`. Already read: nothing changes and no event is written. Returns the
 * row as it is now.
 */
export const markNotificationRead = defineCommand({
  name: 'notifications.read',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    await assertCanSee('notification', tx, ctx.actor, input.id);
    const [row] = await tx
      .select()
      .from(notifications)
      .where(eq(notifications.id, input.id))
      .for('update');
    if (!row) throw new AppError('not_found', 404);
    await markRead(tx, [row], ctx.now, io.emit);
    return row;
  },
});

/**
 * Marks every unread notification the actor can see read ("Marcar todas como lidas"), one
 * `notification.read` each. Notifications of tasks the actor no longer sees stay as they are.
 * Returns how many changed.
 */
export const markAllNotificationsRead = defineCommand({
  name: 'notifications.read_all',
  input: z.strictObject({}),
  async run(tx, ctx, _input, io) {
    const rows = await tx
      .select()
      .from(notifications)
      .where(and(visibleNotifications(tx, ctx.actor), isNull(notifications.readAt)))
      .for('update');
    await markRead(tx, rows, ctx.now, io.emit);
    return rows.length;
  },
});
