import { users, visibleUserIds } from '@rr/db';
import {
  createUserBody,
  AppError,
  idParams,
  pageOf,
  pageQuery,
  temporaryPasswordBody,
  updateUserBody,
  userResponse,
  type UserResponse,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { profileColumns, profileResponseOf } from '../commands/profile-fields.js';
import { deleteSetupAccount } from '../commands/setup-account.js';
import { updateUser } from '../commands/user-edit.js';
import { createUser, endSessions, resetPassword } from '../commands/users.js';
import { errorResponse } from '../http/errors.js';
import { afterCursor, pageResponse, parsePage } from '../http/pagination.js';

const noContent = z.null().describe('No content');

type UserRow = Awaited<ReturnType<ReturnType<typeof selectUsers>['execute']>>[number];

function toResponse(user: UserRow): UserResponse {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    name: user.name,
    role: user.role,
    profileId: user.profileId,
    isActive: user.isActive,
    isSetupAccount: user.isSetupAccount,
    locale: user.locale,
    ...profileResponseOf(user),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export const userRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The users the actor can see, by name: the whole company; a guest only itself.
  app.get(
    '/users',
    {
      schema: {
        querystring: pageQuery,
        response: { 200: pageOf(userResponse), 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const rows = await selectUsers(db)
        .where(
          and(
            inArray(users.id, visibleUserIds(db, actor)),
            eq(users.isBot, false),
            afterCursor(users.name, users.id, cursor),
          ),
        )
        .orderBy(users.name, users.id)
        .limit(limit + 1);
      const items = rows.map(toResponse);
      return pageResponse(items, limit, (user) => user.name);
    },
  );

  // A teammate's profile uses the same person visibility as the user list.
  app.get(
    '/users/:id',
    {
      schema: {
        params: idParams,
        response: { 200: userResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const [user] = await selectUsers(db).where(
        and(
          eq(users.id, request.params.id),
          eq(users.isBot, false),
          inArray(users.id, visibleUserIds(db, actor)),
        ),
      );
      if (!user) throw new AppError('not_found', 404);
      return toResponse(user);
    },
  );

  // For `people.invite` (403 for everybody else). A username taken in any company, or an email
  // taken in this one → 409.
  app.post(
    '/users',
    {
      schema: {
        body: createUserBody,
        response: {
          201: userResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      // Whoever typed the initial password knows it: the person chooses their own at first login.
      const input = { ...request.body, isPasswordChangeRequired: true };
      const { result } = await executeCommand(db, { actor, now: now() }, createUser, input);
      const [user] = await selectUsers(db).where(eq(users.id, result.id));
      return reply.code(201).send(toResponse(user!));
    },
  );

  // Configurações › Usuários: name, username, email (`people.edit`), teams (`people.edit`),
  // profile (`people.bind_profiles`), deactivate or reactivate (`people.deactivate`). Somebody
  // the actor cannot see → 404; nobody deactivates themself, and an active Administrador stays
  // (422); joining a team as in POST /teams/:id/members → 403 `cannot_add_self_to_team`,
  // `team_widens_own_reach`, `team_widens_others_reach` or `team_opens_unadministered_work`.
  // People are never deleted; only install.sh's `admin` is, with DELETE below.
  app.patch(
    '/users/:id',
    {
      schema: {
        params: idParams,
        body: updateUserBody,
        response: {
          200: userResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, updateUser, {
        id: request.params.id,
        changes: request.body,
      });
      const [user] = await selectUsers(db).where(eq(users.id, request.params.id));
      return toResponse(user!);
    },
  );

  // Configurações › Usuários › Excluir: deletes install.sh's `admin` / `admin` for good
  // (`people.deactivate`; commands/setup-account.ts). Anybody else: 422 `not_setup_account`,
  // people are deactivated. No other active Administrador: 422 `last_administrator`. Rows of its
  // own it would leave behind: 409 `setup_account_in_use`. Deleting oneself ends one's sessions.
  app.delete(
    '/users/:id',
    {
      schema: {
        params: idParams,
        response: {
          204: noContent,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteSetupAccount, {
        id: request.params.id,
      });
      return reply.code(204).send(null);
    },
  );

  // Configurações › Usuários › Redefinir senha, for administrators (403 for everybody else): the
  // person gets the temporary password, is signed out everywhere, and must choose their own at
  // their next login. Only from a browser session: an API token cannot take over an account.
  app.post(
    '/users/:id/temporary-password',
    {
      config: { requiresBrowserSession: true },
      schema: {
        params: idParams,
        body: temporaryPasswordBody,
        response: {
          204: noContent,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, resetPassword, {
        userId: request.params.id,
        password: request.body.password,
      });
      return reply.code(204).send(null);
    },
  );

  // Configurações › Usuários › Encerrar sessões, for administrators: signs the person out
  // everywhere, password unchanged. Only from a browser session, like the reset.
  app.delete(
    '/users/:id/sessions',
    {
      config: { requiresBrowserSession: true },
      schema: {
        params: idParams,
        response: { 204: noContent, 401: errorResponse, 403: errorResponse, 404: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, endSessions, { userId: request.params.id });
      return reply.code(204).send(null);
    },
  );
};

/** The columns `toResponse` needs. */
function selectUsers(db: RouteDeps['db']) {
  return db
    .select({
      ...profileColumns,
      username: users.username,
      email: users.email,
      name: users.name,
      role: users.role,
      profileId: users.profileId,
      isActive: users.isActive,
      isSetupAccount: users.isSetupAccount,
      locale: users.locale,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users);
}
