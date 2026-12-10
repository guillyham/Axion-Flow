// `/justification-reasons`: the company's Motivos de justificativa, offered to every signed-in
// person in Eu › Ajustar › Justificar o dia and kept in Configurações by people with
// `lists.justification_reasons`.
import {
  canSeeArchivedJustificationReasons,
  canSeeJustificationReasons,
  justificationReasons,
} from '@rr/db';
import {
  AppError,
  createJustificationReasonBody,
  idParams,
  justificationReasonListQuery,
  justificationReasonListResponse,
  justificationReasonOrderBody,
  justificationReasonResponse,
  updateJustificationReasonBody,
  type JustificationReasonResponse,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  createJustificationReason,
  orderJustificationReasons,
  updateJustificationReason,
  type JustificationReasonRow,
} from '../commands/justification-reasons.js';
import { missingPermission } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';

function toResponse(reason: JustificationReasonRow): JustificationReasonResponse {
  return {
    id: reason.id,
    name: reason.name,
    position: reason.position,
    isArchived: reason.isArchived,
    createdAt: reason.createdAt.toISOString(),
    updatedAt: reason.updatedAt.toISOString(),
  };
}

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  409: errorResponse,
};

export const justificationReasonRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now },
) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The active reasons in their order. `includeArchived=true` adds the archived ones, last, for
  // whoever keeps the list (403 without the switch). Not paged: a company has a handful.
  app.get(
    '/justification-reasons',
    {
      schema: {
        querystring: justificationReasonListQuery,
        response: {
          200: justificationReasonListResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeJustificationReasons(db, actor))) throw new AppError('not_found', 404);
      const { includeArchived } = request.query;
      if (includeArchived && !(await canSeeArchivedJustificationReasons(db, actor))) {
        throw missingPermission('lists.justification_reasons');
      }
      const rows = await db
        .select()
        .from(justificationReasons)
        .where(
          and(
            eq(justificationReasons.companyId, actor.companyId),
            includeArchived ? undefined : eq(justificationReasons.isArchived, false),
          ),
        )
        // Two reasons added at the same moment share a place; their ids keep the order stable.
        .orderBy(
          asc(justificationReasons.isArchived),
          asc(justificationReasons.position),
          asc(justificationReasons.id),
        );
      return { items: rows.map(toResponse) };
    },
  );

  // `lists.justification_reasons` (403 without it); 409 for a name the list already has.
  app.post(
    '/justification-reasons',
    {
      schema: {
        body: createJustificationReasonBody,
        response: { 201: justificationReasonResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createJustificationReason,
        request.body,
      );
      return reply.code(201).send(toResponse(result));
    },
  );

  // `lists.justification_reasons`. Renames, archives or restores a reason.
  app.patch(
    '/justification-reasons/:id',
    {
      schema: {
        params: idParams,
        body: updateJustificationReasonBody,
        response: { 200: justificationReasonResponse, ...writeErrors, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        updateJustificationReason,
        { id: request.params.id, changes: request.body },
      );
      return toResponse(result);
    },
  );

  // `lists.justification_reasons`. Every active reason in its new order; 409 when the ids are not
  // exactly the active ones. Answers the reordered list.
  app.put(
    '/justification-reasons/order',
    {
      schema: {
        body: justificationReasonOrderBody,
        response: { 200: justificationReasonListResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        orderJustificationReasons,
        request.body,
      );
      return { items: result.map(toResponse) };
    },
  );
};
