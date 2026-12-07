// Configurações › Integrações: human-managed bot accounts, never plaintext secrets in list responses.
import {
  boardMembers,
  canSeeIntegrationSettings,
  permissionProfiles,
  users,
  visibleBoardIds,
  type Db,
} from '@rr/db';
import {
  AppError,
  botListResponse,
  botResponse,
  createBotBody,
  createdBotResponse,
  idParams,
  type Actor,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { createBot, removeBot } from '../commands/bots.js';
import { executeCommand } from '../commands/bus.js';
import { errorResponse } from '../http/errors.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  503: errorResponse,
};

async function readBots(db: Db, actor: Actor, id?: string) {
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      name: users.name,
      profileId: users.profileId,
      profileName: permissionProfiles.name,
      isActive: users.isActive,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
    .where(
      and(
        eq(users.companyId, actor.companyId),
        eq(users.isBot, true),
        id ? eq(users.id, id) : undefined,
      ),
    )
    .orderBy(asc(users.name), asc(users.id))
    .limit(100);
  if (!rows.length) return [];
  const membership = await db
    .select({ userId: boardMembers.userId, boardId: boardMembers.boardId })
    .from(boardMembers)
    .where(
      and(
        inArray(
          boardMembers.userId,
          rows.map((row) => row.id),
        ),
        inArray(boardMembers.boardId, visibleBoardIds(db, actor)),
      ),
    );
  return rows.map((row) => ({
    ...row,
    boardIds: membership
      .filter((member) => member.userId === row.id)
      .map((member) => member.boardId),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export const integrationRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, config, now },
) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/integrations/bots',
    { schema: { response: { 200: botListResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      if (
        !(await canSeeIntegrationSettings(db, actor, 'integrations.api_tokens')) &&
        !(await canSeeIntegrationSettings(db, actor, 'integrations.webhooks'))
      )
        throw new AppError('not_found', 404);
      return { items: await readBots(db, actor) };
    },
  );
  // Creating a bot hands out its App-Key / User-Token pair, so it needs a browser session: a
  // token cannot mint credentials that outlive its own revocation (auth plugin).
  app.post(
    '/integrations/bots',
    {
      config: { requiresBrowserSession: true },
      schema: {
        security: [{ sessionCookie: [] }],
        body: createBotBody,
        response: { 201: createdBotResponse, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createBot(config.secretsKey),
        request.body,
      );
      const [bot] = await readBots(db, actor, result.id);
      if (!bot) throw new AppError('not_found', 404);
      reply.header('Cache-Control', 'no-store');
      return reply.code(201).send({ ...bot, credentials: result.credentials });
    },
  );
  app.get(
    '/integrations/bots/:id',
    { schema: { params: idParams, response: { 200: botResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeIntegrationSettings(db, actor, 'integrations.api_tokens')))
        throw new AppError('not_found', 404);
      const [bot] = await readBots(db, actor, request.params.id);
      if (!bot) throw new AppError('not_found', 404);
      return bot;
    },
  );
  app.delete(
    '/integrations/bots/:id',
    { schema: { params: idParams, response: { 204: z.null(), ...errors } } },
    async (request, reply) => {
      await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        removeBot,
        request.params,
      );
      return reply.code(204).send(null);
    },
  );
};
