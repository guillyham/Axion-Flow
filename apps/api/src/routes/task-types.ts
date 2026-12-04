// `/task-types`: the company's task types (spec §22), made and changed with `lists.task_types` in the
// Configurações panel. Never deleted: a hidden type (`isHidden`) is the archived one.
import { canSeeTaskTypes, taskTypes } from '@rr/db';
import {
  AppError,
  createTaskTypeBody,
  idParams,
  taskTypeListResponse,
  taskTypeResponse,
  updateTaskTypeBody,
  TASK_TYPE_DEFAULT_EFFORT_MINUTES,
  type TaskTypeResponse,
} from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { createTaskType, updateTaskType } from '../commands/task-types.js';
import { errorResponse } from '../http/errors.js';

function toTaskType(type: TaskTypeResponse): TaskTypeResponse {
  return {
    id: type.id,
    name: type.name,
    shortName: type.shortName,
    color: type.color,
    isChainable: type.isChainable,
    isHidden: type.isHidden,
    standardEffortMinutes:
      type.standardEffortMinutes !== null && type.standardEffortMinutes > 0
        ? type.standardEffortMinutes
        : TASK_TYPE_DEFAULT_EFFORT_MINUTES,
    workKind: type.workKind,
  };
}

export const taskTypeRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Every task type of the actor's company, hidden ones too (tasks still show them), by name.
  // Not paged: a company has a handful. 404 for an actor that may not see them (a service token
  // without `read:all`).
  app.get(
    '/task-types',
    {
      schema: {
        response: { 200: taskTypeListResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeTaskTypes(db, actor))) throw new AppError('not_found', 404);
      const rows = await db
        .select({
          id: taskTypes.id,
          name: taskTypes.name,
          shortName: taskTypes.shortName,
          color: taskTypes.color,
          isChainable: taskTypes.isChainable,
          isHidden: taskTypes.isHidden,
          standardEffortMinutes: taskTypes.standardEffortMinutes,
          workKind: taskTypes.workKind,
        })
        .from(taskTypes)
        .where(eq(taskTypes.companyId, actor.companyId))
        .orderBy(asc(taskTypes.name), asc(taskTypes.id));
      return { items: rows.map(toTaskType) };
    },
  );

  // `lists.task_types` (403 without it).
  app.post(
    '/task-types',
    {
      schema: {
        body: createTaskTypeBody,
        response: {
          201: taskTypeResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createTaskType,
        request.body,
      );
      return reply.code(201).send(toTaskType(result));
    },
  );

  // `lists.task_types`. Changes only the fields sent: name, short name (null takes it away), colour,
  // hidden, standard effort and kind of work (null takes it away).
  app.patch(
    '/task-types/:id',
    {
      schema: {
        params: idParams,
        body: updateTaskTypeBody,
        response: {
          200: taskTypeResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateTaskType, {
        id: request.params.id,
        changes: request.body,
      });
      return toTaskType(result);
    },
  );
};
