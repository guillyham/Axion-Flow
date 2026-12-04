// A WebSocket client for the live endpoint's tests: connects, collects every message, and waits
// for the ones a test expects (ws.test.ts, company-topic.test.ts).
import { newId } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';

export async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms: ${what}`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type Client = {
  ws: WebSocket;
  /** Every message received so far, parsed. */
  messages: any[];
  /** The close code, once the server (or the test) closed the socket. */
  closed: Promise<number>;
  isOpen(): boolean;
  send(message: unknown): void;
  /** The first message, already received or still to come, that matches. */
  waitFor(match: (message: any) => boolean, what?: string): Promise<any>;
  /** Subscribes and returns the server's answer. */
  subscribe(topic: string): Promise<any>;
  /** Everything the server sent on this socket before this resolves has arrived. */
  roundTrip(): Promise<void>;
  events(): any[];
};

export type ConnectOptions = { cookie?: string; token?: string; bearer?: string; origin?: string };

/** Opens a socket and waits for the handshake. A refused one opens too, then closes with a code. */
export async function connect(to: string, opts: ConnectOptions = {}): Promise<Client> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  if (opts.origin) headers.origin = opts.origin;
  const query = opts.token === undefined ? '' : `?token=${encodeURIComponent(opts.token)}`;
  const ws = new WebSocket(`${to}/api/v1/live${query}`, { headers });

  const messages: any[] = [];
  const waiters: { match: (message: any) => boolean; resolve: (message: any) => void }[] = [];
  ws.on('message', (data) => {
    const message = JSON.parse(String(data));
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (!waiter.match(message)) continue;
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(message);
    }
  });
  const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));

  const client: Client = {
    ws,
    messages,
    closed,
    isOpen: () => ws.readyState === WebSocket.OPEN,
    send: (message) => ws.send(typeof message === 'string' ? message : JSON.stringify(message)),
    waitFor(match, what = 'a message') {
      const seen = messages.find(match);
      if (seen) return Promise.resolve(seen);
      return within(new Promise((resolve) => waiters.push({ match, resolve })), 5000, what);
    },
    async subscribe(topic) {
      const answered = client.waitFor(
        (m) => m.topic === topic && (m.op === 'subscribed' || m.op === 'error'),
        `the answer to subscribe ${topic}`,
      );
      client.send({ op: 'subscribe', topic });
      return answered;
    },
    async roundTrip() {
      const topic = `board:${newId()}`;
      const answer = await client.subscribe(topic);
      if (answer.op !== 'error' || answer.code !== 'not_found') {
        throw new Error(`Unexpected answer to a made-up topic: ${JSON.stringify(answer)}`);
      }
    },
    events: () => messages.filter((m) => m.op === 'event'),
  };

  await within(
    new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    }),
    5000,
    'the WebSocket handshake',
  );
  return client;
}

export async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  return `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}
