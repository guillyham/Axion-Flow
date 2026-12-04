// One editor per task description, with row-locked acquisition and expiring PostgreSQL ownership.
import { isInFinishedStage, taskDescriptionEdits } from '@rr/db';
import {
  AppError,
  DESCRIPTION_EDIT_LEASE_MS,
  descriptionEditInput,
  descriptionEditResponse,
  taskNumberParams,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { activeDescriptionEdit, publicDescriptionEditor } from '../commands/description-edit.js';
import { lockVisibleTask, visibleTaskByNumber } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';

export const descriptionEditRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
  };
  app.get(
    '/tasks/:number/description-edit',
    { schema: { params: taskNumberParams, response: { 200: descriptionEditResponse, ...errors } } },
    async (request) => {
      const task = await visibleTaskByNumber(db, requireActor(request), request.params.number);
      return { editor: publicDescriptionEditor(await activeDescriptionEdit(db, task.id, now())) };
    },
  );
  for (const action of ['acquire', 'heartbeat', 'release'] as const) {
    const suffix = action === 'acquire' ? '' : `/${action}`;
    app.post(
      `/tasks/:number/description-edit${suffix}`,
      {
        schema: {
          params: taskNumberParams,
          body: descriptionEditInput,
          response: { 200: descriptionEditResponse, 204: z.null(), ...errors },
        },
      },
      async (request, reply) => {
        const actor = requireActor(request);
        if (actor.kind !== 'user' || !actor.userId) throw new AppError('forbidden', 403);
        const userId = actor.userId;
        const result = await db.transaction(async (tx) => {
          const task = await lockVisibleTask(tx, actor, request.params.number);
          const instant = now();
          const lease = await activeDescriptionEdit(tx, task.id, instant);
          const owns = lease?.userId === userId && lease.leaseId === request.body.leaseId;
          if (action === 'release') {
            await tx
              .delete(taskDescriptionEdits)
              .where(
                and(
                  eq(taskDescriptionEdits.taskId, task.id),
                  eq(taskDescriptionEdits.userId, userId),
                  eq(taskDescriptionEdits.leaseId, request.body.leaseId),
                ),
              );
            return null;
          }
          if (lease && !owns)
            throw new AppError('task_editing', 409, { editor: publicDescriptionEditor(lease) });
          if (action === 'heartbeat' && !owns) throw new AppError('task_edit_expired', 409);
          if (await isInFinishedStage(tx, task.stageId))
            throw new AppError('task_finished', 409, { fields: ['description'] });
          const expiresAt = new Date(instant.getTime() + DESCRIPTION_EDIT_LEASE_MS);
          await tx
            .insert(taskDescriptionEdits)
            .values({ taskId: task.id, userId, leaseId: request.body.leaseId, expiresAt })
            .onConflictDoUpdate({
              target: taskDescriptionEdits.taskId,
              set: { userId, leaseId: request.body.leaseId, expiresAt },
            });
          return {
            editor: publicDescriptionEditor(await activeDescriptionEdit(tx, task.id, instant)),
          };
        });
        if (result === null) return reply.code(204).send(null);
        return result;
      },
    );
  }
};
