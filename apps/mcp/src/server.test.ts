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

test('no tool reaches a backup route: every path it reads is a task, search, board, project or user read', async () => {
  const paths: string[] = [];
  const server = createAxionMcpServer({
    assertBot: async () => undefined,
    get: async (path) => {
      paths.push(path);
      return { items: [] };
    },
  });
  const client = new Client({ name: 'test', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(left);
    await client.connect(right);
    const listed = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(listed).toHaveLength(7);
    const arguments_: Record<string, Record<string, unknown>> = {
      search_tasks: { q: 'backup' },
      get_task: { number: 1 },
      task_history: { number: 1 },
      task_comments: { number: 1 },
      list_boards: {},
      list_projects: {},
      list_people: {},
    };
    for (const name of listed) await client.callTool({ name, arguments: arguments_[name] });
    expect(paths).toHaveLength(7);
    expect(paths.filter((path) => /^\/(company|backups)/.test(path))).toEqual([]);
    expect(
      paths.every((path) =>
        /^\/(search\/tasks|tasks\/\d+(\/log|\/comments)?|boards|projects|users)$/.test(path),
      ),
    ).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});
