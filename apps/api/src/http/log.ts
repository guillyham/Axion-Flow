// What the log may say.
// - A WebSocket cannot send an `Authorization` header from a browser, so `/api/v1/live` also
//   takes an API token as `?token=`; the request log must never hold that value.
// - A failed query's error carries the values it was sent: Drizzle puts them in its message
//   (`params: …`) and PostgreSQL in `detail`. Those can be a token hash, a password hash or a comment's
//   text, so the error log keeps parameterized SQL and SQLSTATE, never detail or values.

/** Query parameters whose value is a credential. */
const SECRET_PARAMETERS = new Set(['token']);

function decoded(key: string): string {
  try {
    return decodeURIComponent(key.replace(/\+/g, ' '));
  } catch {
    return key;
  }
}

/** The URL with the value of every secret query parameter replaced by `[redacted]`. */
export function redactUrl(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return url;
  const pairs = url
    .slice(start + 1)
    .split('&')
    .map((pair) => {
      const equals = pair.indexOf('=');
      if (equals < 0) return pair;
      const key = pair.slice(0, equals);
      return SECRET_PARAMETERS.has(decoded(key).toLowerCase()) ? `${key}=[redacted]` : pair;
    });
  return `${url.slice(0, start + 1)}${pairs.join('&')}`;
}

/** What Fastify hands to the `req` log serializer: its own request object. */
type LoggedRequest = {
  method?: string;
  url?: string;
  host?: string;
  ip?: string;
  socket?: { remotePort?: number };
};

/** Fastify's default `req` serializer, with the URL redacted. */
export function requestLogSerializer(request: unknown) {
  const { method, url, host, ip, socket } = request as LoggedRequest;
  return {
    method,
    url: url === undefined ? undefined : redactUrl(url),
    host,
    remoteAddress: ip,
    remotePort: socket?.remotePort,
  };
}

/** A Drizzle query error: its message ends with the values the query was sent. */
type QueryError = Error & { query: string; params: unknown[] };

function isQueryError(error: unknown): error is QueryError {
  return error instanceof Error && 'query' in error && 'params' in error;
}

/** What is safe to log of the PostgreSQL error under a failed query: identifiers and SQLSTATE only. */
function postgresReason(cause: unknown) {
  if (!(cause instanceof Error)) return undefined;
  const { code, schema, table, constraint } = cause as Error & Record<string, unknown>;
  return { type: cause.name, code, schema, table, constraint };
}

/** What the error log keeps of an error: the shape Pino's own `err` serializer gives. */
export type LoggedError = { type: string; message: string; stack: string; [key: string]: unknown };

/**
 * The `err` log serializer: like Pino's own (type, message, stack), except that a failed query
 * keeps its SQL with `?` for each value and drops the values (see the top of this file).
 */
export function errorLogSerializer(error: unknown): LoggedError {
  if (!(error instanceof Error)) return { type: typeof error, message: String(error), stack: '' };
  if (isQueryError(error)) {
    const message = `Failed query: ${error.query}\nparams: [${error.params.length} redacted]`;
    // The stack's first lines repeat the message, values included; keep only the frames.
    const stackFrames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
    return {
      type: error.name,
      message,
      stack: [`${error.name}: ${message}`, ...stackFrames].join('\n'),
      cause: postgresReason(error.cause),
    };
  }
  return { type: error.name, message: error.message, stack: error.stack ?? '' };
}
