// `/tags`: the company's tags (spec §20), managed by people with `lists.tags` in the Configurações panel,
// and `PUT /tasks/:number/tags`, which sets the tags on one task.
import { canSeeTags, tags } from '@rr/db';
import {
  AppError,
  createTagBody,
  idParams,
  setTaskTagsBody,
  tagListResponse,
  tagResponse,
  taskNumberParams,
  taskResponse,
  updateTagBody,
  type TagResponse,
} from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { createTag, createTaskTag, setTaskTags, updateTag, type TagRow } from '../commands/tags.js';
import { errorResponse } from '../http/errors.js';
import { taskResponseOf } from './tasks.js';

function toResponse(tag: TagRow): TagResponse {
  return {
    id: tag.id,
    name: tag.name,
    color: tag.color,
    isArchived: tag.isArchived,
    createdAt: tag.createdAt.toISOString(),
    updatedAt: tag.updatedAt.toISOString(),
  };
}

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
};

export const tagRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Every tag of the company, archived ones too (tasks still show them), by name. Not paged: a
  // company has a handful. 404 for an actor that may not see them.
  app.get(
    '/tags',
    { schema: { response: { 200: tagListResponse, 401: errorResponse, 404: errorResponse } } },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeTags(db, actor))) throw new AppError('not_found', 404);
      const rows = await db
        .select()
        .from(tags)
        .where(eq(tags.companyId, actor.companyId))
        .orderBy(asc(tags.name), asc(tags.id));
      return { items: rows.map(toResponse) };
    },
  );

  // `lists.tags` (403 without it); 409 for a name the company already has.
  app.post(
    '/tasks/:number/tags',
    {
      schema: {
        params: taskNumberParams,
        body: createTagBody,
        response: { 201: tagResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const { result } = await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        createTaskTag,
        {
          number: request.params.number,
          ...request.body,
        },
      );
      return reply.code(201).send(toResponse(result));
    },
  );

  app.post(
    '/tags',
    { schema: { body: createTagBody, response: { 201: tagResponse, ...writeErrors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createTag, request.body);
      return reply.code(201).send(toResponse(result));
    },
  );

  // `lists.tags`. Renames, recolours, archives (`isArchived: true`) or restores a tag.
  app.patch(
    '/tags/:id',
    {
      schema: {
        params: idParams,
        body: updateTagBody,
        response: { 200: tagResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateTag, {
        id: request.params.id,
        changes: request.body,
      });
      return toResponse(result);
    },
  );

  // Whoever may write the task. Every tag it should carry; answers the task.
  app.put(
    '/tasks/:number/tags',
    {
      schema: {
        params: taskNumberParams,
        body: setTaskTagsBody,
        response: { 200: taskResponse, ...writeErrors, 422: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, setTaskTags, {
        number: request.params.number,
        tagIds: request.body.tagIds,
      });
      return taskResponseOf(db, actor, result);
    },
  );
};
