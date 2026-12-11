// The questions program's HTTP app: answers Perguntar and holds the search model, apart from the
// API, so a question never takes the API's thread, memory or database connections from the people
// working on boards and tasks (docs/self-hosting.md, "Questions run apart").
//
// Only the API calls it, on the private network of the containers:
// - GET /api/v1/ask, passed on with the person's own credentials, which are checked again here;
// - POST /query-vector, the search box's words as a vector: no data of the company comes out;
// - GET /api/v1/health.
import cookie from '@fastify/cookie';
import { assertServerSupported, type Db } from '@rr/db';
import { SEARCH_QUERY_MAX, type Config } from '@rr/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, type FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { API_PREFIX } from '../app.js';
import { authPlugin } from '../auth/plugin.js';
import { GuardRegistry } from '../commands/guards.js';
import { recordServerError } from '../errors/server-errors.js';
import { registerErrorHandling, zodValidatorCompiler } from '../http/errors.js';
import { errorLogSerializer, requestLogSerializer } from '../http/log.js';
import { askRoutes } from '../routes/ask.js';
import { healthRoutes } from '../routes/health.js';
import { createDefaultSignal } from '../search/default-signal.js';
import type { Embedder } from '../search/embedding.js';
import { createQuestionQueue } from './question-limits.js';
import { QUERY_VECTOR_PATH } from './remote-embedder.js';

export type QuestionsAppDeps = {
  /** Light reads: who is asking, and the health check. */
  db: Db;
  /** The searches (question-db.ts). */
  questionDb: Db;
  config: Config;
  embedder: Embedder;
  now?: () => Date;
};

const queryVectorRoute: FastifyPluginAsyncZod<{ embedder: Embedder }> = async (
  app,
  { embedder },
) => {
  app.post(
    QUERY_VECTOR_PATH,
    {
      schema: {
        body: z.object({ text: z.string().min(1).max(SEARCH_QUERY_MAX) }),
        response: { 200: z.object({ vector: z.array(z.number()) }) },
      },
    },
    async (request) => {
      const [vector] = await embedder.embed([request.body.text], 'query');
      return { vector: vector! };
    },
  );
};

export async function buildQuestionsApp(deps: QuestionsAppDeps): Promise<FastifyInstance> {
  const { db, questionDb, config, embedder } = deps;
  const now = deps.now ?? (() => new Date());
  await assertServerSupported(db);
  const { signal: taskSearchSignal } = await createDefaultSignal(questionDb, embedder);

  const app = Fastify({
    logger:
      config.nodeEnv === 'test'
        ? false
        : { serializers: { req: requestLogSerializer, err: errorLogSerializer } },
  });
  app.setValidatorCompiler(zodValidatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app, (error, request, statusCode) =>
    recordServerError(db, now, error, request, statusCode),
  );
  await app.register(cookie);
  await app.register(authPlugin, { db, config, now });

  const routeDeps = { config, now, guards: new GuardRegistry(), taskSearchSignal };
  await app.register(healthRoutes, { ...routeDeps, db, prefix: API_PREFIX });
  await app.register(askRoutes, {
    ...routeDeps,
    db: questionDb,
    questionQueue: createQuestionQueue(),
    prefix: API_PREFIX,
  });
  await app.register(queryVectorRoute, { embedder });
  return app;
}
