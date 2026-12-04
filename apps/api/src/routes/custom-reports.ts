// Relatórios › Personalizados (docs/reports.md): saved SQL reports, Testar, Executar and their
// downloads. Only people with `reports.custom` reach any of it; for everyone else every route is a
// 404, as if the feature did not exist (visibility.ts). The SQL runs as the reporting role from
// REPORT_READER_DATABASE_URL, never as the app's user (@rr/db custom-report-runner.ts).
import {
  canSeeCustomReport,
  canSeeCustomReports,
  companies,
  createCustomReportRunner,
  customReports,
  users,
  type CustomReportRunner,
  type Db,
} from '@rr/db';
import {
  AppError,
  CUSTOM_REPORT_ROW_LIMIT,
  CUSTOM_REPORT_TEST_ROW_LIMIT,
  CUSTOM_REPORT_TIMEOUT_SECONDS,
  createCustomReportBody,
  customReportExportBody,
  customReportFiltersResponse,
  customReportListResponse,
  customReportResponse,
  customReportResult,
  customReportRunBody,
  customReportViewsResponse,
  idParams,
  testCustomReportBody,
  updateCustomReportBody,
  type Actor,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  createCustomReport,
  deleteCustomReport,
  updateCustomReport,
} from '../commands/custom-reports.js';
import { errorResponse } from '../http/errors.js';
import { bindSavedReport } from '../reports/custom-report-binding.js';
import { customReportFilterScreen } from '../reports/custom-report-filter-options.js';
import { readCustomReportSql } from '../reports/custom-report-sql.js';
import {
  CUSTOM_REPORT_CONTENT_TYPES,
  customReportCsv,
  customReportFilename,
  customReportXlsx,
} from '../reports/custom-report-export.js';
import {
  customReportAvailability,
  readyRunner,
  runCustomReport,
} from '../reports/custom-report-runs.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
};

export type CustomReportRouteOptions = RouteDeps & {
  /** How long one run may take; 30 s unless a test asks for less. */
  customReportTimeoutMilliseconds?: number;
};

const author = alias(users, 'author');
const editor = alias(users, 'editor');

/** Saved reports of the company, with who wrote and last changed them; one when `id` is given. */
async function savedReports(db: Db, companyId: string, id?: string) {
  const rows = await db
    .select({
      id: customReports.id,
      name: customReports.name,
      description: customReports.description,
      sql: customReports.sqlText,
      createdBy: { id: author.id, name: author.name },
      updatedBy: { id: editor.id, name: editor.name },
      createdAt: customReports.createdAt,
      updatedAt: customReports.updatedAt,
    })
    .from(customReports)
    .innerJoin(author, eq(author.id, customReports.createdBy))
    .innerJoin(editor, eq(editor.id, customReports.updatedBy))
    .where(and(eq(customReports.companyId, companyId), id ? eq(customReports.id, id) : undefined))
    .orderBy(asc(customReports.name), asc(customReports.id));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

async function savedReport(db: Db, actor: Actor, id: string) {
  if (!(await canSeeCustomReport(db, actor, id))) throw new AppError('not_found', 404);
  const [report] = await savedReports(db, actor.companyId, id);
  if (!report) throw new AppError('not_found', 404);
  return report;
}

/** Today in the company's time zone, `YYYY-MM-DD`, for the download's name. */
async function companyToday(db: Db, companyId: string, now: Date): Promise<string> {
  const [company] = await db
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, companyId));
  return new Intl.DateTimeFormat('en-CA', { timeZone: company?.timezone || 'UTC' }).format(now);
}

export const customReportRoutes: FastifyPluginAsyncZod<CustomReportRouteOptions> = async (
  app,
  { db, config, now, customReportTimeoutMilliseconds },
) => {
  const runner: CustomReportRunner | null = config.reportReaderDatabaseUrl
    ? createCustomReportRunner({
        databaseUrl: config.reportReaderDatabaseUrl,
        timeoutMilliseconds:
          customReportTimeoutMilliseconds ?? CUSTOM_REPORT_TIMEOUT_SECONDS * 1000,
      })
    : null;
  app.addHook('onClose', async () => runner?.close());
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!(await canSeeCustomReports(db, actor))) throw new AppError('not_found', 404);
  });
  const context = (actor: Actor) => ({ db, runner, actor, now });

  /** The runner, when this server can run custom reports now; null otherwise. */
  async function runnerIfReady(): Promise<CustomReportRunner | null> {
    const availability = await customReportAvailability(db, runner);
    return availability === 'ready' ? runner : null;
  }

  app.get(
    '/reports/custom',
    { schema: { response: { 200: customReportListResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      const items = await savedReports(db, actor.companyId);
      return {
        availability: await customReportAvailability(db, runner),
        items: items.map(({ sql: _sql, ...summary }) => summary),
      };
    },
  );
  app.get(
    '/reports/custom/views',
    { schema: { response: { 200: customReportViewsResponse, ...errors } } },
    async () => ({ views: await (await readyRunner(db, runner)).readableViews() }),
  );
  app.post(
    '/reports/custom',
    {
      schema: { body: createCustomReportBody, response: { 201: customReportResponse, ...errors } },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createCustomReport,
        request.body,
      );
      return reply.code(201).send(await savedReport(db, actor, result.id));
    },
  );
  app.post(
    '/reports/custom/test',
    { schema: { body: testCustomReportBody, response: { 200: customReportResult, ...errors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      await readCustomReportSql(request.body.sql);
      reply.header('cache-control', 'private, no-store');
      return runCustomReport(context(actor), {
        sql: request.body.sql,
        rowLimit: CUSTOM_REPORT_TEST_ROW_LIMIT,
        reportId: null,
      });
    },
  );
  app.get(
    '/reports/custom/:id',
    { schema: { params: idParams, response: { 200: customReportResponse, ...errors } } },
    async (request) => savedReport(db, requireActor(request), request.params.id),
  );
  app.get(
    '/reports/custom/:id/filters',
    { schema: { params: idParams, response: { 200: customReportFiltersResponse, ...errors } } },
    async (request) => {
      const report = await savedReport(db, requireActor(request), request.params.id);
      const query = await readCustomReportSql(report.sql);
      try {
        return await customReportFilterScreen(query, await runnerIfReady());
      } catch (error) {
        // The reporting role did not connect: the filters still show, typed, without choices.
        if (error instanceof AppError && error.code === 'custom_reports_unavailable') {
          return customReportFilterScreen(query, null);
        }
        throw error;
      }
    },
  );
  app.patch(
    '/reports/custom/:id',
    {
      schema: {
        params: idParams,
        body: updateCustomReportBody,
        response: { 200: customReportResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, updateCustomReport, {
        id: request.params.id,
        changes: request.body,
      });
      return savedReport(db, actor, request.params.id);
    },
  );
  app.delete(
    '/reports/custom/:id',
    { schema: { params: idParams, response: { 204: z.null(), ...errors } } },
    async (request, reply) => {
      await executeCommand(db, { actor: requireActor(request), now: now() }, deleteCustomReport, {
        id: request.params.id,
      });
      return reply.code(204).send(null);
    },
  );
  app.post(
    '/reports/custom/:id/run',
    {
      schema: {
        params: idParams,
        body: customReportRunBody,
        response: { 200: customReportResult, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const report = await savedReport(db, actor, request.params.id);
      const bound = await bindSavedReport(report.sql, request.body?.filters ?? {});
      reply.header('cache-control', 'private, no-store');
      return runCustomReport(context(actor), {
        sql: report.sql,
        bound,
        rowLimit: CUSTOM_REPORT_ROW_LIMIT,
        reportId: report.id,
      });
    },
  );
  app.post(
    '/reports/custom/:id/export',
    {
      schema: {
        params: idParams,
        body: customReportExportBody,
        response: { 200: z.any().describe('XLSX or CSV file bytes'), ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const report = await savedReport(db, actor, request.params.id);
      const bound = await bindSavedReport(report.sql, request.body.filters);
      // The download is a run of its own, with the same filters and row cap as the screen.
      const result = await runCustomReport(context(actor), {
        sql: report.sql,
        bound,
        rowLimit: CUSTOM_REPORT_ROW_LIMIT,
        reportId: report.id,
      });
      const { format } = request.body;
      const bytes =
        format === 'xlsx' ? await customReportXlsx(report.name, result) : customReportCsv(result);
      const day = await companyToday(db, actor.companyId, now());
      return reply
        .header(
          'content-disposition',
          `attachment; filename="${customReportFilename(report.name, day, format)}"`,
        )
        .header('cache-control', 'private, no-store')
        .type(CUSTOM_REPORT_CONTENT_TYPES[format])
        .send(bytes);
    },
  );
};
