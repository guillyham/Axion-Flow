// GET /ask in an API that leaves questions to the questions program (RR_QUESTIONS_URL): it checks
// the login, passes the question on with the person's own credentials and sends the answer back
// untouched. Nothing about the question runs here, so however many people ask, this process and
// its database connections stay free for everything else.
import { AppError } from '@rr/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { API_PREFIX } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { askerLeft } from '../http/asker-left.js';
import { askRouteSchema } from '../routes/ask.js';

/** Longer than the line and an answer take: the questions program gives up first. */
const ANSWER_LIMIT_MS = 90_000;
/** What says who is asking (auth/plugin.ts); the questions program checks it again. */
const CREDENTIAL_HEADERS = ['authorization', 'app-key', 'user-token', 'cookie'];

function credentialsOf(request: FastifyRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of CREDENTIAL_HEADERS) {
    const value = request.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  return headers;
}

export const passOnQuestionRoutes: FastifyPluginAsyncZod<{ questionsUrl: string }> = async (
  app,
  { questionsUrl },
) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get('/ask', { schema: askRouteSchema }, async (request, reply) => {
    const { q, topic, offset } = request.query;
    const url = new URL(`${API_PREFIX}/ask`, questionsUrl);
    url.searchParams.set('q', q);
    if (topic !== undefined) url.searchParams.set('topic', topic);
    if (offset !== undefined) url.searchParams.set('offset', String(offset));
    let answer: Response;
    let body: string;
    try {
      answer = await fetch(url, {
        headers: credentialsOf(request),
        signal: AbortSignal.any([askerLeft(reply), AbortSignal.timeout(ANSWER_LIMIT_MS)]),
      });
      body = await answer.text();
    } catch (error) {
      request.log.warn({ err: error }, 'the questions program did not answer');
      throw new AppError('questions_unavailable', 503);
    }
    reply.header('Cache-Control', 'no-store').type('application/json; charset=utf-8');
    // Already checked and serialized there: text passes through as it is.
    return reply.code(answer.status as 200).send(body as never);
  });
};
