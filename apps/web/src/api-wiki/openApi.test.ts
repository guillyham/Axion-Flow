// The catalogue must preserve the real contract and combine, rather than replace, its filters.
import { describe, expect, it } from 'vitest';
import { endpointsFrom, filterEndpoints, type OpenApiDocument } from './openApi.js';

const document: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'API', version: '1' },
  security: [{ profileAppKey: [], profileUserToken: [] }],
  paths: {
    '/api/v1/tasks/{number}': {
      parameters: [{ name: 'number', in: 'path', required: true, schema: { type: 'integer' } }],
      patch: {
        summary: 'Update task',
        parameters: [{ name: 'number', in: 'path', required: true, schema: { minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        responses: { '200': { description: 'Updated' }, '409': { description: 'Conflict' } },
      },
      get: { summary: 'Read task' },
    },
    '/api/v1/health': { get: { security: [] } },
  },
};

describe('API wiki catalogue', () => {
  it('lists only HTTP operations and preserves body schemas and every response', () => {
    const endpoints = endpointsFrom(document);
    expect(endpoints).toHaveLength(3);
    const patch = endpoints.find((endpoint) => endpoint.method === 'patch')!;
    expect(patch.resource).toBe('tasks');
    expect(patch.requestBody).toEqual(document.paths['/api/v1/tasks/{number}']!.patch!.requestBody);
    expect(Object.keys(patch.responses!)).toEqual(['200', '409']);
  });
  it('inherits path parameters while operation-level overrides take precedence', () => {
    const endpoints = endpointsFrom(document);
    const patch = endpoints.find((endpoint) => endpoint.method === 'patch')!;
    expect(patch.parameters).toEqual([
      { name: 'number', in: 'path', required: true, schema: { minimum: 1 } },
    ]);
    expect(
      endpoints.find((endpoint) => endpoint.path.endsWith('{number}') && endpoint.method === 'get')!
        .parameters![0]!.schema,
    ).toEqual({ type: 'integer' });
  });
  it('preserves explicitly public operations instead of inheriting authentication', () => {
    const endpoints = endpointsFrom(document);
    expect(endpoints.find((endpoint) => endpoint.resource === 'health')!.security).toEqual([]);
    expect(endpoints.find((endpoint) => endpoint.method === 'patch')!.security).toEqual(
      document.security,
    );
  });
  it('combines search words, method and resource filters without case sensitivity', () => {
    const endpoints = endpointsFrom(document);
    expect(filterEndpoints(endpoints, ' PATCH   TASK ', 'patch', 'tasks')).toHaveLength(1);
    expect(filterEndpoints(endpoints, 'health', 'patch', '')).toHaveLength(0);
    expect(filterEndpoints(endpoints, '', '', 'tasks')).toHaveLength(2);
    expect(filterEndpoints(endpoints, '   ', '', '')).toHaveLength(3);
  });
});
