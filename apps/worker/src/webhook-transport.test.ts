// Only an owned loopback receiver is contacted. DNS/SSRF cases never perform outbound HTTP.
import { createHmac } from 'node:crypto';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { resolveWebhookTarget, sendWebhook } from './webhook-transport.js';

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
async function receiver(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://localhost:${(server.address() as AddressInfo).port}/hook`;
}
const local = { allowPrivate: true, nodeEnv: 'development' as const };

test('DNS resolution refuses every non-public range, including mapped IPv6 and mixed answers', async () => {
  for (const address of [
    '127.0.0.1',
    '10.2.3.4',
    '169.254.169.254',
    '100.64.0.1',
    '192.168.1.1',
    '::1',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
  ]) {
    await expect(
      resolveWebhookTarget('https://receiver.example/hook', {
        allowPrivate: false,
        nodeEnv: 'production',
        lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
      }),
    ).rejects.toThrow();
  }
  await expect(
    resolveWebhookTarget('https://receiver.example/hook', {
      allowPrivate: false,
      nodeEnv: 'production',
      lookup: async () => [
        { address: '8.8.8.8', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ],
    }),
  ).rejects.toThrow();
});

test('HTTPS is required outside an explicit development localhost target, without embedded credentials', async () => {
  const options = { ...local, lookup: async () => [{ address: '127.0.0.1', family: 4 }] };
  for (const url of [
    'http://receiver.example/hook',
    'file:///tmp/hook',
    'https://name:password@receiver.example/hook',
  ]) {
    await expect(resolveWebhookTarget(url, options)).rejects.toThrow();
  }
  await expect(
    resolveWebhookTarget('http://localhost/hook', { ...options, nodeEnv: 'production' }),
  ).rejects.toThrow();
});

test('a delivery signs the exact JSON bytes and pins the one validated DNS answer', async () => {
  let received = '';
  let signature: string | undefined;
  let timestamp: string | undefined;
  const url = await receiver((req, res) => {
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      received += chunk;
    });
    req.on('end', () => {
      signature = req.headers['x-axionflow-signature'] as string;
      timestamp = req.headers['x-axionflow-timestamp'] as string;
      res.writeHead(204).end();
    });
  });
  let lookups = 0;
  const body = JSON.stringify({ text: 'Descrição da ação' });
  const secret = 'synthetic-webhook-signing-secret';
  const result = await sendWebhook({
    url,
    body,
    secret,
    deliveryId: 'delivery-1',
    ...local,
    lookup: async () => {
      lookups++;
      return [{ address: lookups === 1 ? '127.0.0.1' : '127.0.0.2', family: 4 }];
    },
  });
  expect(result.statusCode).toBe(204);
  expect(received).toBe(body);
  expect(signature).toBe(
    `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`,
  );
  expect(lookups).toBe(1);
});

test('a delivery signs its timestamp with the body and names itself, so a receiver can refuse an old copy', async () => {
  let headers: Record<string, unknown> = {};
  let received = '';
  const url = await receiver((req, res) => {
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      received += chunk;
    });
    req.on('end', () => {
      headers = req.headers;
      res.writeHead(204).end();
    });
  });
  const body = JSON.stringify({ eventId: 'evt' });
  const secret = 'synthetic-webhook-signing-secret';
  const sentAt = new Date('2026-12-07T12:00:00.000Z');

  await sendWebhook({
    url,
    body,
    secret,
    deliveryId: '01JDELIVERY0000000000000000',
    now: () => sentAt,
    ...local,
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
  });

  const timestamp = String(sentAt.getTime() / 1000);
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  expect(received).toBe(body);
  expect(headers['x-axionflow-timestamp']).toBe(timestamp);
  expect(headers['x-axionflow-delivery']).toBe('01JDELIVERY0000000000000000');
  expect(headers['x-axionflow-signature']).toBe(`sha256=${expected}`);
});

test('redirects are not followed and one deadline covers a stalled receiver', async () => {
  let calls = 0;
  const redirect = await receiver((_req, res) => {
    calls++;
    res.writeHead(302, { Location: 'https://never-contact.example/' }).end();
  });
  const lookup = async () => [{ address: '127.0.0.1', family: 4 }];
  expect(
    (
      await sendWebhook({
        url: redirect,
        body: '{}',
        secret: 'synthetic',
        deliveryId: 'delivery-2',
        ...local,
        lookup,
      })
    ).statusCode,
  ).toBe(302);
  expect(calls).toBe(1);
  const stalled = await receiver(() => {});
  await expect(
    sendWebhook({
      url: stalled,
      body: '{}',
      secret: 'synthetic',
      deliveryId: 'delivery-3',
      ...local,
      lookup,
      timeoutMs: 250,
    }),
  ).rejects.toThrow();
});
