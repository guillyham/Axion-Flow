// Deterministic history answers use the same authenticated visibility and pluggable search as the picker.
import { askQuery, askResponse } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { answerHistoryQuestion } from '../search/ask-answer.js';
export const askRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, taskSearchSignal, now },
) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/ask',
    {
      schema: {
        tags: ['Search'],
        summary: 'Find visible task evidence for a Portuguese history question',
        querystring: askQuery,
        response: { 200: askResponse, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { q, topic, offset } = request.query;
      const actor = requireActor(request);
      return answerHistoryQuestion(db, actor, q, taskSearchSignal, {
        previousTopic: topic,
        offset,
        now: now(),
      });
    },
  );
};
