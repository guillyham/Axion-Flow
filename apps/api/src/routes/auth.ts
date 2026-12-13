import { permissionsOfUser, users, type Db } from '@rr/db';
import {
  actorRoles,
  AppError,
  backupProblems,
  cleanText,
  expandPermissions,
  normalisePreferences,
  ownProfileResponse,
  photoUrlOf,
  reachesOfHolder,
  sharedTabResponse,
  type Actor,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { ConcurrencyLimitBusyError } from '../auth/concurrency-limit.js';
import { LoginThrottle } from '../auth/login-throttle.js';
import { findUserByCredentials, PASSWORD_MAX_LENGTH } from '../auth/passwords.js';
import { requireUser } from '../auth/plugin.js';
import {
  createSession,
  revokeSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from '../auth/sessions.js';
import { readInstallationId } from '../backups/installation-id.js';
import { backupProblemOf } from '../commands/backup-overview.js';
import { executeCommand } from '../commands/bus.js';
import { actorCan } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';
import { setupAccountIdOf } from '../initial-admin.js';
import { PUBLIC } from '../http/openapi.js';
import { preferencesResponse, visiblePreferences } from './me.js';
import { unopenedSharedTabs } from './task-shares.js';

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
  /**
   * The tasks someone shared with the person that they have not opened yet and still see
   * (Compartilhar): the web app shows each as a glowing tab, putting it back among the tabs if a
   * save left it out. One per task, the newest share.
   */
  sharedTabs: z.array(sharedTabResponse),
  /** Meu perfil's photo for the top bar's avatar; null: the initials. */
  photoUrl: z.string().nullable(),
  /**
   * The install's `admin` / `admin` setup account still exists (initial-admin.ts): the top bar
   * shows an alert. Only for people whose Desativar pessoas reaches that account, the ones who may
   * delete it; false for everyone else.
   */
  setupAccountExists: z.boolean(),
  /** This is the setup account: the app shows only Configurações › Usuários (auth/setup-account.ts). */
  isSetupAccount: z.boolean(),
  /**
   * An administrator gave the person a temporary password: until they choose their own
   * (`POST /me/password`), every other request of their session gets 403 `password_change_required`.
   */
  mustChangePassword: z.boolean(),
  /**
   * What is wrong with the backups (Configurações › Backup), for the top bar's alert; only for
   * administrators, who manage them: null for everyone else and when all is well.
   */
  backupProblem: z.enum(backupProblems).nullable(),
});

const noContent = z.null().describe('No content');

/** When every login check is busy (the hash cap is full), the client tries again this soon. */
const BUSY_RETRY_AFTER_SECONDS = 1;

/**
 * The 429 of a throttled login. `Retry-After` and `details.retryAfterSeconds` say the same; the
 * login screen reads the second to tell the person how long to wait.
 */
function tooManyLogins(reply: FastifyReply, retryAfterSeconds: number): AppError {
  reply.header('retry-after', String(retryAfterSeconds));
  return new AppError(
    'rate_limited',
    429,
    { retryAfterSeconds },
    'Too many login attempts; try again later',
  );
}

/**
 * Whether the company still has the setup account and this person may delete it (setup-account.ts).
 */
async function mayDeleteSetupAccount(db: Db, actor: Actor): Promise<boolean> {
  const setupAccountId = await setupAccountIdOf(db, actor.companyId);
  if (setupAccountId === null) return false;
  return actorCan(db, actor, 'people.deactivate', { personId: setupAccountId });
}

export const authRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config, now }) => {
  const throttle = new LoginThrottle(now);

  // 204 and the `rr_session` cookie. Unknown username, wrong password and inactive user all give
  // the same 401. There is no email login (decided 2026-11-28). After a few failures for the
  // username, or many from the client address, 429 until the pause ends (auth/login-throttle.ts),
  // with the password left unchecked.
  app.post(
    '/auth/login',
    {
      schema: {
        security: PUBLIC,
        body: loginBody,
        response: { 204: noContent, 400: errorResponse, 401: errorResponse, 429: errorResponse },
      },
    },
    async (request, reply) => {
      const { username, password } = request.body;
      const attempt = { username, clientAddress: request.ip };
      const retryAfterSeconds = throttle.retryAfterSeconds(attempt);
      if (retryAfterSeconds > 0) throw tooManyLogins(reply, retryAfterSeconds);

      const user = await checkCredentials(reply, username, password);
      if (!user) {
        throttle.recordFailure(attempt);
        throw new AppError('unauthenticated', 401, undefined, 'Invalid username or password');
      }
      throttle.recordSuccess(attempt);
      const session = await createSession(db, user.id, now());
      reply.setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(config));
      // A handler that returns nothing after setting 204 sends the empty answer.
      reply.code(204);
    },
  );

  /** findUserByCredentials, with a full waiting room for password checks answered as 429. */
  async function checkCredentials(reply: FastifyReply, username: string, password: string) {
    try {
      return await findUserByCredentials(db, username, password);
    } catch (error) {
      if (error instanceof ConcurrencyLimitBusyError) {
        throw tooManyLogins(reply, BUSY_RETRY_AFTER_SECONDS);
      }
      throw error;
    }
  }

  // Ends the session of the cookie and clears the cookie. Always 204, logged in or not.
  app.post(
    '/auth/logout',
    {
      config: { allowedDuringPasswordChange: true },
      schema: { security: PUBLIC, response: { 204: noContent } },
    },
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
    {
      config: { allowedDuringPasswordChange: true },
      schema: { response: { 200: meResponse, 401: errorResponse, 403: errorResponse } },
    },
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
          mustChangePassword: users.isPasswordChangeRequired,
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
        reaches: reachesOfHolder(holder),
      };
      const { avatarFileKey, ...fields } = user;
      return {
        ...fields,
        profile,
        preferences,
        sharedTabs: await unopenedSharedTabs(db, actor),
        photoUrl: photoUrlOf(user.id, avatarFileKey),
        setupAccountExists: await mayDeleteSetupAccount(db, actor),
        isSetupAccount: holder.isSetupAccount,
        // Null for anyone who does not manage backups (the reader checks).
        backupProblem: await backupProblemOf(
          db,
          actor,
          now(),
          await readInstallationId(config.backupsDir),
        ),
      };
    },
  );
};
