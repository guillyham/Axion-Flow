// Deterministic history answers use the same authenticated visibility and pluggable search as the picker.
import { askQuery, askResponse } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { askerLeft } from '../http/asker-left.js';
import { errorResponse } from '../http/errors.js';
import type { QuestionQueue } from '../questions/question-queue.js';
import { answerHistoryQuestion } from '../search/ask-answer.js';

/** Shared with the API that passes questions on (questions/pass-on-question.ts). */
export const askRouteSchema = {
  tags: ['Search'],
  summary: 'Find visible task evidence for a Portuguese history question',
  querystring: askQuery,
  response: { 200: askResponse, 400: errorResponse, 401: errorResponse, 503: errorResponse },
};

export const askRoutes: FastifyPluginAsyncZod<
  RouteDeps & { questionQueue: QuestionQueue }
> = async (app, { db, taskSearchSignal, now, questionQueue }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get('/ask', { schema: askRouteSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { q, topic, offset } = request.query;
    const actor = requireActor(request);
    const answer = () =>
      answerHistoryQuestion(db, actor, q, taskSearchSignal, {
        previousTopic: topic,
        offset,
        now: now(),
      });
    return questionQueue.run(actor.id, answer, askerLeft(reply));
  });
};
