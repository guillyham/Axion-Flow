// Meu perfil (user request 2026-11-29): `GET`/`PATCH /me/profile`, the photo (`PUT`/`DELETE
// /me/photo`, shown to colleagues at `GET /users/:id/photo`) and Redefinir senha (`POST
// /me/password`). Only one's own profile: no route here takes a user id to change.
import multipart from '@fastify/multipart';
import { assertCanSee, companies, users, type Db } from '@rr/db';
import {
  AppError,
  APP_LOCALES,
  changePasswordBody,
  idParams,
  MAX_PHOTO_BYTES,
  myProfileResponse,
  profileApiCredentialsResponse,
  updateMyProfileBody,
  type AppLocale,
  type MyProfileResponse,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireUser } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { changeOwnPassword, setOwnPhoto, updateOwnProfile } from '../commands/my-profile.js';
import { profileColumns, profileResponseOf } from '../commands/profile-fields.js';
import {
  ensureOwnApiCredentials,
  regenerateOwnApiCredentials,
} from '../commands/profile-api-credentials.js';
import { imageTypeOfFile } from '../files/image-type.js';
import type { FileStore } from '../files/store.js';
import { errorResponse, zodValidatorCompiler } from '../http/errors.js';

/** The actor's own profile as `GET /me/profile` answers it. */
export async function readMyProfile(db: Db, userId: string): Promise<MyProfileResponse> {
  const [row] = await db
    .select({
      ...profileColumns,
      username: users.username,
      name: users.name,
      email: users.email,
      locale: users.locale,
      companyTimeZone: companies.timezone,
    })
    .from(users)
    .innerJoin(companies, eq(companies.id, users.companyId))
    .where(eq(users.id, userId));
  if (!row) throw new AppError('not_found', 404);
  // A locale from before Meu perfil that the app does not speak reads as the first it does.
  const locale = (APP_LOCALES as readonly string[]).includes(row.locale)
    ? (row.locale as AppLocale)
    : APP_LOCALES[0];
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    email: row.email,
    locale,
    companyTimeZone: row.companyTimeZone,
    ...profileResponseOf(row),
  };
}

const errors = { 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse };

/** For the API document only: the photo upload's body (it is read as a stream). */
const photoBodyDoc = z
  .object({ file: z.string().describe('The image (PNG, JPEG, WebP or GIF), at most 5 MB.') })
  .describe('multipart/form-data');

export const myProfileRoutes: FastifyPluginAsyncZod<RouteDeps & { files: FileStore }> = async (
  app,
  { db, now, files, config },
) => {
  // One image per request. Busboy stops one byte past the limit, so the store sees the excess.
  await app.register(multipart, {
    limits: { fileSize: MAX_PHOTO_BYTES + 1, files: 1, fields: 0, parts: 1, headerPairs: 50 },
    throwFileSizeLimit: false,
  });

  app.addHook('preValidation', async (request) => {
    requireUser(request);
  });

  app.get(
    '/me/profile',
    { schema: { response: { 200: myProfileResponse, ...errors } } },
    async (request) => readMyProfile(db, requireUser(request).userId),
  );

  app.post(
    '/me/api-credentials',
    {
      schema: {
        security: [{ sessionCookie: [] }],
        body: z.strictObject({}),
        response: { 200: profileApiCredentialsResponse, ...errors, 503: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      reply.header('Cache-Control', 'no-store');
      if (!request.auth?.session) throw new AppError('forbidden', 403);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        ensureOwnApiCredentials(config.secretsKey),
        request.body,
      );
      return result;
    },
  );

  app.post(
    '/me/api-credentials/regenerate',
    {
      schema: {
        summary: 'Replace both API credentials immediately (session required)',
        security: [{ sessionCookie: [] }],
        body: z.strictObject({}),
        response: { 200: profileApiCredentialsResponse, ...errors, 503: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      reply.header('Cache-Control', 'no-store');
      if (!request.auth?.session) throw new AppError('forbidden', 403);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        regenerateOwnApiCredentials(config.secretsKey),
        request.body,
      );
      return result;
    },
  );

  // Any of name, email, Língua and the profile fields; null or "" clears one. Answers the whole
  // profile. An email another person of the company has → 409 with `details.field`.
  app.patch(
    '/me/profile',
    {
      schema: {
        body: updateMyProfileBody,
        response: { 200: myProfileResponse, ...errors, 409: errorResponse },
      },
    },
    async (request) => {
      const actor = requireUser(request);
      await executeCommand(db, { actor, now: now() }, updateOwnProfile, { changes: request.body });
      return readMyProfile(db, actor.userId);
    },
  );

  // A new photo (field `file`): PNG, JPEG, WebP or GIF by its bytes, else 422 `not_an_image`; over
  // 5 MB → 413. Answers the whole profile, with the photo's new address.
  app.put(
    '/me/photo',
    {
      schema: {
        consumes: ['multipart/form-data'],
        body: photoBodyDoc,
        response: { 200: myProfileResponse, ...errors, 413: errorResponse, 422: errorResponse },
      },
      validatorCompiler: (route) =>
        route.httpPart === 'body' ? () => ({ value: undefined }) : zodValidatorCompiler(route),
    },
    async (request) => {
      const actor = requireUser(request);
      if (!request.isMultipart()) {
        throw new AppError('validation', 400, undefined, 'Send the photo as multipart/form-data');
      }
      const part = await request.file();
      if (!part || part.fieldname !== 'file') {
        part?.file.resume();
        throw new AppError('validation', 400, undefined, 'Send the photo in the field `file`');
      }
      const { fileKey } = await files.saveFile(part.file, MAX_PHOTO_BYTES);
      try {
        const contentType = await imageTypeOfFile(files.pathOf(fileKey));
        if (contentType === null) throw new AppError('not_an_image', 422);
        await executeCommand(db, { actor, now: now() }, setOwnPhoto, {
          photo: { fileKey, contentType },
        });
      } catch (error) {
        await files.removeFile(fileKey);
        throw error;
      }
      return readMyProfile(db, actor.userId);
    },
  );

  // Takes the photo off: the avatar shows the initials again.
  app.delete(
    '/me/photo',
    { schema: { response: { 200: myProfileResponse, ...errors } } },
    async (request) => {
      const actor = requireUser(request);
      await executeCommand(db, { actor, now: now() }, setOwnPhoto, { photo: null });
      return readMyProfile(db, actor.userId);
    },
  );

  // Redefinir senha: 204 when the current password is right (422 `wrong_current_password`
  // otherwise). The person's other sessions end; this one stays.
  app.post(
    '/me/password',
    {
      // The way out of a temporary password an administrator gave (auth/plugin.ts).
      config: { allowedDuringPasswordChange: true },
      schema: {
        body: changePasswordBody,
        response: { 204: z.null().describe('No content'), ...errors, 422: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      await executeCommand(db, { actor, now: now() }, changeOwnPassword, {
        ...request.body,
        keepSessionId: request.auth?.session?.id ?? null,
      });
      reply.code(204);
    },
  );

  // A person's photo, for whoever sees the person (the whole company; a guest only itself);
  // else, or with no photo, 404. Shown inline, so only the image types the upload accepted.
  // The address changes with every photo (`?v=`), so the browser may keep it.
  app.get(
    '/users/:id/photo',
    {
      schema: {
        params: idParams,
        response: { 200: z.any().describe('The image'), ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      await assertCanSee('user', db, actor, request.params.id);
      const [row] = await db
        .select({ fileKey: users.avatarFileKey, contentType: users.avatarContentType })
        .from(users)
        .where(eq(users.id, request.params.id));
      const file = row?.fileKey ? await files.openFile(row.fileKey) : null;
      if (!row?.contentType || !file) throw new AppError('not_found', 404);
      return reply
        .header('content-type', row.contentType)
        .header('content-length', file.sizeBytes)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(file.stream);
    },
  );
};
