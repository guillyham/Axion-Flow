// `GET /api/v1/live`: the WebSocket that tells clients what changed.
//
// Who is connecting, first match only (a bad value is never rescued by the next one):
// 1. `Authorization: Bearer <API token>` (clients that can set headers),
// 2. `?token=<API token>` (browsers cannot set headers on a WebSocket; the value is kept out of
//    the logs by `http/log.ts`),
// 3. the `rr_session` cookie. A browser sends it on its own, so the `Origin` must then be ours.
//
// The handshake is always accepted; without valid credentials the socket is closed at once with
// code 4401, which a browser can read (it cannot read a refused handshake's status). The feed is
// reading, so an API token needs `read:all` (auth/token-scopes.ts): given as `?token=`, its socket
// is closed with 4403; in the Authorization header, the auth plugin refuses the handshake with
// 403, as it does any request beyond a token's scopes.
//
// Client → server (JSON text):  { "op": "subscribe" | "unsubscribe", "topic": "company" | "board:<id>" | "task:<number>" }
// Server → client:              see `ServerMessage` in relay.ts.
import type { Actor } from '@rr/shared';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import type { RouteDeps } from '../app.js';
import { apiTokenActor, bearerToken, MAX_CREDENTIAL_LENGTH } from '../auth/plugin.js';
import { findLiveSession, SESSION_COOKIE } from '../auth/sessions.js';
import { missingScope } from '../auth/token-scopes.js';
import { findLiveApiToken } from '../auth/tokens.js';
import { userActor } from '../commands/users.js';
import { createPollingEventFeed, type EventFeed } from './feed.js';
import {
  CLOSE_UNAUTHENTICATED,
  createRelay,
  type LiveConnection,
  type LiveCredential,
  type ServerMessage,
} from './relay.js';

/** Relative to the API prefix: `/api/v1/live`. */
export const LIVE_PATH = '/live';

/** The largest message a client may send. A subscribe is well under 100 bytes. */
export const LIVE_MAX_PAYLOAD = 4096;

/** A client that lets this much pile up unread is cut off (it reconnects and reloads). */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

const OPEN = 1;

export type LiveOptions = {
  /** Where events come from. Default: a `createPollingEventFeed` on `db`, closed with the app. */
  feed?: EventFeed;
  /** Poll interval of the default feed. Default 250 ms. */
  pollMs?: number;
  /** How often every socket's credential is looked up again. Default 60 s. */
  revalidateMs?: number;
  /** How often every socket is pinged; one that did not answer the previous ping is cut. Default 30 s. */
  pingMs?: number;
};

/** A credential as the request carries it. */
type Presented = {
  kind: LiveCredential['kind'];
  value: string;
  from: 'header' | 'query' | 'cookie';
};

function presentedBy(request: FastifyRequest): Presented | null {
  const usable = (value: unknown): value is string =>
    typeof value === 'string' && value !== '' && value.length <= MAX_CREDENTIAL_LENGTH;

  const header = request.headers.authorization;
  if (header !== undefined) {
    const value = bearerToken(header);
    return value === undefined ? null : { kind: 'api_token', value, from: 'header' };
  }
  const query = request.query as Record<string, unknown>;
  if ('token' in query) {
    return usable(query.token) ? { kind: 'api_token', value: query.token, from: 'query' } : null;
  }
  const cookie = request.cookies[SESSION_COOKIE];
  return usable(cookie) ? { kind: 'session', value: cookie, from: 'cookie' } : null;
}

/**
 * Whether a browser's handshake comes from our own pages: the configured public URL, or the very
 * host the request was sent to. A request without `Origin` is not from a browser.
 */
function fromOurOrigin(request: FastifyRequest, publicUrl: string): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return url.origin === new URL(publicUrl).origin || url.host === request.headers.host;
  } catch {
    return false;
  }
}

/** Closes the socket of an API token that may not read (no `read:all`); see token-scopes.ts. */
export const CLOSE_TOKEN_SCOPE_MISSING = 4403;

export const liveRoutes: FastifyPluginAsync<RouteDeps & { live?: LiveOptions }> = async (
  app,
  { db, config, now, live = {} },
) => {
  const onError = (error: unknown) => app.log.error({ err: error }, 'live relay');
  const ownFeed = live.feed ? null : createPollingEventFeed(db, { pollMs: live.pollMs, onError });
  const relay = createRelay({
    db,
    feed: live.feed ?? ownFeed!,
    revalidateMs: live.revalidateMs,
    onError,
  });

  /** Every open socket, with whether it answered the last ping. */
  const sockets = new Map<WebSocket, { alive: boolean }>();
  const heartbeat = setInterval(() => {
    for (const [socket, state] of sockets) {
      if (!state.alive) {
        socket.terminate();
        continue;
      }
      state.alive = false;
      socket.ping();
    }
  }, live.pingMs ?? 30_000);
  heartbeat.unref();

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    await relay.close();
    await ownFeed?.close();
  });

  /** Who the credential stands for right now, or null when it does not work (any more). */
  async function lookUp(
    presented: Presented,
  ): Promise<{ actor: Actor; credential: LiveCredential; tokenScopes: string[] | null } | null> {
    if (presented.kind === 'session') {
      const session = await findLiveSession(db, presented.value, now());
      // The installer's admin only manages people: no company feed (auth/setup-account.ts).
      if (!session || session.isSetupAccount) return null;
      return {
        actor: userActor(session.user),
        credential: { kind: 'session', id: session.id },
        tokenScopes: null,
      };
    }
    const token = await findLiveApiToken(db, presented.value);
    return (
      token && {
        actor: apiTokenActor(token),
        credential: { kind: 'api_token', id: token.id },
        tokenScopes: token.scopes,
      }
    );
  }

  app.get(LIVE_PATH, { websocket: true, schema: { hide: true } }, (socket, request) => {
    sockets.set(socket, { alive: true });
    socket.on('pong', () => {
      const state = sockets.get(socket);
      if (state) state.alive = true;
    });

    /** Set while the socket is authenticated and known to the relay. */
    let connection: LiveConnection | null = null;

    const send = (message: ServerMessage) => {
      if (socket.readyState !== OPEN) return;
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
        socket.terminate();
        return;
      }
      socket.send(JSON.stringify(message));
    };

    // Everything this socket asks for runs in order, one step at a time: the authentication
    // first, then each message. The listeners are attached before the first await, so no
    // message is lost while the credential is being looked up.
    let steps: Promise<void> = Promise.resolve();
    const inOrder = (step: () => Promise<void>) => {
      steps = steps.then(step).catch((error: unknown) => {
        request.log.error({ err: error }, 'live socket');
        socket.close(1011, 'internal error');
      });
    };

    socket.on('message', (data: RawData, isBinary: boolean) =>
      inOrder(async () => {
        if (connection) await onMessage(connection, data, isBinary);
      }),
    );
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      sockets.delete(socket);
      if (connection) relay.remove(connection);
      connection = null;
    });

    inOrder(async () => {
      const refuse = () => socket.close(CLOSE_UNAUTHENTICATED, 'unauthenticated');

      const presented = presentedBy(request);
      if (!presented) return refuse();
      if (presented.from === 'cookie' && !fromOurOrigin(request, config.publicUrl)) return refuse();

      const found = await lookUp(presented);
      if (!found) return refuse();
      if (found.tokenScopes !== null && missingScope(found.tokenScopes, 'GET') !== null) {
        return socket.close(CLOSE_TOKEN_SCOPE_MISSING, 'token_scope_missing');
      }
      if (socket.readyState !== OPEN) return;

      const candidate: LiveConnection = {
        actor: found.actor,
        credential: found.credential,
        send,
        close: (code, reason) => socket.close(code, reason),
        revalidate: async () => (await lookUp(presented))?.actor ?? null,
      };
      relay.add(candidate);
      connection = candidate;

      // The credential may have been revoked after the lookup and before the relay knew this
      // socket: that event is gone. From here on the relay sees every revocation, so one more
      // lookup closes the gap.
      const actor = await candidate.revalidate();
      if (actor === null) {
        relay.remove(candidate);
        connection = null;
        return refuse();
      }
      candidate.actor = actor;
    });

    async function onMessage(to: LiveConnection, data: RawData, isBinary: boolean): Promise<void> {
      let message: unknown;
      try {
        message = isBinary ? null : JSON.parse(String(data));
      } catch {
        message = null;
      }
      const { op, topic } = (
        typeof message === 'object' && message !== null ? message : {}
      ) as Record<string, unknown>;
      if (typeof topic !== 'string' || (op !== 'subscribe' && op !== 'unsubscribe')) {
        return to.send({ op: 'error', code: 'bad_request' });
      }

      if (op === 'unsubscribe') {
        relay.unsubscribe(to, topic);
        return to.send({ op: 'unsubscribed', topic });
      }
      const result = await relay.subscribe(to, topic);
      to.send(
        result === 'subscribed'
          ? { op: 'subscribed', topic }
          : { op: 'error', topic, code: result },
      );
    }
  });
};
