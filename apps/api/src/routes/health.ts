import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { PUBLIC } from '../http/openapi.js';

// Only what a load balancer needs: whether the API and its database answer. Anyone may call it
// without logging in, so it names no software or version (the startup check reads the version).
export const healthResponse = z.object({
  status: z.literal('ok'),
  db: z.literal('ok'),
});

export const unhealthyResponse = z.object({
  status: z.literal('error'),
  db: z.literal('error'),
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
        await db.execute(sql`SELECT 1`);
        return { status: 'ok' as const, db: 'ok' as const };
      } catch (error) {
        request.log.error({ err: error }, 'Health check: database unreachable');
        return reply.code(503).send({ status: 'error' as const, db: 'error' as const });
      }
    },
  );
};
