// Downloading a file from Runrun.it: GET /documents/:id/download answers with a redirect to a
// signed link of the storage that holds the file. The credentials go to Runrun.it only.
import { text } from 'node:stream/consumers';
import { describe, expect, test } from 'vitest';
import { createRunrunitClient, RunrunitError, RunrunitRateLimitError } from './runrunit-client.js';

const SIGNED_LINK =
  'https://bucket.compat.objectstorage.sa-saopaulo-1.oraclecloud.com/o/file?X-Amz-Signature=synthetic';

type Asked = { url: string; headers: Headers };

/** A client whose fetch answers each request with the next response, and what was asked. */
function clientAnswering(...responses: Response[]) {
  const asked: Asked[] = [];
  const client = createRunrunitClient({
    appKey: 'synthetic-app-key',
    userToken: 'synthetic-user-token',
    sleep: async () => {},
    fetch: async (input, init) => {
      asked.push({ url: String(input), headers: new Headers(init?.headers) });
      const next = responses.shift();
      if (!next) throw new Error('No more fake responses');
      return next;
    },
  });
  return { client, asked };
}

const redirectTo = (location: string) =>
  new Response(null, { status: 302, headers: { Location: location } });

describe('download', () => {
  test('gives the bytes of the file the signed link points to', async () => {
    const { client, asked } = clientAnswering(redirectTo(SIGNED_LINK), new Response('os bytes'));

    const file = await client.download('/documents/7/download');

    expect(await text(file)).toBe('os bytes');
    expect(asked.map((request) => request.url)).toEqual([
      'https://runrun.it/api/v1.0/documents/7/download',
      SIGNED_LINK,
    ]);
  });

  test('sends the credentials to Runrun.it and never to the storage', async () => {
    const { client, asked } = clientAnswering(redirectTo(SIGNED_LINK), new Response('os bytes'));

    await text(await client.download('/documents/7/download'));

    expect(asked[0]!.headers.get('App-Key')).toBe('synthetic-app-key');
    expect([...asked[1]!.headers.values()].join(' ')).not.toContain('synthetic');
  });

  test.each([
    ['another host', 'https://files.example.com/file'],
    ['a host that only looks like the storage', 'https://oraclecloud.com.example.com/file'],
    ['plain http', SIGNED_LINK.replace('https:', 'http:')],
    ['no address at all', 'not an address'],
  ])('refuses a link to %s, without asking for it', async (_case, location) => {
    const { client, asked } = clientAnswering(redirectTo(location), new Response('os bytes'));

    await expect(client.download('/documents/7/download')).rejects.toBeInstanceOf(RunrunitError);
    expect(asked).toHaveLength(1);
  });

  test('a file the storage does not have is an error with its status, without the signed link', async () => {
    const { client } = clientAnswering(
      redirectTo(SIGNED_LINK),
      new Response('gone', { status: 404 }),
    );

    const error: unknown = await client.download('/documents/7/download').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RunrunitError);
    expect((error as RunrunitError).status).toBe(404);
    expect((error as RunrunitError).message).toContain('/documents/7/download');
    expect((error as RunrunitError).message).not.toContain('X-Amz-Signature');
  });

  test('a 429 stops the client, as for any other request', async () => {
    const { client, asked } = clientAnswering(new Response('{}', { status: 429 }));

    await expect(client.download('/documents/7/download')).rejects.toBeInstanceOf(
      RunrunitRateLimitError,
    );
    await expect(client.get('/users')).rejects.toBeInstanceOf(RunrunitRateLimitError);
    expect(asked).toHaveLength(1);
  });
});
