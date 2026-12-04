// Reads a custom report's SQL with PostgreSQL's own parser (libpg-query: the server's parser built
// as WebAssembly, so no native build) before it is saved, tested or run (docs/reports.md,
// "Personalizados"). Only one plain query goes on: the filter screen is made from its parse tree
// (custom-report-filters.ts), and the run rewrites that tree (custom-report-binding.ts).
//
// This is a clear early answer for the person writing the SQL, not the safety boundary: the
// reporting role, the READ ONLY transaction and the cursor (@rr/db custom-report-runner.ts) still
// hold on their own.
import type { Node, ParseResult, SelectStmt } from '@pgsql/types';
import { AppError, type CustomReportSqlRefusal, type ReportQueryFailedDetails } from '@rr/shared';
import { hasSqlDetails, parse } from 'libpg-query';

export type CustomReportQuery = {
  /** The SQL as written, comments included. */
  text: string;
  tree: ParseResult;
  /** The main query: the one whose WHERE makes the filters. */
  select: SelectStmt;
};

/** Statements inside a query that change data: a WITH part may hold one. */
const WRITING_STATEMENTS = new Set(['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt']);

function refused(reason: CustomReportSqlRefusal): AppError {
  return new AppError('custom_report_sql_refused', 422, { reason });
}

/** Calls `visit` with every key and value anywhere in the parse tree. */
function walk(value: unknown, visit: (key: string, child: unknown) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    visit(key, child);
    walk(child, visit);
  }
}

/** Why the query is refused, or null when it only reads. */
function refusalOf(tree: ParseResult): CustomReportSqlRefusal | null {
  let writesData = false;
  let hasParameters = false;
  walk(tree, (key, child) => {
    if (WRITING_STATEMENTS.has(key)) writesData = true;
    if (key === 'intoClause' || (key === 'lockingClause' && Array.isArray(child))) {
      writesData = true;
    }
    if (key === 'ParamRef') hasParameters = true;
  });
  if (writesData) return 'writes_data';
  if (hasParameters) return 'has_parameters';
  return null;
}

/** The parse tree, or the parser's own message and the character (from 1) it points at. */
async function parseTree(sql: string): Promise<ParseResult> {
  try {
    return (await parse(sql)) as ParseResult;
  } catch (error) {
    if (!hasSqlDetails(error)) throw error;
    const details: ReportQueryFailedDetails = {
      message: error.sqlDetails.message,
      sqlState: '42601',
      // The parser counts from 0; PostgreSQL's error positions, which the screen shows, from 1.
      position: error.sqlDetails.cursorPosition + 1,
    };
    throw new AppError('report_query_failed', 422, details);
  }
}

/** The SelectStmt of a parse tree of one statement, if that is what it holds. */
export function mainSelect(tree: ParseResult): SelectStmt | null {
  const statements = tree.stmts ?? [];
  if (statements.length !== 1) return null;
  const statement = statements[0]!.stmt as Node | undefined;
  if (!statement || !('SelectStmt' in statement)) return null;
  return statement.SelectStmt;
}

/**
 * Parses the SQL and checks it is one query that only reads. Throws `report_query_failed` (a
 * syntax error) or `custom_report_sql_refused` with the reason.
 */
export async function readCustomReportSql(sql: string): Promise<CustomReportQuery> {
  const tree = await parseTree(sql);
  const select = mainSelect(tree);
  if (select === null) throw refused('not_one_select');
  const refusal = refusalOf(tree);
  if (refusal !== null) throw refused(refusal);
  return { text: sql, tree, select };
}
