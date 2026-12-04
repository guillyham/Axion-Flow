// The local bridge never redirects credentials, accepts arbitrary paths or buffers unlimited API data.
import { describe, expect, it, vi } from 'vitest';
import { ApiReadError, createApiReader, MCP_RESPONSE_BYTES_MAX } from './api-client.js';
const options = {
  baseUrl: 'https://axion.invalid/api/v1/',
  appKey: 'test-app-key',
  userToken: 'test-user-token',
};
describe('the API reader', () => {
  it('sends only GET with a bounded deadline and explicit profile headers', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ items: [], nextCursor: null })));
    const api = createApiReader({ ...options, fetch: fetcher });
    await api.get('/tasks', { limit: 2, cursor: 'opaque value' });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://axion.invalid/api/v1/tasks?limit=2&cursor=opaque+value');
    expect(init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { 'App-Key': options.appKey, 'User-Token': options.userToken },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    '//untrusted.invalid',
    '/tasks?token=unsafe',
    '/tasks#fragment',
    'https://untrusted.invalid',
  ])('refuses non-tool paths: %s', async (path) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createApiReader({ ...options, fetch: fetcher }).get(path)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requires an affirmative bot identity from the API', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ isBot: false })));
    await expect(
      createApiReader({ ...options, fetch: fetcher }).assertBot(),
    ).rejects.toBeInstanceOf(ApiReadError);
  });
  it('refuses a response exceeding the fixed byte cap', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('x'.repeat(MCP_RESPONSE_BYTES_MAX + 1)));
    await expect(
      createApiReader({ ...options, fetch: fetcher }).get('/tasks'),
    ).rejects.toMatchObject({ status: 413, code: 'response_too_large' });
  });
  it('never returns server error bodies or credential values in an error', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('untrusted diagnostic with private details', { status: 404 }),
      );
    await expect(
      createApiReader({ ...options, fetch: fetcher }).get('/tasks/1'),
    ).rejects.toMatchObject({ status: 404, message: 'API read failed (404)' });
  });
});
