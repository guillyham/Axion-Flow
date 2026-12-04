// The reusable server enforces the same response cap for HTTP and stdio.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, test } from 'vitest';
import { createAxionMcpServer } from './server.js';
import { MCP_RESPONSE_BYTES_MAX } from './api-client.js';
test('a tool refuses an oversized API object before returning protocol content', async () => {
  const server = createAxionMcpServer({
    assertBot: async () => undefined,
    get: async () => ({ description: 'x'.repeat(MCP_RESPONSE_BYTES_MAX) }),
  });
  const client = new Client({ name: 'test', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(left);
    await client.connect(right);
    const response = await client.callTool({ name: 'get_task', arguments: { number: 1 } });
    expect(response.isError).toBe(true);
    expect(response.structuredContent).toEqual({
      error: { code: 'response_too_large', status: 413 },
    });
  } finally {
    await client.close();
    await server.close();
  }
});
