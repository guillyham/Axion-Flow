// Where a browser request comes from. A browser sends the session cookie with every request to
// the app's address, whichever page made it, and `SameSite=Lax` only keeps it off requests from
// other sites: a page on another subdomain of the same company still counts as the same site. So a
// request that changes something with the cookie must also come from the app's own pages, which
// every browser states in `Origin` on such a request (forms, fetch and uploads alike). The live
// socket (realtime/ws.ts) asks the same of its handshake.
//
// API tokens and profile pairs travel in headers that another site's page cannot set, so their
// requests are left alone; so are requests without `Origin`, which do not come from a browser.
import { AppError } from '@rr/shared';
import type { FastifyRequest } from 'fastify';
import { SAFE_METHODS } from './token-scopes.js';

/**
 * Whether the request comes from our own pages: the configured public URL, or the very host the
 * request was sent to. A request without `Origin` is not from a browser, and passes; an opaque
 * `Origin` (`null`: a sandboxed frame, a redirect) does not.
 */
export function fromOurOrigin(request: FastifyRequest, publicUrl: string): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return url.origin === new URL(publicUrl).origin || url.host === request.headers.host;
  } catch {
    return false;
  }
}

/** Whether the request carries its own credentials, which a browser never adds by itself. */
function carriesExplicitCredentials(request: FastifyRequest): boolean {
  const { headers } = request;
  return (
    headers.authorization !== undefined ||
    headers['app-key'] !== undefined ||
    headers['user-token'] !== undefined
  );
}

/**
 * Refuses, with 403 `cross_origin_request`, a request that would change something and comes from
 * another site's page: one that is not a read and relies on the cookie (no API token or profile
 * pair), the login included. Runs before the cookie is even looked up.
 */
export function assertNotCrossOriginWrite(request: FastifyRequest, publicUrl: string): void {
  if (SAFE_METHODS.includes(request.method)) return;
  if (carriesExplicitCredentials(request)) return;
  if (fromOurOrigin(request, publicUrl)) return;
  throw new AppError('cross_origin_request', 403);
}
