// Stateless MCP HTTP transport authenticates a bot, then reads through ordinary public API routes.
// Each request is bounded: POST only (GET would open a stream nothing closes), one JSON-RPC
// message (no batches), a small body, and a per-bot rate, so one bot cannot tie up the API.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { canUseBotMcp } from '@rr/db';
import { createAxionMcpServer } from '@rr/mcp/server';
import { ApiReadError, MCP_RESPONSE_BYTES_MAX, type ReadOnlyApi } from '@rr/mcp/api-client';
import { AppError, servesHttps } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { RateLimiter } from '../errors/rate-limit.js';
import { errorResponse } from '../http/errors.js';

/** The largest request body: a tool call's arguments are a few short fields. */
export const MCP_BODY_BYTES_MAX = 64 * 1024;
/** Requests one bot may make in a minute; each tool call costs at most two internal reads. */
export const MCP_REQUESTS_PER_MINUTE = 120;

/** A JSON-RPC error answer, sent straight to the hijacked or plain reply. */
function rpcError(code: number, message: string) {
  return { jsonrpc: '2.0' as const, id: null, error: { code, message } };
}

export const mcpRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, config, now }) => {
  const limiter = new RateLimiter(MCP_REQUESTS_PER_MINUTE, 60_000, now);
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
    bodyLimit: MCP_BODY_BYTES_MAX,
    handler: async (request, reply) => {
      // Stateless JSON answers only: no server-sent stream to open (GET), no session to end
      // (DELETE).
      if (request.method !== 'POST') {
        return reply
          .code(405)
          .header('Allow', 'POST')
          .send(rpcError(-32000, 'Method not allowed: send JSON-RPC messages with POST'));
      }
      if (!limiter.tryTake(requireActor(request).id)) {
        return reply
          .code(429)
          .header('Retry-After', '60')
          .send(rpcError(-32000, 'Too many requests; try again in a minute'));
      }
      if (Array.isArray(request.body)) {
        return reply.code(400).send(rpcError(-32600, 'Send one JSON-RPC message per request'));
      }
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
