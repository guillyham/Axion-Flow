// Works out who is making each request, before any route runs.
//
// - `Authorization: Bearer <token>`: an API token. A personal token acts as its user, a service
//   token as a `service` actor. When the header is present the cookie is ignored, so a bad token
//   is never rescued by a browser session.
// - `App-Key` and `User-Token`: the matching profile pair, acting as its active user. Both
//   are required; Authorization takes precedence, then the pair, then a session cookie.
// - otherwise the `rr_session` cookie.
//
// Before any of that, a request that would change something with the cookie must come from the
// app's own pages (request-origin.ts): another site's page gets 403 `cross_origin_request`.
//
// Every request reads the database, so a logout, a revoked token or a deactivated user takes
// effect on the very next request. A request without valid credentials is not refused here:
// `request.actor` stays null and the route decides (`requireActor`).
//
// Once the request is authenticated, before its body is validated, this plugin also refuses what
// the credential may never do, whatever the route: an API token acting beyond its scopes
// (token-scopes.ts), anything but a browser session on a route marked `requiresBrowserSession`,
// a session whose person must first replace a temporary password (403 `password_change_required`,
// except on the routes marked `allowedDuringPasswordChange`), and a bot or read-only profile
// changing data.
import { permissionProfiles, users, type Db } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import { AppError, type Actor, type Config } from '@rr/shared';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { executeCommand } from '../commands/bus.js';
import { userActor } from '../commands/users.js';
import {
  extendSession,
  findLiveSession,
  SESSION_COOKIE,
  SESSION_RENEW_BELOW_MS,
  sessionCookieOptions,
} from './sessions.js';
import { setupAccountMayCall, setupAccountOnly } from './setup-account.js';
import { assertNotCrossOriginWrite } from './request-origin.js';
import { missingScope, SAFE_METHODS } from './token-scopes.js';
import { findLiveApiToken, type LiveApiToken } from './tokens.js';
import { findProfileApiUser } from './profile-credentials.js';

/** How the request authenticated. One of session, token or profileCredentials is set. */
export type RequestAuth = {
  actor: Actor;
  /** `mustChangePassword`: an administrator reset the password, and the person has not changed it. */
  session: { id: string; mustChangePassword: boolean } | null;
  token: { id: string; kind: 'personal' | 'service'; scopes: string[] } | null;
  profileCredentials?: { userId: string };
  /** A session of the installer's `admin`: only the people routes (auth/setup-account.ts). */
  isSetupAccount?: boolean;
};

declare module 'fastify' {
  interface FastifyContextConfig {
    /** A transport that accepts POST but exposes only bounded read operations (MCP). */
    readOnlyBotTransport?: boolean;
    /**
     * Only a person signed in through the browser may call the route: no API token, whatever its
     * scopes, and no App-Key / User-Token pair. For routes that mint or manage credentials, so a
     * leaked credential cannot make itself a successor that outlives its revocation.
     */
    requiresBrowserSession?: boolean;
    /**
     * What a person who must replace a temporary password may still do: read who they are, change
     * the password, sign out. Every other route refuses their session until then.
     */
    allowedDuringPasswordChange?: boolean;
  }
  interface FastifyRequest {
    /** Who is making the request, or null when it carries no valid credentials. */
    actor: Actor | null;
    /** The actor plus the session or API token it came from; null when `actor` is null. */
    auth: RequestAuth | null;
  }
}

export type AuthPluginOptions = { db: Db; config: Config; now: () => Date };

/** Longer values are not looked up: no token or cookie we issue or accept comes close. */
export const MAX_CREDENTIAL_LENGTH = 512;

/** The token of an `Authorization: Bearer <token>` header, if that is what the header is. */
export function bearerToken(header: string): string | undefined {
  const bearer = /^Bearer +(\S+)$/i.exec(header)?.[1];
  return bearer === undefined || bearer.length > MAX_CREDENTIAL_LENGTH ? undefined : bearer;
}

/** Who an API token acts as: its user for a personal token, a `service` actor otherwise. */
export function apiTokenActor(token: LiveApiToken): Actor {
  return token.user
    ? userActor(token.user)
    : { kind: 'service', id: token.id, companyId: token.companyId, userId: null, role: null };
}

export const authPlugin = fp<AuthPluginOptions>(
  async (app, { db, config, now }) => {
    app.decorateRequest('actor', null);
    app.decorateRequest('auth', null);

    app.addHook('preValidation', async (request) => {
      // Routes registered before this plugin (the documentation page) never get `auth` set.
      const auth = request.auth;
      if (!auth) return;
      if (auth.isSetupAccount && !setupAccountMayCall(request.method, request.routeOptions.url)) {
        throw setupAccountOnly();
      }
      if (request.routeOptions.config.requiresBrowserSession === true && auth.session === null) {
        throw new AppError('session_required', 403);
      }
      if (
        auth.session?.mustChangePassword === true &&
        request.routeOptions.config.allowedDuringPasswordChange !== true
      ) {
        throw new AppError('password_change_required', 403);
      }
      if (auth.token === null) return;
      const scope = missingScope(auth.token.scopes, request.method);
      if (scope !== null) {
        throw new AppError(
          'token_scope_missing',
          403,
          { scope },
          `This API token does not have the ${scope} scope`,
        );
      }
    });

    app.addHook('preValidation', async (request) => {
      if (!request.actor?.userId || SAFE_METHODS.includes(request.method)) return;
      if (request.routeOptions.config.readOnlyBotTransport === true) return;
      const [identity] = await db
        .select({ isBot: users.isBot, isReadOnly: permissionProfiles.isReadOnly })
        .from(users)
        .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
        .where(
          and(eq(users.id, request.actor.userId), eq(users.companyId, request.actor.companyId)),
        );
      // Reading-only people can still sign out. Bots cannot get browser sessions at all.
      if (
        identity?.isReadOnly &&
        !identity.isBot &&
        request.routeOptions.url === '/api/v1/auth/logout'
      )
        return;
      if (identity?.isBot || identity?.isReadOnly)
        throw new AppError('forbidden', 403, undefined, 'This identity has read-only API access');
    });

    app.addHook('onRequest', async (request, reply) => {
      assertNotCrossOriginWrite(request, config.publicUrl);
      const header = request.headers.authorization;
      if (header !== undefined) {
        const bearer = bearerToken(header);
        if (bearer === undefined) return;
        const token = await findLiveApiToken(db, bearer);
        if (!token) return;
        const actor = apiTokenActor(token);
        request.auth = {
          actor,
          session: null,
          token: { id: token.id, kind: token.kind, scopes: token.scopes },
        };
        request.actor = actor;
        return;
      }

      // Explicit credentials never fall back to a cookie, including an incomplete pair.
      const appKey = request.headers['app-key'];
      const userToken = request.headers['user-token'];
      if (appKey !== undefined || userToken !== undefined) {
        if (typeof appKey !== 'string' || typeof userToken !== 'string') return;
        const user = await findProfileApiUser(db, appKey, userToken);
        if (!user) return;
        const actor = userActor(user);
        request.auth = {
          actor,
          session: null,
          token: null,
          profileCredentials: { userId: user.id },
        };
        request.actor = actor;
        return;
      }

      const cookie = request.cookies[SESSION_COOKIE];
      if (cookie === undefined || cookie === '' || cookie.length > MAX_CREDENTIAL_LENGTH) return;
      const at = now();
      const session = await findLiveSession(db, cookie, at);
      if (!session) return;
      const actor = userActor(session.user);

      if (session.expiresAt.getTime() - at.getTime() < SESSION_RENEW_BELOW_MS) {
        try {
          const { result } = await executeCommand(db, { actor, now: at }, extendSession, {
            sessionId: session.id,
          });
          // The browser's copy would otherwise run out on the original date.
          if (result.extended) {
            const lifetimeMs = result.expiresAt.getTime() - at.getTime();
            reply.setCookie(SESSION_COOKIE, cookie, sessionCookieOptions(config, lifetimeMs));
          }
        } catch (error) {
          // Logged out between the lookup and the extension: not authenticated after all.
          if (error instanceof AppError && error.code === 'not_found') return;
          throw error;
        }
      }

      request.auth = {
        actor,
        session: { id: session.id, mustChangePassword: session.mustChangePassword },
        token: null,
        isSetupAccount: session.isSetupAccount,
      };
      request.actor = actor;
    });
  },
  { name: 'rr-auth', dependencies: ['@fastify/cookie'] },
);

/** The request's actor. No valid credentials → `AppError('unauthenticated', 401)`. */
export function requireActor(request: FastifyRequest): Actor {
  if (!request.actor) throw new AppError('unauthenticated', 401);
  return request.actor;
}

export type UserActor = Actor & { kind: 'user'; userId: string; role: NonNullable<Actor['role']> };

/**
 * The request's actor when it must be a person (a session or a personal token). No credentials →
 * 401; a service token → `AppError('forbidden', 403)`.
 */
export function requireUser(request: FastifyRequest): UserActor {
  const actor = requireActor(request);
  if (actor.kind !== 'user' || actor.userId === null || actor.role === null) {
    throw new AppError('forbidden', 403, undefined, 'Only a user can do this');
  }
  return actor as UserActor;
}
