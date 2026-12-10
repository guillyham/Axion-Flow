// The notification bell's API (spec §26, delivery 1 A6): the actor's own notifications, newest
// first, and marking them read. Notifications of tasks the actor no longer sees are not listed,
// not counted, and answer 404.
import {
  boardAutomations,
  notifications,
  personalAutomations,
  tasks,
  users,
  visibleNotifications,
  type Db,
} from '@rr/db';
import {
  idParams,
  notificationListQuery,
  notificationListResponse,
  notificationResponse,
  type NotificationResponse,
} from '@rr/shared';
import type { Actor } from '@rr/shared';
import { and, count, desc, inArray, isNull, lt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationRow,
} from '../commands/notifications.js';
import { errorResponse } from '../http/errors.js';
import { pageResponse, parsePage } from '../http/pagination.js';

/**
 * The names of the rules the rows name. A personal rule notifies only its owner, so naming it shows
 * nothing of anyone else; a board rule's name is shown on its board to everyone who sees the board,
 * and its notices go to the people its run concerns (cross-board-chain.md).
 */
async function automationNames(db: Db, rows: NotificationRow[]): Promise<Map<string, string>> {
  const automationIds = [...new Set(rows.flatMap((row) => row.data.automationId ?? []))];
  if (automationIds.length === 0) return new Map();
  const personal = await db
    .select({ id: personalAutomations.id, name: personalAutomations.name })
    .from(personalAutomations)
    .where(inArray(personalAutomations.id, automationIds));
  const board = await db
    .select({ id: boardAutomations.id, name: boardAutomations.name })
    .from(boardAutomations)
    .where(inArray(boardAutomations.id, automationIds));
  return new Map([...personal, ...board].map((rule) => [rule.id, rule.name]));
}

/** The responses for these rows, in the same order: the task's number and title, the actor's name. */
export async function notificationResponses(
  db: Db,
  rows: NotificationRow[],
): Promise<NotificationResponse[]> {
  if (rows.length === 0) return [];
  const taskIds = [...new Set(rows.map((row) => row.taskId))];
  const taskRows = await db
    .select({ id: tasks.id, number: tasks.number, title: tasks.title })
    .from(tasks)
    .where(inArray(tasks.id, taskIds));
  const taskOf = new Map(taskRows.map((task) => [task.id, task]));

  const actorIds = [...new Set(rows.flatMap((row) => row.actorId ?? []))];
  const people =
    actorIds.length === 0
      ? []
      : await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, actorIds));
  const personOf = new Map(people.map((person) => [person.id, person]));

  const automationNameOf = await automationNames(db, rows);

  return rows.map((row) => {
    // The foreign key keeps the task row; a deleted task's notifications are never asked for.
    const task = taskOf.get(row.taskId)!;
    return {
      id: row.id,
      kind: row.kind,
      task: { number: task.number, title: task.title },
      actor: row.actorId === null ? null : (personOf.get(row.actorId) ?? null),
      commentId: row.data.commentId ?? null,
      automation:
        row.data.automationId === undefined
          ? null
          : {
              id: row.data.automationId,
              name: automationNameOf.get(row.data.automationId) ?? null,
            },
      note: row.data.note ?? null,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt?.toISOString() ?? null,
    };
  });
}

/** How many of the actor's visible notifications are unread. */
export function unreadCountQuery(db: Db, actor: Actor) {
  return db
    .select({ unread: count() })
    .from(notifications)
    .where(and(visibleNotifications(db, actor), isNull(notifications.readAt)));
}

type NotificationPage = { limit: number; unreadOnly: boolean; beforeId: string | null };

/**
 * One page of the actor's visible notifications, newest first, with one row more than the page to
 * tell whether another follows. Ids are ULIDs handed out in order, so id order is the order they
 * were written, and `notifications_user_id_idx` (user_id, id) reads them in that order.
 */
export function notificationPageQuery(db: Db, actor: Actor, page: NotificationPage) {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        visibleNotifications(db, actor),
        page.unreadOnly ? isNull(notifications.readAt) : undefined,
        page.beforeId === null ? undefined : lt(notifications.id, page.beforeId),
      ),
    )
    .orderBy(desc(notifications.id))
    .limit(page.limit + 1);
}

export const notificationRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Newest first, paged. `unreadCount` counts all of the actor's unread ones, not just this page.
  app.get(
    '/notifications',
    {
      schema: {
        querystring: notificationListQuery,
        response: { 200: notificationListResponse, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const rows = await notificationPageQuery(db, actor, {
        limit,
        unreadOnly: request.query.unread === true,
        beforeId: cursor?.id ?? null,
      });
      const page = pageResponse(await notificationResponses(db, rows), limit);
      const [unread] = await unreadCountQuery(db, actor);
      return { ...page, unreadCount: unread?.unread ?? 0 };
    },
  );

  // Marking one read twice is fine: the second time changes nothing.
  app.post(
    '/notifications/:id/read',
    {
      schema: {
        params: idParams,
        response: {
          200: notificationResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, markNotificationRead, {
        id: request.params.id,
      });
      const [response] = await notificationResponses(db, [result]);
      return response!;
    },
  );

  app.post(
    '/notifications/read-all',
    {
      schema: {
        response: { 204: z.null().describe('No content'), 401: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, markAllNotificationsRead, {});
      reply.code(204);
    },
  );
};
