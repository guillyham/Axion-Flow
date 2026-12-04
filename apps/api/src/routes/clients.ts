import { assertCanSee, canSeeClientsAndProjects, clients, visibleClientIds } from '@rr/db';
import {
  AppError,
  clientDetailResponse,
  clientResponse,
  clientSummaryPage,
  clientSummaryQuery,
  createClientBody,
  idParams,
  pageOf,
  pageQuery,
  updateClientBody,
  type ClientResponse,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { createClient, updateClient } from '../commands/clients.js';
import { companyTimeZone } from '../commands/timers.js';
import { clientSummaries } from '../company-lists/client-summaries.js';
import { errorResponse } from '../http/errors.js';
import { afterCursor, pageResponse, parsePage } from '../http/pagination.js';

type ClientRow = {
  id: string;
  name: string;
  code: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function toResponse(client: ClientRow): ClientResponse {
  return {
    id: client.id,
    name: client.name,
    code: client.code,
    isActive: client.isActive,
    createdAt: client.createdAt.toISOString(),
    updatedAt: client.updatedAt.toISOString(),
  };
}

export const clientRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The company's clients, by name. 404 for an actor that sees no clients at all (a guest).
  app.get(
    '/clients',
    {
      schema: {
        querystring: pageQuery,
        response: {
          200: pageOf(clientResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      if (!(await canSeeClientsAndProjects(db, actor))) throw new AppError('not_found', 404);
      const rows = await db
        .select()
        .from(clients)
        .where(
          and(
            inArray(clients.id, visibleClientIds(db, actor)),
            afterCursor(clients.name, clients.id, cursor),
          ),
        )
        .orderBy(clients.name, clients.id)
        .limit(limit + 1);
      return pageResponse(rows.map(toResponse), limit, (client) => client.name);
    },
  );

  // Todos os clientes (Empresa › Clientes): numbered pages, any column sorted, "Atividade" first.
  app.get(
    '/clients/summaries',
    {
      schema: {
        querystring: clientSummaryQuery,
        response: {
          200: clientSummaryPage,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeClientsAndProjects(db, actor))) throw new AppError('not_found', 404);
      const timeZone = await companyTimeZone(db, actor.companyId);
      return clientSummaries(db, actor, request.query, timeZone, now());
    },
  );

  // One client's page header. 404 for a client the actor cannot see.
  app.get(
    '/clients/:id',
    {
      schema: {
        params: idParams,
        response: { 200: clientDetailResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('client', db, actor, request.params.id);
      const [client] = await db.select().from(clients).where(eq(clients.id, request.params.id));
      if (!client) throw new AppError('not_found', 404);
      return {
        id: client.id,
        name: client.name,
        code: client.code,
        isActive: client.isActive,
        createdAt: client.createdAt.toISOString(),
      };
    },
  );

  // `lists.clients_and_projects` (403 without it).
  app.post(
    '/clients',
    {
      schema: {
        body: createClientBody,
        response: {
          201: clientResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createClient,
        request.body,
      );
      return reply.code(201).send(toResponse(result));
    },
  );

  // `lists.clients_and_projects`. Changes only the fields sent; 404 for a client the actor cannot see.
  app.patch(
    '/clients/:id',
    {
      schema: {
        params: idParams,
        body: updateClientBody,
        response: {
          200: clientResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateClient, {
        id: request.params.id,
        changes: request.body,
      });
      return toResponse(result);
    },
  );
};
