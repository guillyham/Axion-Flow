// The filter screen of a saved custom report (docs/reports.md, "Filtros"): the filters its WHERE
// makes (custom-report-filters.ts), with the values a choice filter can take. Those come from the
// column's view, read as the reporting role like the report itself, at most
// CUSTOM_REPORT_FILTER_OPTIONS_MAX of them; past that, or when the view is not known, the value is
// typed instead. While this server cannot run custom reports, the screen still shows the filters,
// without choices.
import type { CustomReportRunner } from '@rr/db';
import {
  CUSTOM_REPORT_FILTER_OPTIONS_MAX,
  type CustomReportFilter,
  type CustomReportFilters,
} from '@rr/shared';
import {
  planCustomReportFilters,
  type FilterSource,
  type ViewColumnTypes,
} from './custom-report-filters.js';
import type { CustomReportQuery } from './custom-report-sql.js';

/** A name as a quoted SQL identifier. The names come from information_schema, not from people. */
function quotedIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function viewColumnTypes(runner: CustomReportRunner): Promise<ViewColumnTypes> {
  const views = await runner.readableViews();
  return new Map(
    views.map((view) => [
      view.name,
      new Map(view.columns.map((column) => [column.name, column.type])),
    ]),
  );
}

/** The column's distinct values, or null when there are too many to choose from or none load. */
async function distinctValues(
  runner: CustomReportRunner,
  source: FilterSource,
): Promise<string[] | null> {
  const column = quotedIdentifier(source.column);
  const sql = `SELECT DISTINCT ${column}::text FROM ${quotedIdentifier(source.view)}
WHERE ${column} IS NOT NULL ORDER BY 1`;
  const run = await runner.run(sql, CUSTOM_REPORT_FILTER_OPTIONS_MAX);
  if (run.outcome !== 'succeeded' || run.result.isTruncated) return null;
  return run.result.rows.map((row) => String(row[0]));
}

/**
 * The report's filters and fixed conditions. `runner` is null while this server cannot run custom
 * reports (customReportAvailability); the filters are then typed, without choices.
 */
export async function customReportFilterScreen(
  query: CustomReportQuery,
  runner: CustomReportRunner | null,
): Promise<CustomReportFilters> {
  const views = runner ? await viewColumnTypes(runner) : null;
  const plan = planCustomReportFilters(query, views);
  const filters: CustomReportFilter[] = [];
  for (const filter of plan.filters) {
    const { definition, source } = filter;
    const listsChoices = definition.kind === 'choice' || definition.kind === 'multiple';
    if (!listsChoices || runner === null || source === null) {
      filters.push(definition);
      continue;
    }
    filters.push({ ...definition, options: await distinctValues(runner, source) });
  }
  return { filters, fixedConditions: plan.fixedConditions };
}
