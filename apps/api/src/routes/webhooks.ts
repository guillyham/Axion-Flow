// Webhook administration and a capped delivery log. The creation response is the secret's only disclosure.
import {
  canSeeIntegrationSettings,
  canSeeWebhook,
  events,
  users,
  webhooks,
  webhookDeliveries,
} from '@rr/db';
import {
  AppError,
  createWebhookBody,
  createdWebhookResponse,
  idParams,
  pageOf,
  pageQuery,
  updateWebhookBody,
  updatedWebhookResponse,
  webhookBotChoicesResponse,
  webhookDeliveryResponse,
  webhookListResponse,
} from '@rr/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { webhookBotsFor } from '../commands/webhook-bots.js';
import { createWebhook, retryWebhookDelivery, updateWebhook } from '../commands/webhooks.js';
import { errorResponse } from '../http/errors.js';
import { beforeCursorNewestFirst, pageResponse, parsePage } from '../http/pagination.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  503: errorResponse,
};

export const webhookRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config, now }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  async function list(companyId: string, id?: string) {
    const rows = await db
      .select({
        id: webhooks.id,
        name: webhooks.name,
        url: webhooks.url,
        botUserId: webhooks.botUserId,
        botName: users.name,
        eventTypes: webhooks.eventTypes,
        isActive: webhooks.isActive,
        createdAt: webhooks.createdAt,
        updatedAt: webhooks.updatedAt,
      })
      .from(webhooks)
      .innerJoin(users, eq(users.id, webhooks.botUserId))
      .where(and(eq(webhooks.companyId, companyId), id ? eq(webhooks.id, id) : undefined))
      .orderBy(asc(webhooks.name), asc(webhooks.id))
      .limit(100);
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
  app.get(
    '/integrations/webhooks',
    { schema: { response: { 200: webhookListResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeIntegrationSettings(db, actor, 'integrations.webhooks')))
        throw new AppError('not_found', 404);
      return { items: await list(actor.companyId) };
    },
  );
  app.get(
    '/integrations/webhooks/bots',
    { schema: { response: { 200: webhookBotChoicesResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeIntegrationSettings(db, actor, 'integrations.webhooks')))
        throw new AppError('not_found', 404);
      const bots = await webhookBotsFor(db, actor);
      return { items: bots.map(({ id, name }) => ({ id, name })) };
    },
  );
  app.post(
    '/integrations/webhooks',
    { schema: { body: createWebhookBody, response: { 201: createdWebhookResponse, ...errors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createWebhook(config.secretsKey, config.nodeEnv),
        request.body,
      );
      const [hook] = await list(actor.companyId, result.id);
      if (!hook) throw new AppError('not_found', 404);
      reply.header('Cache-Control', 'no-store');
      return reply.code(201).send({ ...hook, signingSecret: result.signingSecret });
    },
  );
  app.patch(
    '/integrations/webhooks/:id',
    {
      schema: {
        params: idParams,
        body: updateWebhookBody,
        response: { 200: updatedWebhookResponse, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        updateWebhook(config.secretsKey, config.nodeEnv),
        { id: request.params.id, changes: request.body },
      );
      const [hook] = await list(actor.companyId, request.params.id);
      if (!hook) throw new AppError('not_found', 404);
      if (result.signingSecret === undefined) return hook;
      // A new URL got a new signing secret: shown here once, like at creation.
      reply.header('Cache-Control', 'no-store');
      return { ...hook, signingSecret: result.signingSecret };
    },
  );
  app.delete(
    '/integrations/webhooks/:id',
    { schema: { params: idParams, response: { 204: z.null(), ...errors } } },
    async (request, reply) => {
      await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        updateWebhook(config.secretsKey, config.nodeEnv),
        { id: request.params.id, changes: { isActive: false } },
      );
      return reply.code(204).send(null);
    },
  );
  app.get(
    '/integrations/webhooks/:id/deliveries',
    {
      schema: {
        params: idParams,
        querystring: pageQuery,
        response: { 200: pageOf(webhookDeliveryResponse), ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      if (!(await canSeeWebhook(db, actor, request.params.id)))
        throw new AppError('not_found', 404);
      const { limit, cursor } = parsePage(request.query);
      const rows = await db
        .select({
          id: webhookDeliveries.id,
          eventId: webhookDeliveries.eventId,
          eventType: events.type,
          status: webhookDeliveries.status,
          attempts: webhookDeliveries.attempts,
          cycleAttempts: webhookDeliveries.cycleAttempts,
          nextAttemptAt: webhookDeliveries.nextAttemptAt,
          lastStatusCode: webhookDeliveries.lastStatusCode,
          lastError: webhookDeliveries.lastError,
          completedAt: webhookDeliveries.completedAt,
          createdAt: webhookDeliveries.createdAt,
          updatedAt: webhookDeliveries.updatedAt,
        })
        .from(webhookDeliveries)
        .innerJoin(events, eq(events.id, webhookDeliveries.eventId))
        .where(
          and(
            eq(webhookDeliveries.companyId, actor.companyId),
            eq(webhookDeliveries.webhookId, request.params.id),
            beforeCursorNewestFirst(webhookDeliveries.createdAt, webhookDeliveries.id, cursor),
          ),
        )
        .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
        .limit(limit + 1);
      const items = rows.map((row) => ({
        ...row,
        nextAttemptAt: row.nextAttemptAt.toISOString(),
        completedAt: row.completedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }));
      return pageResponse(items, limit, (row) => Date.parse(row.createdAt));
    },
  );
  app.post(
    '/integrations/webhooks/:id/deliveries/:deliveryId/retry',
    {
      schema: {
        params: idParams.extend({ deliveryId: idParams.shape.id }),
        body: z.strictObject({}),
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        retryWebhookDelivery,
        request.params,
      );
      return reply.code(204).send(null);
    },
  );
};
