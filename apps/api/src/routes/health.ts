import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { PUBLIC } from '../http/openapi.js';

export const healthResponse = z.object({
  status: z.literal('ok'),
  db: z.literal('ok'),
  postgresVersion: z.string(),
});

export const unhealthyResponse = z.object({
  status: z.literal('error'),
  db: z.literal('error'),
  postgresVersion: z.null(),
});

export const healthRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // For load balancers and the deployment's health check: no login. Asks PostgreSQL on every call.
  app.get(
    '/health',
    {
      schema: {
        security: PUBLIC,
        response: { 200: healthResponse, 503: unhealthyResponse },
      },
    },
    async (request, reply) => {
      try {
        const { rows: rows } = await db.execute(sql`SELECT VERSION() AS version`);
        const version = (rows as unknown as { version: unknown }[])[0]?.version;
        if (typeof version !== 'string') throw new Error('SELECT VERSION() returned no version');
        return { status: 'ok' as const, db: 'ok' as const, postgresVersion: version };
      } catch (error) {
        request.log.error({ err: error }, 'Health check: database unreachable');
        return reply
          .code(503)
          .send({ status: 'error' as const, db: 'error' as const, postgresVersion: null });
      }
    },
  );
};
