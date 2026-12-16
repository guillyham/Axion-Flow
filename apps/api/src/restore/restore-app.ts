// The restore program's HTTP app (apps/worker/src/restore-server.ts starts it). Only the api calls
// it, on the private network of the containers; it publishes no port. It checks every login
// again itself, so being on that network is not enough to restore anything.
import cookie from '@fastify/cookie';
import { assertServerSupported, type Db } from '@rr/db';
import { AppError, RESTORE_TOKEN_HEADER, type Config } from '@rr/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler } from 'fastify-type-provider-zod';
import { API_PREFIX } from '../api-prefix.js';
import { authPlugin } from '../auth/plugin.js';
import { registerErrorHandling, zodValidatorCompiler } from '../http/errors.js';
import { errorLogSerializer, requestLogSerializer } from '../http/log.js';
import { RESTORE_PATH, restoreRoutes } from '../routes/restore.js';
import { refuseWhileClosed } from './closed-app.js';
import type { RestoreActions } from './restore-actions.js';

const HEALTH_PATH = `${API_PREFIX}/health`;

export async function buildRestoreApp(deps: {
  db: Db;
  config: Config;
  actions: RestoreActions;
  now?: () => Date;
}): Promise<FastifyInstance> {
  const { db, config, actions } = deps;
  const now = deps.now ?? (() => new Date());
  await assertServerSupported(db);
  const app = Fastify({
    logger:
      config.nodeEnv === 'test'
        ? false
        : { serializers: { req: requestLogSerializer, err: errorLogSerializer } },
  });
  app.setValidatorCompiler(zodValidatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // Not in the error registry: that is a table of the database being replaced. The log has it.
  registerErrorHandling(app);

  refuseWhileClosed(app, {
    isClosed: () => actions.isClosed(),
    statePath: `${API_PREFIX}${RESTORE_PATH}`,
    healthPath: HEALTH_PATH,
    answerState: async (request, reply) => {
      const token = request.headers[RESTORE_TOKEN_HEADER];
      if (typeof token !== 'string' || !actions.holdsToken(token))
        throw actions.isClosed() ? new AppError('restoring', 503) : new AppError('not_found', 404);
      return reply.header('Cache-Control', 'no-store').send({ state: actions.current() });
    },
  });
  // Asks nothing of the database: it answers while that is being replaced.
  app.get(HEALTH_PATH, async () => ({ status: 'ok' }));
  await app.register(cookie);
  await app.register(authPlugin, { db, config, now });
  await app.register(restoreRoutes, { db, actions, prefix: API_PREFIX });
  return app;
}
