import { apiTokenKinds } from '@rr/db';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireUser } from '../auth/plugin.js';
import {
  apiTokenScopes,
  createApiToken,
  createApiTokenInput,
  listApiTokens,
  revokeApiToken,
  type ApiTokenInfo,
} from '../auth/tokens.js';
import { executeCommand } from '../commands/bus.js';
import { errorResponse } from '../http/errors.js';

/** `scopes` may be left out: a personal token then gets every scope; a service token must name its own. */
export const createApiTokenBody = createApiTokenInput.extend({
  scopes: z
    .array(z.enum(apiTokenScopes))
    .max(apiTokenScopes.length)
    .optional()
    .describe(
      'What the token may do: read:all allows GET and HEAD, write:all allows POST, PUT, PATCH ' +
        'and DELETE; a token needs both to read and write. Left out, a personal token gets both.',
    ),
});

export const apiTokenResponse = z.object({
  id: z.string(),
  kind: z.enum(apiTokenKinds),
  name: z.string(),
  userId: z.string().nullable(),
  scopes: z.array(z.string()),
  lastUsedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

/** The only response that ever contains a token in plain text. */
export const createdApiTokenResponse = apiTokenResponse
  .omit({ lastUsedAt: true })
  .extend({ token: z.string() });

export const apiTokenListResponse = z.object({ items: z.array(apiTokenResponse) });

export const apiTokenParams = z.object({ id: z.string().min(1).max(64) });

function toResponse(token: ApiTokenInfo): z.infer<typeof apiTokenResponse> {
  return {
    id: token.id,
    kind: token.kind,
    name: token.name,
    userId: token.userId,
    scopes: token.scopes,
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    createdAt: token.createdAt.toISOString(),
  };
}

// Managing tokens needs a browser session (`requiresBrowserSession`, enforced by the auth plugin):
// a token, whatever its scopes, cannot list tokens, mint a successor that outlives its own
// revocation, or revoke the person's other tokens.
export const tokenRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // The tokens the user may manage (an admin: the whole company's), without the revoked ones.
  app.get(
    '/api-tokens',
    {
      config: { requiresBrowserSession: true },
      schema: {
        security: [{ sessionCookie: [] }],
        response: { 200: apiTokenListResponse, 401: errorResponse, 403: errorResponse },
      },
    },
    async (request) => {
      const actor = requireUser(request);
      return { items: (await listApiTokens(db, actor)).map(toResponse) };
    },
  );

  app.post(
    '/api-tokens',
    {
      config: { requiresBrowserSession: true },
      schema: {
        security: [{ sessionCookie: [] }],
        body: createApiTokenBody,
        response: {
          201: createdApiTokenResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
        },
      },
      // Who is asking comes before what they sent: no login → 401 even with a bad body.
      preValidation: async (request) => {
        requireUser(request);
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      const body = request.body;
      const scopes = body.scopes ?? (body.kind === 'personal' ? [...apiTokenScopes] : []);
      const { token, ...created } = await createApiToken(
        db,
        { actor, now: now() },
        { ...body, scopes },
      );
      const { lastUsedAt: _unused, ...rest } = toResponse({ ...created, lastUsedAt: null });
      return reply.code(201).send({ ...rest, token });
    },
  );

  // Revokes the token: it stops working at once. 404 for a token the user may not manage.
  app.delete(
    '/api-tokens/:id',
    {
      config: { requiresBrowserSession: true },
      schema: {
        security: [{ sessionCookie: [] }],
        params: apiTokenParams,
        response: {
          204: z.null().describe('No content'),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      const { id } = request.params;
      await executeCommand(db, { actor, now: now() }, revokeApiToken, { id });
      // A handler that returns nothing after setting 204 sends the empty answer.
      reply.code(204);
    },
  );
};
