// Runs a custom report with the filter screen's values (docs/reports.md, "Filtros"). Each
// filter's conditions are written again in the parse tree with bind parameters ($1, $2…) in place
// of the SQL's own values, and the tree is turned back into SQL text by the deparser. The values
// travel apart, as parameters: they never become SQL text. A filter left empty drops its
// condition; a filter not sent keeps the SQL's own values.
import type { A_Expr_Kind, Node, ParseResult, TypeName } from '@pgsql/types';
import type { CustomReportParameter } from '@rr/db';
import { AppError, type CustomReportFilterValue, type CustomReportFilterValues } from '@rr/shared';
import { deparseSync } from 'pgsql-deparser';
import {
  planCustomReportFilters,
  type FilterPlan,
  type PlannedFilter,
} from './custom-report-filters.js';
import { mainSelect, readCustomReportSql, type CustomReportQuery } from './custom-report-sql.js';

export type BoundReport = { sql: string; params: CustomReportParameter[] };

/** The parameters of one run, numbered as they are added. */
class Parameters {
  readonly values: CustomReportParameter[] = [];

  /** `$n` for the value, cast as the SQL cast its own value (`DATE '…'` → `$n::date`). */
  slot(value: CustomReportParameter, cast?: TypeName): Node {
    this.values.push(value);
    const parameter: Node = { ParamRef: { number: this.values.length } };
    return cast ? { TypeCast: { arg: parameter, typeName: cast } } : parameter;
  }
}

function invalid(filterId: string): AppError {
  return new AppError('validation', 400, { filter: filterId });
}

function condition(kind: A_Expr_Kind, operator: string, column: Node, value: Node): Node {
  return {
    A_Expr: {
      kind,
      name: [{ String: { sval: operator } }],
      lexpr: structuredClone(column),
      rexpr: value,
    },
  };
}

function isEmpty(value: string | null | undefined): value is null | undefined | '' {
  return value === null || value === undefined || value === '';
}

function rangeConditions(
  filter: PlannedFilter,
  value: CustomReportFilterValue,
  parameters: Parameters,
): Node[] {
  if (filter.shape.kind !== 'range') throw new Error('not a range');
  if (value !== null && (typeof value !== 'object' || Array.isArray(value))) {
    throw invalid(filter.definition.id);
  }
  const { lower, upper } = filter.shape;
  const from = value?.from;
  const to = value?.to;
  const conditions: Node[] = [];
  if (!isEmpty(from)) {
    const slot = parameters.slot(from, lower?.cast);
    conditions.push(condition('AEXPR_OP', lower?.operator ?? '>=', filter.column, slot));
  }
  if (!isEmpty(to)) {
    const slot = parameters.slot(to, upper?.cast);
    conditions.push(condition('AEXPR_OP', upper?.operator ?? '<=', filter.column, slot));
  }
  return conditions;
}

/** The conditions a filter becomes with this value: none when it is empty. */
function filterConditions(
  filter: PlannedFilter,
  value: CustomReportFilterValue,
  parameters: Parameters,
): Node[] {
  const { shape } = filter;
  if (shape.kind === 'range') return rangeConditions(filter, value, parameters);
  if (shape.kind === 'multiple') {
    if (value !== null && !Array.isArray(value)) throw invalid(filter.definition.id);
    if (value === null || value.length === 0) return [];
    // `col = ANY($n)` with the list as one parameter: PostgreSQL reads it as an array of the
    // column's type.
    return [condition('AEXPR_OP_ANY', '=', filter.column, parameters.slot(value))];
  }
  if (value !== null && typeof value !== 'string') throw invalid(filter.definition.id);
  if (isEmpty(value)) return [];
  if (shape.kind === 'choice') {
    return [condition('AEXPR_OP', '=', filter.column, parameters.slot(value, shape.cast))];
  }
  const kind = shape.operator === 'like' ? 'AEXPR_LIKE' : 'AEXPR_ILIKE';
  const operator = shape.operator === 'like' ? '~~' : '~~*';
  return [condition(kind, operator, filter.column, parameters.slot(value))];
}

/** The WHERE made of these conditions: none, the one, or all of them joined by AND. */
function whereOf(conditions: Node[]): Node | undefined {
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1) return conditions[0];
  return { BoolExpr: { boolop: 'AND_EXPR', args: conditions } };
}

function checkFilterIds(plan: FilterPlan, values: CustomReportFilterValues): void {
  const known = new Set(plan.filters.map((filter) => filter.definition.id));
  for (const id of Object.keys(values)) if (!known.has(id)) throw invalid(id);
}

/** The SQL to run and its parameters, for the filter screen's values. */
export function bindCustomReportFilters(
  query: CustomReportQuery,
  plan: FilterPlan,
  values: CustomReportFilterValues,
): BoundReport {
  checkFilterIds(plan, values);
  // Without filters, the SQL runs exactly as written: comments, layout and error positions intact.
  if (plan.filters.length === 0) return { sql: query.text, params: [] };
  const parameters = new Parameters();
  const filterAt = new Map<number, PlannedFilter>();
  for (const filter of plan.filters) filterAt.set(filter.conditionIndexes[0]!, filter);
  const replaced = new Set(plan.filters.flatMap((filter) => filter.conditionIndexes));
  const conditions: Node[] = [];
  plan.conditions.forEach((original, index) => {
    const filter = filterAt.get(index);
    if (filter) {
      const id = filter.definition.id;
      const value = id in values ? values[id]! : filter.definition.defaultValue;
      conditions.push(...filterConditions(filter, value, parameters));
      return;
    }
    if (!replaced.has(index)) conditions.push(structuredClone(original));
  });
  const tree: ParseResult = structuredClone(query.tree);
  const select = mainSelect(tree)!;
  const where = whereOf(conditions);
  if (where) select.whereClause = where;
  else delete select.whereClause;
  const sql = deparseSync(tree, { pretty: false }).replace(/;\s*$/, '');
  return { sql, params: parameters.values };
}

/** A saved report's SQL, ready to run with the filter screen's values. */
export async function bindSavedReport(
  sql: string,
  values: CustomReportFilterValues,
): Promise<BoundReport> {
  const query = await readCustomReportSql(sql);
  // The filters are numbered by where their conditions stand, whatever the views say.
  return bindCustomReportFilters(query, planCustomReportFilters(query, null), values);
}
