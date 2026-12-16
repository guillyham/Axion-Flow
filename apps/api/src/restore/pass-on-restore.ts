// The restore routes in the api: it checks who is asking and passes the request on to the restore
// program, which checks again. The api itself could not restore anything: its database role may not
// touch a table's definition, nor what is in the history.
import { AppError, RESTORE_PIECE_BYTES, type Config } from '@rr/shared';
import type { Db } from '@rr/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  browserOnly,
  prepareRestoreRoutes,
  RESTORE_PATH,
  restoreSchemas,
} from '../routes/restore.js';
import type { ImportRuns } from '../imports/import-runs.js';
import type { ClosedApp } from './closed-app.js';

/** A piece written to a slow disk, and then some. Checking and restoring never hold a request. */
const ANSWER_LIMIT_MS = 120_000;

/**
 * Sends the request to the restore program as it came, and its answer back untouched.
 * `beforeAnswering` runs between the two.
 */
export async function passOnToRestore(
  request: FastifyRequest,
  reply: FastifyReply,
  restoreUrl: string | null,
  beforeAnswering: () => Promise<void> = async () => {},
): Promise<FastifyReply> {
  // A server without the program offers no restore at all (`canRestore` in the overview).
  if (restoreUrl === null) throw new AppError('not_found', 404);
  const headers: Record<string, string> = {};
  for (const name of ['cookie', 'content-type', 'x-restore-token']) {
    const value = request.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  const { body } = request;
  let answer: Response;
  let text: string;
  try {
    answer = await fetch(new URL(request.url, restoreUrl), {
      method: request.method,
      headers,
      ...(body == null
        ? {}
        : { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) }),
      signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
    });
    text = await answer.text();
  } catch (error) {
    request.log.warn({ err: error }, 'the restore program did not answer');
    throw new AppError('restore_unavailable', 503);
  }
  await beforeAnswering();
  reply.code(answer.status).header('Cache-Control', 'no-store');
  if (text === '') return reply.send(null);
  // Already checked and serialized there: it passes through as it is.
  return reply
    .type('application/json; charset=utf-8')
    .serializer((sent) => sent as string)
    .send(text);
}

export const passOnRestoreRoutes: FastifyPluginAsyncZod<{
  db: Db;
  config: Config;
  closedApp: ClosedApp;
  importRuns: ImportRuns;
}> = async (app, { db, config: { restoreUrl }, closedApp, importRuns }) => {
  prepareRestoreRoutes(app as unknown as FastifyInstance, db);
  const config = browserOnly;
  const passOn = (request: FastifyRequest, reply: FastifyReply) =>
    passOnToRestore(request, reply, restoreUrl) as never;

  app.get(RESTORE_PATH, { config, schema: restoreSchemas.current }, passOn);
  app.post(RESTORE_PATH, { config, schema: restoreSchemas.begin }, passOn);
  app.put(
    `${RESTORE_PATH}/:id/pieces`,
    { config, schema: restoreSchemas.piece, bodyLimit: RESTORE_PIECE_BYTES },
    passOn,
  );
  app.post(`${RESTORE_PATH}/:id/check`, { config, schema: restoreSchemas.check }, passOn);
  app.post(
    `${RESTORE_PATH}/:id/start`,
    { config, schema: restoreSchemas.start },
    (request, reply) => {
      // It would go on writing, into the restored tables.
      if (importRuns.isBusy) throw new AppError('import_running', 409);
      // Closed before anyone hears it started: nothing more may be written to what is replaced.
      return passOnToRestore(request, reply, restoreUrl, () => closedApp.look()) as never;
    },
  );
  app.delete(`${RESTORE_PATH}/:id`, { config, schema: restoreSchemas.discard }, passOn);
};
