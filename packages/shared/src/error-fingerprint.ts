// What makes two errors "the same error" in the error registry (schemas/error-report.ts): the
// same kind, message, top stack frame and route. The API hashes `fingerprintSource` into the
// fingerprint it groups by; the pieces live here so they read the same everywhere and stay
// browser-safe (no hashing here: that needs `node:crypto`).

/** Task numbers (`/tasks/123`) and ULIDs (`/boards/01JD…`) in a path. */
const NUMBER_SEGMENT = /^\d+$/;
const ULID_SEGMENT = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/**
 * The path with its query and hash dropped and every number or id replaced by a placeholder, so
 * the same failure on two tasks is one route: `/tasks/123` → `/tasks/:number`.
 */
export function routePattern(path: string): string {
  const withoutQuery = path.split(/[?#]/, 1)[0] ?? '';
  return withoutQuery
    .split('/')
    .map((segment) => {
      if (NUMBER_SEGMENT.test(segment)) return ':number';
      if (ULID_SEGMENT.test(segment)) return ':id';
      return segment;
    })
    .join('/');
}

/** A V8 frame (`    at fn (file:1:2)`) or a Firefox/Safari one (`fn@file:1:2`). */
const V8_FRAME = /^\s*at\s+(.+)$/;
const GECKO_FRAME = /^[^\s@]*@.+:\d+:\d+$/;
/** Vite's cache-busting `?t=…` / `?v=…` on module URLs, which changes on every reload. */
const URL_QUERY = /\?[^:\s)]*/g;

/** The frame a stack line holds, or null for the message lines. */
function frameOf(line: string): string | null {
  const v8 = V8_FRAME.exec(line);
  if (v8) return v8[1]!;
  if (GECKO_FRAME.test(line.trim())) return line.trim();
  return null;
}

/** The first frame of a stack, without URL queries; null when the stack has no frame. */
export function topStackFrame(stack: string | null): string | null {
  if (stack === null) return null;
  for (const line of stack.split('\n')) {
    const frame = frameOf(line);
    if (frame !== null) return frame.replace(URL_QUERY, '').trim();
  }
  return null;
}

export type FingerprintParts = {
  kind: string;
  message: string;
  topFrame: string | null;
  route: string;
};

/** The text the fingerprint is the hash of: the four parts, one per line. */
export function fingerprintSource(parts: FingerprintParts): string {
  return [parts.kind, parts.message, parts.topFrame ?? '', parts.route].join('\n');
}
