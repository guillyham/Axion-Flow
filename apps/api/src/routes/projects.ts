import { assertCanSee, canSeeClientsAndProjects, projects, visibleProjectIds } from '@rr/db';
import {
  AppError,
  createProjectBody,
  idParams,
  pageOf,
  projectDetailResponse,
  projectFilePage,
  projectFileQuery,
  projectListQuery,
  projectResponse,
  projectSummaryPage,
  projectSummaryQuery,
  projectTaskPage,
  projectTaskQuery,
  updateProjectBody,
  type Actor,
  type ProjectResponse,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { createProject, updateProject } from '../commands/projects.js';
import { companyTimeZone } from '../commands/timers.js';
import { errorResponse } from '../http/errors.js';
import { afterCursor, pageResponse, parsePage } from '../http/pagination.js';
import { projectDetail } from '../projects/project-detail.js';
import { projectFiles } from '../projects/project-files.js';
import { projectSummaries } from '../projects/project-summaries.js';
import { projectTasks } from '../projects/project-tasks.js';

type ProjectRow = typeof projects.$inferSelect;

function toResponse(project: ProjectRow): ProjectResponse {
  return {
    id: project.id,
    clientId: project.clientId,
    name: project.name,
    isClosed: project.isClosed,
    closedAt: project.closedAt?.toISOString() ?? null,
    description: project.description,
    startsOn: project.startsOn,
    desiredDueOn: project.desiredDueOn,
    isVisibleToEveryone: project.isVisibleToEveryone,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

/** A guest sees no project at all: every project page answers 404 for one. */
async function assertSeesProjects(db: RouteDeps['db'], actor: Actor): Promise<void> {
  if (!(await canSeeClientsAndProjects(db, actor))) throw new AppError('not_found', 404);
}

export const projectRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The company's projects, by name; `?clientId=` keeps one client's. 404 for an actor that
  // sees no projects at all (a guest) and for a client it cannot see.
  app.get(
    '/projects',
    {
      schema: {
        querystring: projectListQuery,
        response: {
          200: pageOf(projectResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const { clientId } = request.query;
      await assertSeesProjects(db, actor);
      if (clientId !== undefined) await assertCanSee('client', db, actor, clientId);
      const rows = await db
        .select()
        .from(projects)
        .where(
          and(
            inArray(projects.id, visibleProjectIds(db, actor)),
            clientId === undefined ? undefined : eq(projects.clientId, clientId),
            afterCursor(projects.name, projects.id, cursor),
          ),
        )
        .orderBy(projects.name, projects.id)
        .limit(limit + 1);
      return pageResponse(rows.map(toResponse), limit, (project) => project.name);
    },
  );

  // Todos os projetos (Empresa › Projetos): numbered pages, any column sorted, "Atividade" first.
  app.get(
    '/projects/summaries',
    {
      schema: {
        querystring: projectSummaryQuery,
        response: {
          200: projectSummaryPage,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertSeesProjects(db, actor);
      const timeZone = await companyTimeZone(db, actor.companyId);
      return projectSummaries(db, actor, request.query, timeZone, now());
    },
  );

  // One project's page and its Estatísticas. 404 for a project the actor cannot see.
  app.get(
    '/projects/:id',
    {
      schema: {
        params: idParams,
        response: { 200: projectDetailResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const timeZone = await companyTimeZone(db, actor.companyId);
      return projectDetail(db, actor, request.params.id, timeZone, now());
    },
  );

  // The project page's Tarefas: the tasks the actor can see.
  app.get(
    '/projects/:id/tasks',
    {
      schema: {
        params: idParams,
        querystring: projectTaskQuery,
        response: {
          200: projectTaskPage,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const timeZone = await companyTimeZone(db, actor.companyId);
      return projectTasks(db, actor, request.params.id, request.query, timeZone, now());
    },
  );

  // The project page's Anexos: the files of its tasks and their comments, newest first.
  app.get(
    '/projects/:id/attachments',
    {
      schema: {
        params: idParams,
        querystring: projectFileQuery,
        response: {
          200: projectFilePage,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return projectFiles(db, actor, request.params.id, request.query);
    },
  );

  // `lists.clients_and_projects` (403 without it). 404 for a client the actor cannot see.
  app.post(
    '/projects',
    {
      schema: {
        body: createProjectBody,
        response: {
          201: projectResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createProject,
        request.body,
      );
      return reply.code(201).send(toResponse(result));
    },
  );

  // `lists.clients_and_projects`. Changes only the fields sent; 404 for a project, or a new client,
  // the actor cannot see.
  app.patch(
    '/projects/:id',
    {
      schema: {
        params: idParams,
        body: updateProjectBody,
        response: {
          200: projectResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateProject, {
        id: request.params.id,
        changes: request.body,
      });
      return toResponse(result);
    },
  );
};
