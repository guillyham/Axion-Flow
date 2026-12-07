// Regression: the Runrun.it client sends its App-Key and User-Token only to the address it was
// given. A redirect is never followed, so the credentials cannot reach another server. Two local
// servers in the test process stand in for Runrun.it and the other server; never the real API.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { createRunrunitClient, RunrunitError } from './runrunit-client.js';

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('a redirect is refused, and the credentials never reach the server it points to', async () => {
  const reachedElsewhere: IncomingHttpHeaders[] = [];
  const elsewhere = await listen((request, response) => {
    reachedElsewhere.push(request.headers);
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('[]');
  });
  const runrunit = await listen((_request, response) => {
    response.writeHead(302, { Location: `${elsewhere}/task_types` }).end();
  });
  const client = createRunrunitClient({
    appKey: 'synthetic-app-key',
    userToken: 'synthetic-user-token',
    baseUrl: runrunit,
    sleep: async () => {},
  });

  const failure = await client.get('/task_types').catch((error: unknown) => error);

  expect(failure).toBeInstanceOf(RunrunitError);
  expect(String((failure as Error).message)).not.toContain('synthetic');
  expect(reachedElsewhere).toEqual([]);
});
