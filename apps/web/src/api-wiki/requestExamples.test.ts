// Examples describe real request shapes without borrowing a signed-in person's secrets.
import { describe, expect, it } from 'vitest';
import { requestExample, curlExample } from './requestExamples.js';
import type { Endpoint } from './openApi.js';

const endpoint: Endpoint = {
  path: '/api/v1/tasks/{number}',
  method: 'patch',
  resource: 'tasks',
  security: [{ profileAppKey: [], profileUserToken: [] }],
  parameters: [
    {
      in: 'path',
      name: 'number',
      required: true,
      schema: { type: 'integer', exclusiveMinimum: 0 },
    },
  ],
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: { title: { type: 'string', minLength: 1 } },
          required: ['title'],
        },
      },
    },
  },
};

describe('API call examples', () => {
  it('shows the HTTP method, placeholder URL, auth headers and a sample JSON body', () => {
    const example = requestExample(endpoint);
    const curl = curlExample(example);
    expect(curl).toContain('--request PATCH');
    expect(curl).toContain('http://[sua url]/api/v1/tasks/1');
    expect(curl).toContain('App-Key: <APP_KEY>');
    expect(curl).toContain('User-Token: <USER_TOKEN>');
    expect(curl).toContain('Content-Type: application/json');
    expect(example.body?.value).toEqual({ title: 'Exemplo de tarefa' });
  });
  it('omits authentication for public endpoints and uses cookies for session-only endpoints', () => {
    expect(requestExample({ ...endpoint, security: [] }).auth).toBe('public');
    const cookie = curlExample(requestExample({ ...endpoint, security: [{ sessionCookie: [] }] }));
    expect(cookie).toContain('--cookie');
    expect(cookie).not.toContain('App-Key');
  });
  it('includes required query fields, keeps optional filters available and encodes values', () => {
    const example = requestExample({
      ...endpoint,
      method: 'get',
      requestBody: undefined,
      parameters: [
        { in: 'query', name: 'from', required: true, schema: { type: 'string', format: 'date' } },
        { in: 'query', name: 'search', schema: { type: 'string', example: 'a b&c' } },
      ],
    });
    expect(curlExample(example)).toContain('from=2026-12-01');
    expect(curlExample(example)).not.toContain('search=');
    expect(example.query.find((item) => item.key === 'search')).toMatchObject({
      value: 'a b&c',
      disabled: true,
    });
  });
  it('uses multipart file fields without setting a boundary or a JSON header', () => {
    const example = requestExample({
      ...endpoint,
      requestBody: {
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['file'],
              properties: { file: { type: 'string', format: 'binary' } },
            },
          },
        },
      },
    });
    const curl = curlExample(example);
    expect(curl).toContain("--form 'file=@/caminho/arquivo'");
    expect(curl).not.toContain('Content-Type:');
  });
  it('quotes apostrophes as data instead of introducing shell commands', () => {
    const example = requestExample({
      ...endpoint,
      requestBody: {
        content: {
          'application/json': { schema: { type: 'string', example: "it's $(echo unsafe)" } },
        },
      },
    });
    expect(curlExample(example)).toContain("it'\"'\"'s $(echo unsafe)");
  });
});
