// `POST /slow-loads`: the slow moments the browser noticed (packages/shared/src/schemas/
// slow-load.ts), written to the server's lag log beside what the server noticed itself.
// Signed-in people only, `SLOW_LOAD_REPORTS_PER_MINUTE` each. Without RR_LAG_LOG_DIR there is no
// lag log, and the report is accepted and dropped.
import { AppError, SLOW_LOAD_REPORTS_PER_MINUTE, slowLoadsBody } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireUser } from '../auth/plugin.js';
import { RateLimiter } from '../errors/rate-limit.js';
import { errorResponse } from '../http/errors.js';
import type { LagLog } from '../performance/lag-log.js';

/** The path as it is stored: never its query or hash, which can hold anything. */
function withoutQuery(path: string): string {
  return path.split(/[?#]/, 1)[0] ?? path;
}

export const slowLoadRoutes: FastifyPluginAsyncZod<RouteDeps & { lagLog: LagLog | null }> = async (
  app,
  { now, lagLog },
) => {
  const limiter = new RateLimiter(SLOW_LOAD_REPORTS_PER_MINUTE, 60_000, now);

  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireUser(request);
  });

  app.post(
    '/slow-loads',
    {
      schema: {
        body: slowLoadsBody,
        response: {
          204: z.null().describe('No content'),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          429: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const { userId } = requireUser(request);
      if (!limiter.tryTake(userId)) throw new AppError('rate_limited', 429);
      const { page, appBuild, inBackground, loads } = request.body;
      const browser = request.headers['user-agent']?.slice(0, 300) ?? null;
      for (const { kind, startedMsAgo, path, ...load } of loads) {
        lagLog?.write({
          kind: `browser_${kind}`,
          startedAt: new Date(now().getTime() - startedMsAgo).toISOString(),
          userId,
          page: withoutQuery(page),
          path: path === null ? null : withoutQuery(path),
          ...load,
          inBackground,
          appBuild,
          browser,
        });
      }
      reply.code(204);
    },
  );
};
