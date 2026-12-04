// The wiki reads the server's generated contract instead of maintaining a second endpoint list.
export const HTTP_METHODS = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'trace',
] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type Schema = Record<string, unknown> | boolean;
export type Parameter = {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
};
export type Content = Record<string, { schema?: Schema; example?: unknown }>;
export type Operation = {
  summary?: string;
  description?: string;
  deprecated?: boolean;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; description?: string; content?: Content };
  responses?: Record<string, { description?: string; content?: Content }>;
  security?: Record<string, string[]>[];
};
export type OpenApiDocument = {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Partial<Record<HttpMethod, Operation>> & { parameters?: Parameter[] }>;
  security?: Record<string, string[]>[];
  components?: { schemas?: Record<string, Schema> };
};
export type Endpoint = Operation & {
  method: HttpMethod;
  path: string;
  resource: string;
  schemas?: Record<string, Schema>;
};

export function endpointsFrom(document: OpenApiDocument): Endpoint[] {
  return Object.entries(document.paths)
    .flatMap(([path, item]) =>
      HTTP_METHODS.flatMap((method) => {
        const operation = item[method];
        if (!operation) return [];
        // An operation's parameter overrides a path parameter with the same name/location.
        const parameters = new Map(
          [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((parameter) => [
            `${parameter.in}:${parameter.name}`,
            parameter,
          ]),
        );
        return [
          {
            ...operation,
            method,
            path,
            resource: path.replace(/^\/api\/v1\//, '').split('/')[0] ?? '',
            parameters: [...parameters.values()],
            security: operation.security ?? document.security,
            schemas: document.components?.schemas,
          },
        ];
      }),
    )
    .sort(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        HTTP_METHODS.indexOf(a.method) - HTTP_METHODS.indexOf(b.method),
    );
}

export function filterEndpoints(
  endpoints: Endpoint[],
  search: string,
  method: string,
  resource: string,
): Endpoint[] {
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return endpoints.filter((endpoint) => {
    if (method && endpoint.method !== method) return false;
    if (resource && endpoint.resource !== resource) return false;
    const text = [endpoint.method, endpoint.path, endpoint.summary, endpoint.description]
      .join(' ')
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}
