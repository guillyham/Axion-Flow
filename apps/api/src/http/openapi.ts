// The OpenAPI document is generated from the Zod schemas the routes declare; nothing is written
// by hand. JSON at `/api/v1/openapi.json`, a browsable page at `/api/docs`. Both need no login.
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import { SESSION_COOKIE } from '../auth/sessions.js';

export const OPENAPI_PATH = '/api/v1/openapi.json';
export const DOCS_PATH = '/api/docs';

/** `schema: { security: PUBLIC }` marks a route that needs no credentials in the document. */
export const PUBLIC: ReadonlyArray<Record<string, readonly string[]>> = [];

/**
 * Call before any route is registered: only routes added afterwards appear in the document.
 * A route stays out of it with `schema: { hide: true }`.
 */
export async function registerOpenApi(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Axion Flow API',
        version: '1',
        description:
          'Errors are `{ error: { code, message, details? } }`. Lists take `?limit=1..100` ' +
          '(default 50) and `?cursor=`, and answer `{ items, nextCursor }`; `nextCursor` is ' +
          'null on the last page. Dates are ISO 8601 in UTC.',
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', description: 'An API token.' },
          profileAppKey: {
            type: 'apiKey',
            in: 'header',
            name: 'App-Key',
            description: 'The App Key in Meu perfil; must accompany its User-Token.',
          },
          profileUserToken: {
            type: 'apiKey',
            in: 'header',
            name: 'User-Token',
            description: 'The user token in Meu perfil; must accompany its App-Key.',
          },
          sessionCookie: {
            type: 'apiKey',
            in: 'cookie',
            name: SESSION_COOKIE,
            description: 'Set by `POST /api/v1/auth/login`.',
          },
        },
      },
      // Either one; a route that needs neither says `security: PUBLIC`.
      security: [
        { bearerAuth: [] },
        { sessionCookie: [] },
        { profileAppKey: [], profileUserToken: [] },
      ],
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, { routePrefix: DOCS_PATH });

  app.get(OPENAPI_PATH, { schema: { hide: true } }, async () => app.swagger());
}
