// One request model feeds cURL examples and collection export, keeping auth/body handling consistent.
import type { Endpoint } from './openApi.js';
import { resolveSchema, schemaExample } from './schemaExamples.js';

export const EXAMPLE_BASE_URL = 'http://[sua url]/api/v1';
export type ExampleField = { key: string; value: string; disabled: boolean; description?: string };
export type RequestExample = {
  method: string;
  path: string;
  auth: 'public' | 'profile' | 'bearer' | 'session';
  pathVariables: ExampleField[];
  query: ExampleField[];
  headers: ExampleField[];
  body?: {
    kind: 'json' | 'formdata' | 'urlencoded' | 'raw';
    contentType: string;
    value: unknown;
    fields: (ExampleField & { type: 'file' | 'text' })[];
  };
};

function authentication(endpoint: Endpoint): RequestExample['auth'] {
  if (endpoint.security?.length === 0) return 'public';
  if (
    endpoint.security?.some((option) => 'profileAppKey' in option && 'profileUserToken' in option)
  )
    return 'profile';
  if (endpoint.security?.some((option) => 'bearerAuth' in option)) return 'bearer';
  return 'session';
}

export function requestExample(endpoint: Endpoint): RequestExample {
  const field = (parameter: NonNullable<Endpoint['parameters']>[number]): ExampleField => ({
    key: parameter.name,
    value: String(schemaExample(parameter.schema, parameter.name, endpoint.schemas) ?? ''),
    disabled:
      !parameter.required &&
      !(
        typeof parameter.schema === 'object' &&
        parameter.schema.default !== undefined &&
        parameter.schema.default !== null
      ),
    description: parameter.description,
  });
  const parameters = endpoint.parameters ?? [];
  const example: RequestExample = {
    method: endpoint.method.toUpperCase(),
    path: endpoint.path.replace(/^\/api\/v1/, ''),
    auth: authentication(endpoint),
    pathVariables: parameters.filter((item) => item.in === 'path').map(field),
    query: parameters.filter((item) => item.in === 'query').map(field),
    headers: parameters.filter((item) => item.in === 'header').map(field),
  };
  const entries = Object.entries(endpoint.requestBody?.content ?? {});
  const media = entries.find(([type]) => type === 'application/json') ?? entries[0];
  if (media) {
    const [contentType, content] = media;
    const schema = resolveSchema(content.schema, endpoint.schemas);
    const value = content.example ?? schemaExample(content.schema, 'body', endpoint.schemas);
    const kind = contentType.includes('json')
      ? 'json'
      : contentType === 'multipart/form-data'
        ? 'formdata'
        : contentType === 'application/x-www-form-urlencoded'
          ? 'urlencoded'
          : 'raw';
    const required = (schema.required ?? []) as string[];
    const fields = Object.entries(
      (schema.properties ?? {}) as Record<string, import('./openApi.js').Schema>,
    ).map(([key, property]) => ({
      key,
      value: String(schemaExample(property, key, endpoint.schemas) ?? ''),
      disabled: !required.includes(key),
      type: (resolveSchema(property, endpoint.schemas).format === 'binary' || key === 'file'
        ? 'file'
        : 'text') as 'file' | 'text',
    }));
    example.body = { kind, contentType, value, fields };
  }
  return example;
}

/** POSIX single quoting keeps example strings (including apostrophes and $()) as literal data. */
const quote = (value: string) => `'${value.replaceAll("'", "'\"'\"'")}'`;
const displayVariables = (value: string) =>
  value.replace(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g, '<$1>');
const encodeExampleValue = (value: string) =>
  encodeURIComponent(value).replace(/%7B%7B([A-Za-z][A-Za-z0-9_]*)%7D%7D/gi, '<$1>');

export function curlExample(example: RequestExample): string {
  let path = example.path;
  for (const variable of example.pathVariables)
    path = path.replaceAll(`{${variable.key}}`, encodeExampleValue(variable.value));
  const query = new URLSearchParams(
    example.query.filter((field) => !field.disabled).map((field) => [field.key, field.value]),
  ).toString();
  const lines = [
    `curl --request ${example.method} ${quote(`${EXAMPLE_BASE_URL}${path}${query ? `?${query}` : ''}`)}`,
  ];
  if (example.auth === 'profile')
    lines.push("  --header 'App-Key: <APP_KEY>'", "  --header 'User-Token: <USER_TOKEN>'");
  if (example.auth === 'bearer') lines.push("  --header 'Authorization: Bearer <API_TOKEN>'");
  if (example.auth === 'session') lines.push("  --cookie 'rr_session=<SESSION_COOKIE>'");
  for (const field of example.headers.filter((item) => !item.disabled))
    lines.push(`  --header ${quote(`${field.key}: ${field.value}`)}`);
  if (example.body) {
    const body = example.body;
    if (body.kind === 'formdata') {
      for (const field of body.fields.filter((item) => !item.disabled))
        lines.push(
          `  --form ${quote(`${field.key}=${field.type === 'file' ? '@' : ''}${field.value}`)}`,
        );
    } else {
      lines.push(`  --header ${quote(`Content-Type: ${body.contentType}`)}`);
      if (body.kind === 'urlencoded') {
        for (const field of body.fields.filter((item) => !item.disabled))
          lines.push(`  --data-urlencode ${quote(`${field.key}=${field.value}`)}`);
      } else
        lines.push(
          `  --data-raw ${quote(displayVariables(body.kind === 'json' ? JSON.stringify(body.value, null, 2) : String(body.value)))}`,
        );
    }
  }
  return lines.join(' \\\n');
}
