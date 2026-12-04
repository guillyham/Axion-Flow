// Postman v2.1 requests use blank credential variables and the same request examples as the wiki.
import { endpointsFrom, type OpenApiDocument } from './openApi.js';
import { EXAMPLE_BASE_URL, requestExample } from './requestExamples.js';

export function postmanCollection(
  document: OpenApiDocument,
  resourceName: (resource: string) => string,
  description = '',
) {
  const variables = new Map<string, string>([
    ['baseUrl', EXAMPLE_BASE_URL],
    ['appKey', ''],
    ['userToken', ''],
    ['apiToken', ''],
    ['sessionCookie', ''],
  ]);
  const item = endpointsFrom(document).map((endpoint) => {
    const example = requestExample(endpoint);
    for (const match of JSON.stringify(example).matchAll(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g))
      if (!variables.has(match[1]!)) variables.set(match[1]!, '');
    const header: { key: string; value: string; disabled?: boolean }[] = [...example.headers];
    if (example.auth === 'profile')
      header.push(
        { key: 'App-Key', value: '{{appKey}}' },
        { key: 'User-Token', value: '{{userToken}}' },
      );
    if (example.auth === 'bearer')
      header.push({ key: 'Authorization', value: 'Bearer {{apiToken}}' });
    if (example.auth === 'session')
      header.push({ key: 'Cookie', value: 'rr_session={{sessionCookie}}', disabled: true });
    const path = example.path.replace(/\{([^}]+)\}/g, ':$1');
    const query = example.query;
    const suffix = query
      .filter((field) => !field.disabled)
      .map(
        (field) =>
          `${encodeURIComponent(field.key)}=${encodeURIComponent(field.value).replace(/%7B%7B([A-Za-z][A-Za-z0-9_]*)%7D%7D/gi, '{{$1}}')}`,
      )
      .join('&');
    const requestBody = example.body;
    let body: Record<string, unknown> | undefined;
    if (requestBody?.kind === 'formdata')
      body = {
        mode: 'formdata',
        formdata: requestBody.fields.map((field) =>
          field.type === 'file'
            ? { key: field.key, type: 'file', src: '', disabled: field.disabled }
            : field,
        ),
      };
    else if (requestBody?.kind === 'urlencoded')
      body = { mode: 'urlencoded', urlencoded: requestBody.fields };
    else if (requestBody) {
      header.push({ key: 'Content-Type', value: requestBody.contentType });
      const raw =
        requestBody.kind === 'json'
          ? JSON.stringify(requestBody.value, null, 2)
          : String(requestBody.value);
      for (const match of raw.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g))
        if (!variables.has(match[1]!)) variables.set(match[1]!, '');
      body = {
        mode: 'raw',
        raw,
        ...(requestBody.kind === 'json' ? { options: { raw: { language: 'json' } } } : {}),
      };
    }
    return {
      resource: endpoint.resource,
      name: `${example.method} ${example.path}`,
      request: {
        method: example.method,
        auth: { type: 'noauth' },
        header,
        description: endpoint.description ?? endpoint.summary ?? '',
        url: {
          raw: `{{baseUrl}}${path}${suffix ? `?${suffix}` : ''}`,
          host: ['{{baseUrl}}'],
          path: path.slice(1).split('/').filter(Boolean),
          query,
          variable: example.pathVariables.map(({ key, value }) => ({ key, value })),
        },
        ...(body ? { body } : {}),
      },
    };
  });
  return {
    info: {
      name: document.info.title,
      schema: 'https://schema.postman.com/json/collection/v2.1.0/collection.json',
      description,
    },
    variable: [...variables].map(([key, value]) => ({ key, value, type: 'string' })),
    item: [...new Set(item.map((entry) => entry.resource))].map((resource) => ({
      name: resourceName(resource),
      item: item
        .filter((entry) => entry.resource === resource)
        .map(({ name, request }) => ({ name, request })),
    })),
  };
}
