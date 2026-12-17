// Read-only company reports. Every format shares authorization, calendar filters and source rows.
import {
  hoursReportResponse,
  reportExportBody,
  reportFilters,
  reportOptionsResponse,
  timesheetExportBody,
  timesheetQueryBody,
  timesheetReportResponse,
} from '@rr/shared';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { assertCan } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';
import { exportHoursPdf } from '../reports/export-hours-pdf.js';
import { exportHoursXlsx } from '../reports/export-hours-xlsx.js';
import { exportTimesheetPdf } from '../reports/export-pdf.js';
import { exportTimesheetXlsx } from '../reports/export-xlsx.js';
import { hoursReport } from '../reports/hours-report.js';
import { reportOptions, withGroupingLabel, withPeriodLabel } from '../reports/options.js';
import { reportHoursData } from '../reports/hours-data.js';
import { reportTimeData } from '../reports/time-data.js';
import { reportTaskGroupsData, reportTimesheetData } from '../reports/timesheet-data.js';
import { timesheetReport } from '../reports/timesheet-report.js';

const errors = { 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse };

export const reportRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  app.addHook('preValidation', async (request) => {
    await assertCan(db, requireActor(request), 'reports.company');
  });
  app.get(
    '/reports/options',
    { schema: { response: { 200: reportOptionsResponse, ...errors } } },
    async (request) => reportOptions(db, requireActor(request), now()),
  );
  app.post(
    '/reports/hours',
    { schema: { body: reportFilters, response: { 200: hoursReportResponse, ...errors } } },
    async (request) =>
      hoursReport(await reportHoursData(db, requireActor(request), request.body, now())),
  );
  app.post(
    '/reports/timesheet',
    { schema: { body: timesheetQueryBody, response: { 200: timesheetReportResponse, ...errors } } },
    async (request, reply) => {
      const { page, justificationPage, groupTasks, ...filters } = request.body;
      const actor = requireActor(request);
      const data = await reportTimesheetData(db, actor, filters, now(), page, groupTasks);
      const filterLabels = withGroupingLabel(data.filterLabels, groupTasks);
      reply.header('cache-control', 'private, no-store');
      return timesheetReport({ ...data, filterLabels }, justificationPage);
    },
  );
  app.post(
    '/reports/timesheet/export',
    {
      schema: {
        body: timesheetExportBody,
        response: { 200: z.any().describe('PDF or XLSX file bytes'), ...errors },
      },
    },
    async (request, reply) => {
      const { format, period, groupTasks, formatHours, ...filters } = request.body;
      const readData = groupTasks ? reportTaskGroupsData : reportTimeData;
      const timeData = await readData(db, requireActor(request), filters, now());
      const filterLabels = withGroupingLabel(timeData.filterLabels, groupTasks);
      const data = { ...timeData, filterLabels: withPeriodLabel(filterLabels, period) };
      const bytes =
        format === 'pdf'
          ? await exportTimesheetPdf(data, { formatHours })
          : await exportTimesheetXlsx(data);
      return sendDownload(
        reply,
        `timesheet-por-cliente-${filters.from}-${filters.to}`,
        format,
        bytes,
      );
    },
  );
  app.post(
    '/reports/hours/export',
    {
      schema: {
        body: reportExportBody,
        response: { 200: z.any().describe('PDF or XLSX file bytes'), ...errors },
      },
    },
    async (request, reply) => {
      const { format, period, ...filters } = request.body;
      const data = await reportHoursData(db, requireActor(request), filters, now());
      // The screen leaves out "Todos os quadros"; the export lists every filter, as Runrun.it's does.
      const report = {
        ...hoursReport(data),
        filterLabels: withPeriodLabel(data.filterLabels, period),
      };
      const bytes = format === 'pdf' ? await exportHoursPdf(report) : await exportHoursXlsx(report);
      return sendDownload(reply, `horas-por-projeto-${filters.from}-${filters.to}`, format, bytes);
    },
  );
};

/** A private attachment download of `bytes`, saved as `name` with the format's extension. */
function sendDownload(reply: FastifyReply, name: string, format: 'pdf' | 'xlsx', bytes: Buffer) {
  return reply
    .header('content-disposition', `attachment; filename="${name}.${format}"`)
    .header('cache-control', 'private, no-store')
    .type(
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    .send(bytes);
}
