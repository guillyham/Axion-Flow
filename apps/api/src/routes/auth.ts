import { permissionsOfUser, users } from '@rr/db';
import {
  actorRoles,
  AppError,
  cleanText,
  expandPermissions,
  normalisePreferences,
  ownProfileResponse,
  photoUrlOf,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { findUserByCredentials, PASSWORD_MAX_LENGTH } from '../auth/passwords.js';
import { requireUser } from '../auth/plugin.js';
import {
  createSession,
  revokeSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from '../auth/sessions.js';
import { executeCommand } from '../commands/bus.js';
import { errorResponse } from '../http/errors.js';
import { PUBLIC } from '../http/openapi.js';
import { preferencesResponse, visiblePreferences } from './me.js';

// Not `usernameInput`: a malformed username gets the same 401 as an unknown one, not a 400 that
// would tell the two apart.
export const loginBody = z.object({
  username: z.string().overwrite(cleanText).toLowerCase().min(1).max(255),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const meResponse = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string(),
  /** Optional: people log in with the username. */
  email: z.string().nullable(),
  role: z.enum(actorRoles),
  /** Their permission profile and everything it lets them do (spec §23): the screens hide the rest. */
  profile: ownProfileResponse,
  /** Without boards and task tabs the person can no longer see. */
  preferences: preferencesResponse,
  /** Meu perfil's photo for the top bar's avatar; null: the initials. */
  photoUrl: z.string().nullable(),
});

const noContent = z.null().describe('No content');

export const authRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config, now }) => {
  // 204 and the `rr_session` cookie. Unknown username, wrong password and inactive user all give
  // the same 401. There is no email login (decided 2026-11-28).
  app.post(
    '/auth/login',
    {
      schema: {
        security: PUBLIC,
        body: loginBody,
        response: { 204: noContent, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request, reply) => {
      const { username, password } = request.body;
      const user = await findUserByCredentials(db, username, password);
      if (!user) {
        throw new AppError('unauthenticated', 401, undefined, 'Invalid username or password');
      }
      const session = await createSession(db, user.id, now());
      reply.setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(config));
      // A handler that returns nothing after setting 204 sends the empty answer.
      reply.code(204);
    },
  );

  // Ends the session of the cookie and clears the cookie. Always 204, logged in or not.
  app.post(
    '/auth/logout',
    { schema: { security: PUBLIC, response: { 204: noContent } } },
    async (request, reply) => {
      const auth = request.auth;
      if (auth?.session) {
        await executeCommand(db, { actor: auth.actor, now: now() }, revokeSession, {
          sessionId: auth.session.id,
        });
      }
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      // A handler that returns nothing after setting 204 sends the empty answer.
      reply.code(204);
    },
  );

  app.get(
    '/auth/me',
    { schema: { response: { 200: meResponse, 401: errorResponse, 403: errorResponse } } },
    async (request) => {
      const actor = requireUser(request);
      const [user] = await db
        .select({
          id: users.id,
          name: users.name,
          username: users.username,
          email: users.email,
          role: users.role,
          preferences: users.preferences,
          avatarFileKey: users.avatarFileKey,
        })
        .from(users)
        .where(eq(users.id, actor.userId));
      if (!user) throw new AppError('unauthenticated', 401);
      const preferences = await visiblePreferences(
        db,
        actor,
        normalisePreferences(user.preferences),
      );
      const holder = await permissionsOfUser(db, actor.companyId, actor.userId);
      if (!holder) throw new AppError('unauthenticated', 401);
      const profile = {
        id: holder.profileId,
        name: holder.profileName,
        isAdministrator: holder.isAdministrator,
        permissions: expandPermissions(holder),
      };
      const { avatarFileKey, ...fields } = user;
      return { ...fields, profile, preferences, photoUrl: photoUrlOf(user.id, avatarFileKey) };
    },
  );
};
