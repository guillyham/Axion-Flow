import { taskComments, tasks, users, type Db } from '@rr/db';
import {
  commentResponse,
  createCommentBody,
  idParams,
  pageOf,
  pageQuery,
  taskNumberParams,
  updateCommentBody,
  type CommentResponse,
} from '@rr/shared';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  createComment,
  deleteComment,
  updateComment,
  type CommentRow,
} from '../commands/comments.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';
import { pageResponse, parsePage } from '../http/pagination.js';
import { commentAttachments } from './attachments.js';

/**
 * The responses for these comments, in the same order: author and mentioned people by name, and
 * `copy` with the two task numbers (spec §22). Only numbers of the other side are shown, so a
 * main task the reader cannot see reveals nothing else. Once one side is deleted the other
 * stands alone, without `copy` (spec §28).
 */
export async function commentResponses(db: Db, rows: CommentRow[]): Promise<CommentResponse[]> {
  if (rows.length === 0) return [];
  const originalIds = rows.flatMap((row) => row.copyOfCommentId ?? []);
  const originals =
    originalIds.length === 0
      ? []
      : await db
          .select({ id: taskComments.id, taskId: taskComments.taskId })
          .from(taskComments)
          .where(inArray(taskComments.id, originalIds));
  const copies = await db
    .select({
      id: taskComments.id,
      taskId: taskComments.taskId,
      copyOfCommentId: taskComments.copyOfCommentId,
    })
    .from(taskComments)
    .where(
      inArray(
        taskComments.copyOfCommentId,
        rows.map((row) => row.id),
      ),
    );
  const originalTaskOf = new Map(originals.map((row) => [row.id, row.taskId]));
  const copyTaskOf = new Map(copies.map((row) => [row.copyOfCommentId!, row.taskId]));

  const taskIds = [
    ...new Set([
      ...rows.map((row) => row.taskId),
      ...originals.map((row) => row.taskId),
      ...copies.map((row) => row.taskId),
    ]),
  ];
  const numbers = await db
    .select({ id: tasks.id, number: tasks.number })
    .from(tasks)
    .where(inArray(tasks.id, taskIds));
  const numberOf = new Map(numbers.map((row) => [row.id, row.number]));

  const userIds = [...new Set(rows.flatMap((row) => [row.authorId, ...row.mentions]))];
  const people = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds));
  const personOf = new Map(people.map((person) => [person.id, person]));
  const person = (id: string) => personOf.get(id) ?? { id, name: '' };
  const files = await commentAttachments(
    db,
    rows.map((row) => row.id),
  );

  const copyOf = (row: CommentRow): CommentResponse['copy'] => {
    const [from, to] =
      row.copyOfCommentId !== null
        ? [originalTaskOf.get(row.copyOfCommentId), row.taskId]
        : [row.taskId, copyTaskOf.get(row.id)];
    const fromNumber = from === undefined ? undefined : numberOf.get(from);
    const toNumber = to === undefined ? undefined : numberOf.get(to);
    if (fromNumber === undefined || toNumber === undefined) return null;
    return { fromTaskNumber: fromNumber, toTaskNumber: toNumber };
  };

  return rows.map((row) => ({
    id: row.id,
    author: person(row.authorId),
    body: row.body,
    mentions: row.mentions.map(person),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    copy: copyOf(row),
    attachments: files.get(row.id) ?? [],
    ...(row.imageAnchor ? { imageAnchor: row.imageAnchor } : {}),
  }));
}

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
};

export const commentRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The task's comments, oldest first, paged. 404 unless the actor can see the task.
  app.get(
    '/tasks/:number/comments',
    {
      schema: {
        params: taskNumberParams,
        querystring: pageQuery,
        response: {
          200: pageOf(commentResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      // Ids are ULIDs handed out in order, so id order is the order of writing.
      const rows = await db
        .select()
        .from(taskComments)
        .where(
          and(
            eq(taskComments.taskId, task.id),
            cursor === null ? undefined : gt(taskComments.id, cursor.id),
          ),
        )
        .orderBy(asc(taskComments.id))
        .limit(limit + 1);
      return pageResponse(await commentResponses(db, rows), limit);
    },
  );

  // Everyone who sees the task, except guests (403). `alsoOnMain`: also on the chain's main task
  // (422 `no_main_task` without one). Mentions of people who do not see the task → 422.
  app.post(
    '/tasks/:number/comments',
    {
      schema: {
        params: taskNumberParams,
        body: createCommentBody,
        response: { 201: commentResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createComment, {
        ...request.body,
        number: request.params.number,
      });
      const [response] = await commentResponses(db, [result.comment]);
      return reply.code(201).send(response!);
    },
  );

  // The author only (403 for anyone else, admins too). Only this comment changes, never its copy.
  app.patch(
    '/comments/:id',
    {
      schema: {
        params: idParams,
        body: updateCommentBody,
        response: { 200: commentResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateComment, {
        id: request.params.id,
        changes: request.body,
      });
      const [response] = await commentResponses(db, [result]);
      return response!;
    },
  );

  // The author or a company admin (403 for anyone else). Deleted for good with its files
  // (spec §28); its history stays in the task log.
  app.delete(
    '/comments/:id',
    {
      schema: {
        params: idParams,
        querystring: z.object({ scope: z.enum(['here', 'both']).default('here') }),
        response: {
          204: z.null().describe('No content'),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteComment, {
        id: request.params.id,
        scope: request.query.scope,
      });
      reply.code(204);
    },
  );
};
