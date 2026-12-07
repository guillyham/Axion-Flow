// Configurações › Importar over HTTP (owner request 2026-12-07): bringing data over from another
// system. Runrun.it is the only source today; the run routes are the same for any source.
// - `GET /company/imports`: the company's run going now, or its last one since the server
//   started; `{ run: null }` for none. The panel asks it every second or two while a run goes.
// - `GET /company/imports/runrunit`: what earlier runs brought in (for the stage switches) and
//   whether one stopped halfway.
// - `POST /company/imports/runrunit`: Importar. Checks the credentials with one small request
//   (422 `import_source_refused` when Runrun.it refuses them), then answers 202 with the run.
//   One run at a time on the server: another start gets 409 `import_running`.
// - `POST /company/imports/stop`: Parar. The run stops once the request in flight comes back.
//
// Administrators only (the Administrador profile, as for E-mail): everyone else gets 404, before
// their body is read. Only a person signed in through the browser (`requiresBrowserSession`), as
// for the token routes: the start carries a source's credentials. The credentials are never
// stored, logged or sent back (imports/runrunit-import-job.ts).
import {
  AppError,
  currentImportResponse,
  runrunitImportStateResponse,
  startRunrunitImportBody,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireUser } from '../auth/plugin.js';
import { isAdministrator } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';
import type { ImportRuns } from '../imports/import-runs.js';
import {
  runrunitImportState,
  startRunrunitImport,
  type RunrunitImportOptions,
} from '../imports/runrunit-import-job.js';

export type ImportRouteOptions = RouteDeps & {
  importRuns: ImportRuns;
  runrunit: RunrunitImportOptions;
};

const readErrors = { 401: errorResponse, 403: errorResponse, 404: errorResponse };
const runAnswer = z.object({ run: currentImportResponse.shape.run.unwrap() });

export const importRoutes: FastifyPluginAsyncZod<ImportRouteOptions> = async (
  app,
  { db, now, importRuns, runrunit },
) => {
  // Who is asking comes first: no login → 401, not an administrator → 404, whatever the body.
  app.addHook('preValidation', async (request) => {
    const actor = requireUser(request);
    if (!(await isAdministrator(db, actor))) throw new AppError('not_found', 404);
  });

  app.get(
    '/company/imports',
    {
      config: { requiresBrowserSession: true },
      schema: { response: { 200: currentImportResponse, ...readErrors } },
    },
    async (request) => ({ run: importRuns.latest(requireUser(request).companyId) }),
  );

  app.get(
    '/company/imports/runrunit',
    {
      config: { requiresBrowserSession: true },
      schema: { response: { 200: runrunitImportStateResponse, ...readErrors } },
    },
    async (request) => runrunitImportState(db, requireUser(request).companyId, runrunit),
  );

  app.post(
    '/company/imports/runrunit',
    {
      config: { requiresBrowserSession: true },
      schema: {
        body: startRunrunitImportBody,
        response: {
          202: runAnswer,
          400: errorResponse,
          ...readErrors,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      const run = await startRunrunitImport({
        db,
        runs: importRuns,
        options: runrunit,
        companyId: actor.companyId,
        userId: actor.userId,
        body: request.body,
        now,
      });
      request.log.info({ importRun: run.id, source: run.source, stages: run.stages }, 'import');
      return reply.code(202).send({ run });
    },
  );

  app.post(
    '/company/imports/stop',
    {
      config: { requiresBrowserSession: true },
      schema: { response: { 200: runAnswer, ...readErrors, 409: errorResponse } },
    },
    async (request) => ({ run: importRuns.stop(requireUser(request).companyId) }),
  );
};
