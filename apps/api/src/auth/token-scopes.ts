// What an API token's scopes let it do. The auth plugin applies this to every request a token
// authenticates, and the live socket to its handshake, so no route checks scopes on its own.
//
// - `read:all`: the safe methods, which change nothing (GET, HEAD, and OPTIONS for CORS).
// - `write:all`: every other method (POST, PUT, PATCH, DELETE).
//
// Each scope allows only what it names: a token needs both to read and write. This is the same
// split as bots, which never use mutating methods (docs/integrations.md), and as service tokens'
// company-wide access in visibility.ts. A browser session has no scopes and is not limited here.
import type { apiTokenScopes } from './tokens.js';

export type ApiTokenScope = (typeof apiTokenScopes)[number];

/** Methods that only read. Anything else may change data. */
export const SAFE_METHODS: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];

/** The scope a token needs to make a request with this HTTP method. */
export function scopeNeededFor(method: string): ApiTokenScope {
  return SAFE_METHODS.includes(method.toUpperCase()) ? 'read:all' : 'write:all';
}

/** The scope the token lacks for this method, or null when its scopes allow the request. */
export function missingScope(scopes: readonly string[], method: string): ApiTokenScope | null {
  const needed = scopeNeededFor(method);
  return scopes.includes(needed) ? null : needed;
}
