// MCP reads use the public API only; credentials never follow redirects or enter error messages.
export type ApiQuery = Record<string, string | number | undefined>;
export interface ReadOnlyApi {
  assertBot(): Promise<void>;
  get(path: string, query?: ApiQuery): Promise<unknown>;
}
export class ApiReadError extends Error {
  constructor(
    readonly status: number,
    readonly code = status === 404 ? 'not_found' : 'api_read_failed',
  ) {
    super(`API read failed (${status})`);
  }
}
export const MCP_RESPONSE_BYTES_MAX = 4 * 1024 * 1024;
async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new ApiReadError(response.status);
  if (!response.body) throw new ApiReadError(502);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MCP_RESPONSE_BYTES_MAX) throw new ApiReadError(413, 'response_too_large');
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export function createApiReader(options: {
  baseUrl: string;
  appKey: string;
  userToken: string;
  fetch?: typeof fetch;
}): ReadOnlyApi {
  const base = new URL(options.baseUrl);
  if (
    !['https:', 'http:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !options.appKey ||
    !options.userToken
  )
    throw new Error('Invalid MCP API configuration');
  base.pathname = base.pathname.replace(/\/$/, '');
  const get = async (path: string, query: ApiQuery = {}) => {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#'))
      throw new Error('Invalid API path');
    const url = new URL(base.toString());
    url.pathname = `${base.pathname}${path}`;
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) url.searchParams.set(key, String(value));
    try {
      const response = await (options.fetch ?? fetch)(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          'App-Key': options.appKey,
          'User-Token': options.userToken,
          Accept: 'application/json',
        },
      });
      return await readJson(response);
    } catch (error) {
      if (error instanceof ApiReadError) throw error;
      throw new ApiReadError(502);
    }
  };
  return {
    get,
    assertBot: async () => {
      const identity = await get('/mcp/identity');
      if (
        !identity ||
        typeof identity !== 'object' ||
        !('isBot' in identity) ||
        identity.isBot !== true
      )
        throw new ApiReadError(404);
    },
  };
}
