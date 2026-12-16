// Anexos › Baixar: the project's files as one .zip (projects/project-files-zip.ts). A GET, like a
// single file's download, so it serves whoever may download a file, bots included, by the same
// rules: a read token, the same visibility.
import { idParams, projectFileZipQuery } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { companyTimeZone } from '../commands/timers.js';
import { attachmentDisposition } from '../files/names.js';
import type { FileStore } from '../files/store.js';
import { errorResponse } from '../http/errors.js';
import { projectFilesZip } from '../projects/project-files-zip.js';

export const projectFilesZipRoutes: FastifyPluginAsyncZod<
  RouteDeps & { files: FileStore }
> = async (app, { db, now, files }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/projects/:id/attachments/zip',
    {
      schema: {
        params: idParams,
        querystring: projectFileZipQuery,
        description:
          'The files the Anexos list shows for `search` and `extensions` (`sql,png`; ' +
          '`no_extension` for names without one), or the `ids` among them, as one .zip, ' +
          'newest first. Files the caller cannot see are left out. Too many files or bytes → 413 ' +
          '`zip_too_large`.',
        response: {
          200: z.any().describe('The .zip file'),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          413: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const zip = await projectFilesZip(
        db,
        files,
        request.log,
        actor,
        request.params.id,
        request.query,
        { timeZone: await companyTimeZone(db, actor.companyId), now: now() },
      );
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', attachmentDisposition(zip.fileName))
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(zip.stream);
    },
  );
};
