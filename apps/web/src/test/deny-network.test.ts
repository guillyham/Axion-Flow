// The fallback rejects before resolving a host or sending any real HTTP request.
import { expect, test } from 'vitest';
import { denyNetworkFetch } from './deny-network.js';
test('unmocked requests fail closed, including localhost and public hosts', async () => {
  for (const url of ['http://localhost:3000/api/v1/auth/me', 'https://example.com'])
    await expect(denyNetworkFetch(url)).rejects.toThrow('Unexpected network request');
});
