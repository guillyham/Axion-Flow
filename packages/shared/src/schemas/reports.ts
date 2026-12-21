// Company time reports: inclusive calendar dates in the company's time zone.
import { z } from 'zod';
import { idInput } from './common.js';

export const reportFilters = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    clientId: idInput.optional(),
    projectId: idInput.optional(),
    boardId: idInput.optional(),
    teamId: idInput.optional(),
    userId: idInput.optional(),
    tagIds: z.array(idInput).max(100).default([]),
  })
  .refine((value) => value.from <= value.to, { path: ['to'], message: 'End must follow start' })
  .refine((value) => Date.parse(value.to) - Date.parse(value.from) <= 3660 * 86_400_000, {
    path: ['to'],
    message: 'Period cannot exceed ten years',
  });
/** The period choices of the report form; the export cover names the one chosen. */
export const reportPeriod = z.enum([
  'today',
  'yesterday',
  'last7',
  'last30',
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'lastMonth',
  'custom',
]);
export type ReportPeriod = z.infer<typeof reportPeriod>;
export const reportExportBody = reportFilters.safeExtend({
  format: z.enum(['xlsx', 'pdf']),
  period: reportPeriod.optional(),
});
/** "Agrupar tarefas" of the timesheet: one line per task with its hours summed. */
const groupTasks = z.boolean().default(false);
export const timesheetExportBody = reportExportBody.safeExtend({
  groupTasks,
  /** "Formatar coluna: Total de horas?": the PDF's lines as 2h 14m 50s. Excel keeps numbers. */
  formatHours: z.boolean().default(false),
});
export type ReportFilters = z.infer<typeof reportFilters>;
/** The timesheet's filters: the reports' own and "Agrupar tarefas". */
export type TimesheetFilters = ReportFilters & { groupTasks: boolean };
/** What a timesheet file is asked for with: the filters and how its hours are written. */
export type TimesheetExportChoices = TimesheetFilters & { formatHours: boolean };

const choice = z.object({ id: z.string(), name: z.string() });
export const reportOptionsResponse = z.object({
  today: z.iso.date(),
  timezone: z.string(),
  clients: z.array(choice),
  projects: z.array(choice.extend({ clientId: z.string() })),
  boards: z.array(choice),
  teams: z.array(choice),
  /** Each person with the teams they are in (of `teams`), so the form's Usuário keeps to an Equipe. */
  users: z.array(choice.extend({ teamIds: z.array(z.string()) })),
  tags: z.array(choice),
});
export type ReportOptions = z.infer<typeof reportOptionsResponse>;

const amount = choice.extend({ seconds: z.number() });
const clientHours = amount.extend({ projects: z.array(amount) });
export const hoursReportResponse = z.object({
  companyName: z.string(),
  timezone: z.string(),
  generatedAt: z.iso.datetime(),
  from: z.iso.date(),
  to: z.iso.date(),
  filterLabels: z.array(z.string()),
  totalSeconds: z.number(),
  clients: z.array(amount),
  people: z.array(
    amount.extend({
      photoUrl: z.string().nullable(),
      usefulSeconds: z.number(),
      /** Workdays of the period, up to the report's day, the person had off (Férias). */
      timeOffDays: z.number().int(),
      clients: z.array(clientHours),
    }),
  ),
});
export type HoursReport = z.infer<typeof hoursReportResponse>;

export const timesheetQueryBody = reportFilters.safeExtend({
  groupTasks,
  page: z.number().int().min(1).max(1_000_000).default(1),
  justificationPage: z.number().int().min(1).max(1_000_000).default(1),
});
const reportCell = z.union([z.string(), z.number(), z.null()]);
export const timesheetReportResponse = z.object({
  companyName: z.string(),
  timezone: z.string(),
  generatedAt: z.iso.datetime(),
  from: z.iso.date(),
  to: z.iso.date(),
  filterLabels: z.array(z.string()),
  totalSeconds: z.number(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalRows: z.number().int().nonnegative(),
  columns: z.array(z.string()).length(18),
  rows: z.array(z.array(reportCell).length(18)).max(50),
  justificationColumns: z.array(z.string()).length(5),
  justificationPage: z.number().int().positive(),
  totalJustifications: z.number().int().nonnegative(),
  justifications: z.array(z.array(reportCell).length(5)).max(50),
});
export type TimesheetReport = z.infer<typeof timesheetReportResponse>;
