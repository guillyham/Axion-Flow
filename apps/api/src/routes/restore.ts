// Restaurar backup over HTTP (restore design, 2026-12-16), served twice with the same checks:
// - by the restore program (restore/restore-app.ts), the only one that may replace the database;
// - by the api, which checks who is asking and passes the request on (restore/pass-on-restore.ts).
// The steps, in the order the screen takes them:
// - `GET /company/backups/restore`: where the restore is, null when none was begun.
// - `POST …`: makes room for the file. `PUT …/:id/pieces?offset=`: its bytes, a piece at a time.
// - `POST …/:id/check`: the whole file arrived; each part's one-time key opens it.
// - `POST …/:id/start`: closes the app and restores. Its answer's token follows the restore while
//   nobody's login can be checked (`x-restore-token` on the GET).
// - `DELETE …/:id`: throws the file away.
// Administrators only, from the browser, as every backup route (routes/backups.ts): to anyone
// else it is not there.
import { canManageBackups, users, type Db } from '@rr/db';
import {
  AppError,
  checkRestoreBody,
  currentRestoreResponse,
  idInput,
  RESTORE_PIECE_BYTES,
  restoreStateResponse,
  startedRestoreResponse,
  startRestoreBody,
  startRestoreUploadBody,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireActor, requireUser } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import type { RestoreActions } from '../restore/restore-actions.js';

export const RESTORE_PATH = '/company/backups/restore';

const idParams = z.object({ id: idInput });
const readErrors = { 401: errorResponse, 404: errorResponse, 503: errorResponse };
const writeErrors = { 400: errorResponse, 409: errorResponse, ...readErrors };

/** The routes as both programs declare them. */
export const restoreSchemas = {
  current: { response: { 200: currentRestoreResponse, ...readErrors } },
  begin: {
    body: startRestoreUploadBody,
    response: { 201: restoreStateResponse, ...writeErrors },
  },
  piece: {
    params: idParams,
    querystring: z.object({ offset: z.coerce.number().int().nonnegative() }),
    response: { 200: restoreStateResponse, ...writeErrors },
  },
  check: {
    params: idParams,
    body: checkRestoreBody,
    response: { 202: restoreStateResponse, ...writeErrors },
  },
  start: {
    params: idParams,
    body: startRestoreBody,
    response: { 202: startedRestoreResponse, ...writeErrors },
  },
  discard: { params: idParams, response: { 204: z.null(), ...writeErrors } },
};

export const browserOnly = { requiresBrowserSession: true };

/** Who is asking comes first, and pieces arrive as they are: for this plugin's routes only. */
export function prepareRestoreRoutes(app: FastifyInstance, db: Db): void {
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!(await canManageBackups(db, actor))) throw new AppError('not_found', 404);
  });
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: RESTORE_PIECE_BYTES },
    (_request, body, done) => done(null, body),
  );
}

export const restoreRoutes: FastifyPluginAsyncZod<{ db: Db; actions: RestoreActions }> = async (
  app,
  { db, actions },
) => {
  prepareRestoreRoutes(app as unknown as FastifyInstance, db);
  const config = browserOnly;

  app.get(RESTORE_PATH, { config, schema: restoreSchemas.current }, async () => ({
    state: actions.current(),
  }));

  app.post(RESTORE_PATH, { config, schema: restoreSchemas.begin }, async (request, reply) =>
    reply.code(201).send(await actions.beginUpload(request.body)),
  );

  app.put(
    `${RESTORE_PATH}/:id/pieces`,
    { config, schema: restoreSchemas.piece, bodyLimit: RESTORE_PIECE_BYTES },
    async (request) => {
      if (!Buffer.isBuffer(request.body)) throw new AppError('validation', 400);
      return actions.receivePiece(request.params.id, request.query.offset, request.body);
    },
  );

  app.post(
    `${RESTORE_PATH}/:id/check`,
    { config, schema: restoreSchemas.check },
    async (request, reply) =>
      reply.code(202).send(await actions.check(request.params.id, request.body)),
  );

  app.post(
    `${RESTORE_PATH}/:id/start`,
    { config, schema: restoreSchemas.start },
    async (request, reply) => {
      const actor = requireUser(request);
      const [person] = await db
        .select({ id: users.id, name: users.name, companyId: users.companyId })
        .from(users)
        .where(eq(users.id, actor.userId));
      return reply.code(202).send(await actions.start(request.params.id, person!, request.body));
    },
  );

  app.delete(
    `${RESTORE_PATH}/:id`,
    { config, schema: restoreSchemas.discard },
    async (request, reply) => {
      await actions.discard(request.params.id);
      return reply.code(204).send(null);
    },
  );
};
