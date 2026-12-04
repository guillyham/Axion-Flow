// Relatórios › Personalizados (docs/reports.md): saving, changing and deleting a custom report,
// and the log of its runs. Each writes its event, so the history keeps every SQL ever saved, who
// saved it, and who ran what. Running the SQL itself happens outside any command (reports/
// custom-report-runs.ts), on the reporting role's own connection.
import { canSeeCustomReport, canSeeCustomReports, customReportRuns, customReports } from '@rr/db';
import type { Tx } from '@rr/db';
import {
  AppError,
  createCustomReportBody,
  customReportRunOutcomes,
  idInput,
  newId,
  updateCustomReportBody,
  type Actor,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { readCustomReportSql } from '../reports/custom-report-sql.js';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan } from './permissions.js';

/** Who may use custom reports may see them all; for anyone else they do not exist (404). */
async function assertMayUseCustomReports(tx: Tx, actor: Actor): Promise<void> {
  if (!(await canSeeCustomReports(tx, actor))) throw new AppError('not_found', 404);
  await assertCan(tx, actor, 'reports.custom');
}

/** The saved report, locked for the change; 404 when the actor cannot see it. */
async function lockedReport(tx: Tx, actor: Actor, id: string) {
  if (!(await canSeeCustomReport(tx, actor, id))) throw new AppError('not_found', 404);
  await assertCan(tx, actor, 'reports.custom');
  const [report] = await tx
    .select()
    .from(customReports)
    .where(eq(customReports.id, id))
    .for('update');
  if (!report) throw new AppError('not_found', 404);
  return report;
}

/** A saved report as its events carry it (events.ts, `customReportFields`). */
function eventFields(report: { name: string; description: string; sqlText: string }) {
  return { name: report.name, description: report.description, sql: report.sqlText };
}

function personOf(actor: Actor): string {
  if (actor.userId === null) throw new AppError('forbidden', 403);
  return actor.userId;
}

export const createCustomReport = defineCommand({
  name: 'customReports.create',
  input: createCustomReportBody,
  async run(tx, ctx, input, io) {
    await assertMayUseCustomReports(tx, ctx.actor);
    // Only one SELECT is saved: the filter screen and the runs read it (custom-report-sql.ts).
    await readCustomReportSql(input.sql);
    const author = personOf(ctx.actor);
    const report = {
      id: newId(),
      companyId: ctx.actor.companyId,
      name: input.name,
      description: input.description,
      sqlText: input.sql,
      createdBy: author,
      updatedBy: author,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(customReports).values(report);
    io.emit({
      type: 'custom_report.created',
      entityType: 'custom_report',
      entityId: report.id,
      payload: { after: eventFields(report) },
    });
    return report;
  },
});

export const updateCustomReport = defineCommand({
  name: 'customReports.update',
  input: z.strictObject({ id: idInput, changes: updateCustomReportBody }),
  async run(tx, ctx, input, io) {
    const before = await lockedReport(tx, ctx.actor, input.id);
    const { sql, ...otherChanges } = input.changes;
    if (sql !== undefined) await readCustomReportSql(sql);
    const changes = changedFields(eventFields(before), { ...otherChanges, sql });
    if (!changes.changed) return before;
    const after = {
      ...before,
      name: changes.after.name ?? before.name,
      description: changes.after.description ?? before.description,
      sqlText: changes.after.sql ?? before.sqlText,
      updatedBy: personOf(ctx.actor),
      updatedAt: ctx.now,
    };
    await tx
      .update(customReports)
      .set({
        name: after.name,
        description: after.description,
        sqlText: after.sqlText,
        updatedBy: after.updatedBy,
        updatedAt: after.updatedAt,
      })
      .where(eq(customReports.id, before.id));
    io.emit({
      type: 'custom_report.updated',
      entityType: 'custom_report',
      entityId: before.id,
      payload: { before: changes.before, after: changes.after },
    });
    return after;
  },
});

export const deleteCustomReport = defineCommand({
  name: 'customReports.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const report = await lockedReport(tx, ctx.actor, input.id);
    // Its runs stay in the log, with the report's name as it was (report_id becomes null).
    await tx.delete(customReports).where(eq(customReports.id, report.id));
    io.emit({
      type: 'custom_report.deleted',
      entityType: 'custom_report',
      entityId: report.id,
      payload: { before: eventFields(report) },
    });
  },
});

/** One run's facts, as reports/custom-report-runs.ts measured them. Never its rows. */
export const recordCustomReportRun = defineCommand({
  name: 'customReports.recordRun',
  input: z.strictObject({
    /** The saved report that ran, or null for a Testar of SQL not saved. */
    reportId: idInput.nullable(),
    sql: z.string().min(1),
    outcome: z.enum(customReportRunOutcomes),
    rowCount: z.number().int().min(0),
    isTruncated: z.boolean(),
    durationMilliseconds: z.number().int().min(0),
  }),
  async run(tx, ctx, input, io) {
    let reportName: string | null = null;
    if (input.reportId === null) {
      await assertMayUseCustomReports(tx, ctx.actor);
    } else {
      // Shared, not for update: a run does not change the report, and runs may overlap.
      if (!(await canSeeCustomReport(tx, ctx.actor, input.reportId)))
        throw new AppError('not_found', 404);
      await assertCan(tx, ctx.actor, 'reports.custom');
      const [report] = await tx
        .select({ name: customReports.name })
        .from(customReports)
        .where(eq(customReports.id, input.reportId))
        .for('share');
      if (!report) throw new AppError('not_found', 404);
      reportName = report.name;
    }
    const run = {
      id: newId(),
      companyId: ctx.actor.companyId,
      reportId: input.reportId,
      reportName,
      sqlText: input.sql,
      isTest: input.reportId === null,
      ranBy: personOf(ctx.actor),
      ranAt: ctx.now,
      outcome: input.outcome,
      rowCount: input.rowCount,
      isTruncated: input.isTruncated,
      durationMilliseconds: input.durationMilliseconds,
    };
    await tx.insert(customReportRuns).values(run);
    io.emit({
      type: 'custom_report_run.recorded',
      entityType: 'custom_report_run',
      entityId: run.id,
      payload: {
        reportId: run.reportId,
        isTest: run.isTest,
        outcome: run.outcome,
        rowCount: run.rowCount,
        isTruncated: run.isTruncated,
        durationMilliseconds: run.durationMilliseconds,
      },
    });
    return run;
  },
});
