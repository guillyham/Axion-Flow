// A portable collection must keep every operation, separate resources and leave credentials blank.
import { describe, expect, it } from 'vitest';
import { postmanCollection } from './postmanCollection.js';
import type { OpenApiDocument } from './openApi.js';

const document: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Axion Flow API', version: '1' },
  security: [{ profileAppKey: [], profileUserToken: [] }],
  paths: {
    '/api/v1/tasks/{number}': {
      get: {
        parameters: [
          { in: 'path', name: 'number', required: true, schema: { type: 'integer', minimum: 1 } },
          { in: 'query', name: 'details', schema: { type: 'boolean' } },
        ],
      },
    },
    '/api/v1/tasks': {
      post: {
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { boardId: { type: 'string' }, title: { type: 'string' } },
                required: ['boardId', 'title'],
              },
            },
          },
        },
      },
    },
    '/api/v1/health': { get: { security: [] } },
  },
};
describe('Postman collection export', () => {
  it('uses v2.1 and groups every request with base URL and blank credential variables', () => {
    const collection = postmanCollection(document, (resource) => resource);
    expect(collection.info.schema).toBe(
      'https://schema.postman.com/json/collection/v2.1.0/collection.json',
    );
    expect(collection.item.flatMap((folder) => folder.item)).toHaveLength(3);
    expect(collection.variable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'baseUrl', value: 'http://[sua url]/api/v1' }),
        expect.objectContaining({ key: 'appKey', value: '' }),
        expect.objectContaining({ key: 'userToken', value: '' }),
      ]),
    );
    const tasks = collection.item.find((folder) => folder.name === 'tasks')!;
    const get = tasks.item.find((item) => item.request.method === 'GET')!.request;
    expect(get.url.raw).toBe('{{baseUrl}}/tasks/:number');
    expect(get.url.variable).toEqual([expect.objectContaining({ key: 'number', value: '1' })]);
    expect(get.url.query[0]).toMatchObject({ key: 'details', disabled: true });
    expect(get.header).toContainEqual(
      expect.objectContaining({ key: 'App-Key', value: '{{appKey}}' }),
    );
  });
  it('exports sample JSON with reusable ID variables and no auth for public operations', () => {
    const collection = postmanCollection(document, (resource) => resource);
    const requests = collection.item.flatMap((folder) => folder.item);
    expect(requests.find((item) => item.request.method === 'POST')!.request.body).toMatchObject({
      mode: 'raw',
      options: { raw: { language: 'json' } },
    });
    expect(JSON.stringify(collection)).toContain('{{boardId}}');
    const health = requests.find((item) => item.request.url.raw.endsWith('/health'))!.request;
    expect(health.header.some((header) => header.key === 'App-Key')).toBe(false);
    expect(health.auth).toEqual({ type: 'noauth' });
  });
});
