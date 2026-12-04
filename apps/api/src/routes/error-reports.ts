// The error registry (packages/shared/src/schemas/error-report.ts) over HTTP.
//
// - `POST /error-reports`: what went wrong in the browser, sent by the web app on its own
//   (apps/web/src/errors/). Signed-in people only, `ERROR_REPORTS_PER_MINUTE` each, bodies up to
//   `ERROR_REPORT_BODY_MAX_BYTES`, so a loop of errors cannot flood the database.
// - `POST /error-reports/problem`: "Reportar problema", a sentence about what the person was
//   doing. It goes onto their latest error of the last minutes, or stands alone.
// - `GET /error-groups`, `GET /error-groups/:id`, `PATCH /error-groups/:id`: Configurações › Erros,
//   for admins only (`canSeeErrorRegistry`; 404 for everyone else).
// - `GET /error-groups/export`: Erros › Exportar, the list's groups with all their occurrences in
//   one answer, for the file an admin sends the developers. Admins only, like the list.
import {
  canSeeErrorRegistry,
  errorGroups,
  errorOccurrences,
  users,
  visibleErrorGroupIds,
  type Db,
} from '@rr/db';
import {
  AppError,
  ERROR_REPORT_BODY_MAX_BYTES,
  ERROR_REPORTS_PER_MINUTE,
  errorExportResponse,
  errorGroupDetailResponse,
  errorGroupListQuery,
  errorGroupListResponse,
  errorGroupResponse,
  errorReportBody,
  idParams,
  problemReportBody,
  problemReportResponse,
  routePattern,
  updateErrorGroupBody,
  type Actor,
  type ErrorGroupResponse,
  type ErrorGroupStatus,
  type ErrorOccurrenceResponse,
} from '@rr/shared';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor, requireUser, type UserActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { updateErrorGroupStatus, type ErrorGroupRow } from '../commands/error-groups.js';
import { recordError } from '../errors/record-error.js';
import { RateLimiter } from '../errors/rate-limit.js';
import { errorResponse } from '../http/errors.js';

/** How far back "Reportar problema" looks for the person's latest error to attach to. */
const PROBLEM_ATTACH_WINDOW_MS = 10 * 60_000;

/** The most groups the list answers: the screen shows the newest or most frequent ones. */
const GROUP_LIST_LIMIT = 200;

const noContent = z.null().describe('No content');

const reportErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  413: errorResponse,
  429: errorResponse,
};

/** The path as it is stored: never its query or hash, which can hold anything. */
function withoutQuery(path: string): string {
  return path.split(/[?#]/, 1)[0] ?? path;
}

function groupResponse(row: ErrorGroupRow): ErrorGroupResponse {
  return {
    id: row.id,
    kind: row.kind,
    message: row.message,
    route: row.route,
    topFrame: row.topFrame,
    status: row.status,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    occurrenceCount: row.occurrenceCount,
    userCount: row.userCount,
  };
}

async function assertCanSeeRegistry(db: Db, actor: Actor): Promise<void> {
  if (!(await canSeeErrorRegistry(db, actor))) throw new AppError('not_found', 404);
}

async function readGroup(db: Db, actor: Actor, id: string): Promise<ErrorGroupRow> {
  const [group] = await db
    .select()
    .from(errorGroups)
    .where(and(eq(errorGroups.id, id), inArray(errorGroups.id, visibleErrorGroupIds(db, actor))));
  if (!group) throw new AppError('not_found', 404);
  return group;
}

/** The groups the actor may see, newest first or most frequent first; up to GROUP_LIST_LIMIT. */
async function listGroups(
  db: Db,
  actor: Actor,
  sort: 'recent' | 'frequent',
  status: ErrorGroupStatus | undefined,
): Promise<ErrorGroupRow[]> {
  const order =
    sort === 'frequent'
      ? [desc(errorGroups.occurrenceCount), desc(errorGroups.lastSeenAt)]
      : [desc(errorGroups.lastSeenAt), desc(errorGroups.id)];
  return db
    .select()
    .from(errorGroups)
    .where(
      and(
        inArray(errorGroups.id, visibleErrorGroupIds(db, actor)),
        status === undefined ? undefined : eq(errorGroups.status, status),
      ),
    )
    .orderBy(...order)
    .limit(GROUP_LIST_LIMIT);
}

/**
 * The occurrences of these groups, newest first, by group. One query for all of them: the export
 * asks for up to GROUP_LIST_LIMIT groups at once.
 */
async function readOccurrencesByGroup(
  db: Db,
  groupIds: string[],
): Promise<Map<string, ErrorOccurrenceResponse[]>> {
  const byGroup = new Map<string, ErrorOccurrenceResponse[]>(groupIds.map((id) => [id, []]));
  if (groupIds.length === 0) return byGroup;
  const rows = await db
    .select({ occurrence: errorOccurrences, userName: users.name })
    .from(errorOccurrences)
    .leftJoin(users, eq(users.id, errorOccurrences.userId))
    .where(inArray(errorOccurrences.groupId, groupIds))
    .orderBy(desc(errorOccurrences.occurredAt), desc(errorOccurrences.id));
  for (const { occurrence, userName } of rows) {
    byGroup.get(occurrence.groupId)?.push(occurrenceResponse(occurrence, userName));
  }
  return byGroup;
}

function occurrenceResponse(
  occurrence: typeof errorOccurrences.$inferSelect,
  userName: string | null,
): ErrorOccurrenceResponse {
  return {
    id: occurrence.id,
    occurredAt: occurrence.occurredAt.toISOString(),
    userId: occurrence.userId,
    userName,
    message: occurrence.message,
    stack: occurrence.stack,
    path: occurrence.path,
    method: occurrence.method,
    statusCode: occurrence.statusCode,
    requestId: occurrence.requestId,
    userAgent: occurrence.userAgent,
    appBuild: occurrence.appBuild,
    note: occurrence.note,
  };
}

/**
 * Puts the note on the person's latest error of the last `PROBLEM_ATTACH_WINDOW_MS` that has none
 * yet; answers its group, or null when there is no such error.
 */
async function attachToLatestError(
  db: Db,
  actor: UserActor,
  note: string,
  at: Date,
): Promise<string | null> {
  const [latest] = await db
    .select({ id: errorOccurrences.id, groupId: errorOccurrences.groupId })
    .from(errorOccurrences)
    .where(
      and(
        eq(errorOccurrences.userId, actor.userId),
        isNull(errorOccurrences.note),
        gte(errorOccurrences.occurredAt, new Date(at.getTime() - PROBLEM_ATTACH_WINDOW_MS)),
      ),
    )
    .orderBy(desc(errorOccurrences.occurredAt), desc(errorOccurrences.id))
    .limit(1);
  if (!latest) return null;
  await db.update(errorOccurrences).set({ note }).where(eq(errorOccurrences.id, latest.id));
  return latest.groupId;
}

export const errorReportRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  const limiter = new RateLimiter(ERROR_REPORTS_PER_MINUTE, 60_000, now);

  /** One take of the person's allowance; past it → 429 `rate_limited`, and nothing is stored. */
  function assertWithinRateLimit(actor: UserActor): void {
    if (!limiter.tryTake(actor.userId)) throw new AppError('rate_limited', 429);
  }

  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.post(
    '/error-reports',
    {
      bodyLimit: ERROR_REPORT_BODY_MAX_BYTES,
      schema: { body: errorReportBody, response: { 204: noContent, ...reportErrors } },
    },
    async (request, reply) => {
      const actor = requireUser(request);
      assertWithinRateLimit(actor);
      const body = request.body;
      await recordError(db, {
        companyId: actor.companyId,
        userId: actor.userId,
        kind: body.kind,
        message: body.message,
        stack: body.stack,
        route: routePattern(body.path),
        path: withoutQuery(body.path),
        method: body.method,
        statusCode: body.statusCode,
        userAgent: body.userAgent,
        appBuild: body.appBuild,
        occurredAt: now(),
      });
      reply.code(204);
    },
  );

  app.post(
    '/error-reports/problem',
    {
      bodyLimit: ERROR_REPORT_BODY_MAX_BYTES,
      schema: {
        body: problemReportBody,
        response: { 200: problemReportResponse, ...reportErrors },
      },
    },
    async (request) => {
      const actor = requireUser(request);
      assertWithinRateLimit(actor);
      const { note, path, userAgent, appBuild } = request.body;
      const at = now();
      const attachedGroupId = await attachToLatestError(db, actor, note, at);
      if (attachedGroupId !== null) return { attachedToError: true, groupId: attachedGroupId };

      const { groupId } = await recordError(db, {
        companyId: actor.companyId,
        userId: actor.userId,
        kind: 'manual_report',
        message: note,
        stack: null,
        route: routePattern(path),
        path: withoutQuery(path),
        userAgent,
        appBuild,
        note,
        occurredAt: at,
      });
      return { attachedToError: false, groupId };
    },
  );

  // Newest first (by when it last happened) or most frequent first; up to GROUP_LIST_LIMIT.
  app.get(
    '/error-groups',
    {
      schema: {
        querystring: errorGroupListQuery,
        response: {
          200: errorGroupListResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSeeRegistry(db, actor);
      const { sort, status } = request.query;
      const rows = await listGroups(db, actor, sort, status);
      return { items: rows.map(groupResponse) };
    },
  );

  // Registered as a fixed path, so it is never read as `/error-groups/:id` with id "export".
  app.get(
    '/error-groups/export',
    {
      schema: {
        querystring: errorGroupListQuery,
        response: {
          200: errorExportResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSeeRegistry(db, actor);
      const { sort, status } = request.query;
      const rows = await listGroups(db, actor, sort, status);
      const occurrences = await readOccurrencesByGroup(
        db,
        rows.map((row) => row.id),
      );
      return {
        exportedAt: now().toISOString(),
        filters: { sort, status: status ?? null },
        items: rows.map((row) => ({
          ...groupResponse(row),
          occurrences: occurrences.get(row.id) ?? [],
        })),
      };
    },
  );

  app.get(
    '/error-groups/:id',
    {
      schema: {
        params: idParams,
        response: { 200: errorGroupDetailResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const group = await readGroup(db, actor, request.params.id);
      const occurrences = await readOccurrencesByGroup(db, [group.id]);
      return { ...groupResponse(group), occurrences: occurrences.get(group.id) ?? [] };
    },
  );

  app.patch(
    '/error-groups/:id',
    {
      schema: {
        params: idParams,
        body: updateErrorGroupBody,
        response: {
          200: errorGroupResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateErrorGroupStatus, {
        id: request.params.id,
        status: request.body.status,
      });
      return groupResponse(result);
    },
  );
};
