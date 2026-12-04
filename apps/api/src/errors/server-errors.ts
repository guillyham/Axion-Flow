// Records the API's own unhandled errors (the 500s of http/errors.ts) in the error registry.
//
// What is kept: the route pattern, method, status, the message and stack as the error log keeps
// them (`errorLogSerializer`: a failed query keeps its SQL, never its values), the actor, the
// request id and the time. What is never kept: the request body, headers (so no cookie or
// token) and the query string (where `/live` carries `?token=`).
import { companies, type Db } from '@rr/db';
import { routePattern } from '@rr/shared';
import { asc } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { errorLogSerializer } from '../http/log.js';
import { recordError } from './record-error.js';

/** The path the request was for, without its query string. */
function pathOf(request: FastifyRequest): string {
  return request.url.split('?', 1)[0] ?? request.url;
}

/**
 * The company an error belongs to: the actor's, or, for a request nobody signed in for (the login
 * screen), the first company of the database. A deployment of Project RR serves one company (its
 * time zone is in the config), so this is that company; null only before any company exists.
 */
async function companyOf(db: Db, request: FastifyRequest): Promise<string | null> {
  if (request.actor) return request.actor.companyId;
  const [first] = await db
    .select({ id: companies.id })
    .from(companies)
    .orderBy(asc(companies.createdAt))
    .limit(1);
  return first?.id ?? null;
}

/** Records one unhandled error answered with `statusCode`. Never throws: it only logs. */
export async function recordServerError(
  db: Db,
  now: () => Date,
  error: unknown,
  request: FastifyRequest,
  statusCode: number,
): Promise<void> {
  try {
    const companyId = await companyOf(db, request);
    if (companyId === null) return;
    const logged = errorLogSerializer(error);
    const path = pathOf(request);
    await recordError(db, {
      companyId,
      userId: request.actor?.userId ?? null,
      kind: 'server_error',
      message: logged.message,
      stack: logged.stack === '' ? null : logged.stack,
      // Fastify's pattern (`/api/v1/tasks/:number`); an unmatched URL falls back to its own.
      route: request.routeOptions.url ?? routePattern(path),
      path,
      method: request.method,
      statusCode,
      requestId: request.id,
      occurredAt: now(),
    });
  } catch (recordingFailed) {
    // The database may be the reason for the error in the first place: the log still has it.
    request.log.error({ err: recordingFailed }, 'Could not record the error in the registry');
  }
}
