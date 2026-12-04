// Running a custom report: whether this server can, the run itself on the reporting role's
// connection (@rr/db custom-report-runner.ts), and its line in the run log. A refusal by the
// database is logged too, then given to the person as the database's own words.
import { companies, type CustomReportParameter, type CustomReportRunner, type Db } from '@rr/db';
import {
  AppError,
  type Actor,
  type CustomReportAvailability,
  type CustomReportResult,
  type ReportQueryFailedDetails,
} from '@rr/shared';
import { count } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { recordCustomReportRun } from '../commands/custom-reports.js';

/**
 * Whether this server can run custom reports. The report views are not separated by company: the
 * reporting role reads every company's rows. So an installation with more than one company runs
 * none, rather than show one company another's data (docs/reports.md).
 */
export async function customReportAvailability(
  db: Db,
  runner: CustomReportRunner | null,
): Promise<CustomReportAvailability> {
  if (runner === null) return 'not_configured';
  const [row] = await db.select({ companies: count() }).from(companies);
  if ((row?.companies ?? 0) > 1) return 'several_companies';
  return 'ready';
}

/** The runner, when this server can run custom reports; otherwise `custom_reports_unavailable`. */
export async function readyRunner(
  db: Db,
  runner: CustomReportRunner | null,
): Promise<CustomReportRunner> {
  const availability = await customReportAvailability(db, runner);
  if (availability !== 'ready' || runner === null)
    throw new AppError('custom_reports_unavailable', 409, { reason: availability });
  return runner;
}

export type CustomReportRunRequest = {
  /** The SQL as saved or tested: what the run log keeps. */
  sql: string;
  /**
   * What actually runs, when the filter screen rewrote the SQL with parameters
   * (custom-report-binding.ts); `sql` as written otherwise.
   */
  bound?: { sql: string; params: CustomReportParameter[] };
  rowLimit: number;
  /** The saved report this is a run of, or null for a Testar of SQL not saved. */
  reportId: string | null;
};

/**
 * The database's refusal for the person. A rewritten SQL is not the text they wrote, so a position
 * in it would point at the wrong character: it is left out.
 */
function failureFor(failure: ReportQueryFailedDetails, wasRewritten: boolean) {
  if (!wasRewritten) return failure;
  const { position: _position, ...rest } = failure;
  return rest;
}

/**
 * Runs the SQL and logs the run. Returns the rows; throws `report_query_failed` with the
 * database's message when PostgreSQL refused the SQL or stopped it at the time limit.
 */
export async function runCustomReport(
  deps: { db: Db; runner: CustomReportRunner | null; actor: Actor; now: () => Date },
  request: CustomReportRunRequest,
): Promise<CustomReportResult> {
  const runner = await readyRunner(deps.db, deps.runner);
  const toRun = request.bound ?? { sql: request.sql, params: [] };
  const run = await runner.run(toRun.sql, request.rowLimit, toRun.params);
  const facts =
    run.outcome === 'succeeded'
      ? {
          outcome: run.outcome,
          rowCount: run.result.rowCount,
          isTruncated: run.result.isTruncated,
          durationMilliseconds: run.result.durationMilliseconds,
        }
      : {
          outcome: run.outcome,
          rowCount: 0,
          isTruncated: false,
          durationMilliseconds: run.durationMilliseconds,
        };
  await executeCommand(deps.db, { actor: deps.actor, now: deps.now() }, recordCustomReportRun, {
    reportId: request.reportId,
    sql: request.sql,
    ...facts,
  });
  if (run.outcome !== 'succeeded') {
    const wasRewritten = toRun.sql !== request.sql;
    throw new AppError('report_query_failed', 422, failureFor(run.failure, wasRewritten));
  }
  return run.result;
}
