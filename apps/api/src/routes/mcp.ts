// Stateless MCP HTTP transport authenticates a bot, then reads through ordinary public API routes.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { canUseBotMcp } from '@rr/db';
import { createAxionMcpServer } from '@rr/mcp/server';
import { ApiReadError, MCP_RESPONSE_BYTES_MAX, type ReadOnlyApi } from '@rr/mcp/api-client';
import { AppError, servesHttps } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';

export const mcpRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config }) => {
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!request.auth?.profileCredentials || !(await canUseBotMcp(db, actor)))
      throw new AppError('not_found', 404);
  });
  app.get(
    '/mcp/identity',
    {
      schema: {
        tags: ['MCP'],
        security: [{ profileAppKey: [], profileUserToken: [] }],
        summary: 'Verify active bot profile credentials',
        response: {
          200: z.object({ isBot: z.literal(true) }),
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async () => ({ isBot: true as const }),
  );
  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: '/mcp',
    config: { readOnlyBotTransport: true },
    schema: { hide: true },
    handler: async (request, reply) => {
      const publicUrl = new URL(config.publicUrl);
      const origin = request.headers.origin;
      let hostname: string;
      try {
        hostname = new URL(`http://${request.headers.host ?? ''}`).hostname;
      } catch {
        throw new AppError('forbidden', 403);
      }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
      // Local host names are accepted only on a plain-http development install: never in
      // production, nor on an https PUBLIC_URL whatever NODE_ENV says (a trial .env reused).
      const isLocalDevelopment = config.nodeEnv !== 'production' && !servesHttps(config);
      if (
        (origin && origin !== publicUrl.origin) ||
        (hostname !== publicUrl.hostname && !(isLocalDevelopment && local))
      )
        throw new AppError('forbidden', 403);
      const headers = {
        'app-key': String(request.headers['app-key'] ?? ''),
        'user-token': String(request.headers['user-token'] ?? ''),
      };
      const get: ReadOnlyApi['get'] = async (path, query = {}) => {
        const parameters = new URLSearchParams();
        for (const [key, value] of Object.entries(query))
          if (value !== undefined) parameters.set(key, String(value));
        const response = await app.inject({
          method: 'GET',
          url: `/api/v1${path}${parameters.size ? `?${parameters}` : ''}`,
          headers,
        });
        if (response.statusCode !== 200) throw new ApiReadError(response.statusCode);
        if (Buffer.byteLength(response.body) > MCP_RESPONSE_BYTES_MAX)
          throw new ApiReadError(413, 'response_too_large');
        return response.json();
      };
      const server = createAxionMcpServer({
        get,
        assertBot: async () => {
          await get('/mcp/identity');
        },
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      reply.raw.once('close', () => {
        void server.close();
      });
      reply.raw.setHeader('Cache-Control', 'no-store');
      reply.hijack();
      try {
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch {
        await server.close();
        if (!reply.raw.headersSent)
          reply.raw.writeHead(500, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32603, message: 'MCP request failed' },
            }),
          );
      }
      return reply;
    },
  });
};
