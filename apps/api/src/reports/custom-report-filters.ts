// The filter screen of a custom report, made from its SQL (docs/reports.md, "Filtros"). The main
// query's WHERE is read as a list of conditions joined by AND; each condition that compares a
// column with values written in the SQL becomes a filter, those values its default:
//
//   col BETWEEN a AND b, col >= a, col <= b    a range (a >= and a <= on one column are one range)
//   col = value                               a single choice
//   col IN (a, b…)                            a multiple choice
//   col LIKE pattern, col ILIKE pattern       a text
//
// Every other condition stays in the SQL as written and is listed as fixed, so nothing the script
// does is hidden. Running with the screen's values is custom-report-binding.ts.
import type { A_Const, A_Expr, ColumnRef, Node, RangeVar, TypeCast, TypeName } from '@pgsql/types';
import type { CustomReportFilter, CustomReportFilterValueType } from '@rr/shared';
import { deparseSync } from 'pgsql-deparser';
import type { CustomReportQuery } from './custom-report-sql.js';

/** The report views' column types (information_schema `data_type`), by view and column. */
export type ViewColumnTypes = Map<string, Map<string, string>>;

/** The view and column a filter's values come from, to list them as choices. */
export type FilterSource = { view: string; column: string };

/** A value written in the SQL, with the type it was cast to (`DATE '2026-12-01'`), if any. */
type Literal = { value: string; isNumber: boolean; cast: TypeName | undefined };

type BoundOperator = '>=' | '>' | '<=' | '<';
/** One end of a range: the operator to write and the cast to keep. */
type Bound = { operator: BoundOperator; cast: TypeName | undefined; literal: Literal };

/** How the filter's condition is written back with the person's values. */
export type FilterShape =
  | { kind: 'range'; lower: Bound | null; upper: Bound | null; isBetween: boolean }
  | { kind: 'choice'; cast: TypeName | undefined }
  | { kind: 'multiple' }
  | { kind: 'text'; operator: 'like' | 'ilike' };

export type PlannedFilter = {
  /** What the filter screen shows; choices have no options yet (custom-report-filter-options.ts). */
  definition: CustomReportFilter;
  /** The column expression as written (`t.delivered_at`), for the conditions written back. */
  column: Node;
  shape: FilterShape;
  /** Which of the plan's conditions this filter replaces; the first is where it goes. */
  conditionIndexes: number[];
  source: FilterSource | null;
};

export type FilterPlan = {
  /** The main query's WHERE, as the conditions joined by AND at its top. */
  conditions: Node[];
  filters: PlannedFilter[];
  /** The conditions no filter replaces, as SQL text. */
  fixedConditions: string[];
};

/** What one condition is, read on its own; `fixed` stays as written. */
type ReadCondition =
  | { kind: 'fixed' }
  | { kind: 'bound'; column: Node; columnName: string; bound: Bound; side: 'lower' | 'upper' }
  | { kind: 'between'; column: Node; columnName: string; lower: Bound; upper: Bound }
  | { kind: 'choice'; column: Node; columnName: string; literal: Literal }
  | { kind: 'multiple'; column: Node; columnName: string; literals: Literal[] }
  | {
      kind: 'text';
      column: Node;
      columnName: string;
      literal: Literal;
      operator: 'like' | 'ilike';
    };

const LOWER_OPERATORS = new Set(['>=', '>']);
const UPPER_OPERATORS = new Set(['<=', '<']);
const NUMBER_TYPES = new Set([
  'int2',
  'int4',
  'int8',
  'smallint',
  'integer',
  'bigint',
  'numeric',
  'decimal',
  'real',
  'float4',
  'float8',
  'double precision',
]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;

/** A piece of the parse tree as one line of SQL. */
export function sqlText(node: Node): string {
  return deparseSync(node, { pretty: false });
}

/** The main query's WHERE as its AND-ed conditions; none for a query without one or a UNION. */
function topLevelConditions(query: CustomReportQuery): Node[] {
  const where = query.select.whereClause;
  if (!where) return [];
  if ('BoolExpr' in where && where.BoolExpr.boolop === 'AND_EXPR') return where.BoolExpr.args ?? [];
  return [where];
}

/** The plain name of a String node list's last part: `t.delivered_at` → `delivered_at`. */
function lastName(fields: Node[] | undefined): string | null {
  const last = fields?.at(-1);
  if (!last || !('String' in last)) return null;
  return last.String.sval ?? null;
}

/**
 * The column reference inside a condition's left side: the column itself, cast (`col::date`) or
 * collated (`col COLLATE "C"`, which LIKE needs on the views' case- and accent-folding text).
 */
function columnReferenceOf(node: Node | undefined): ColumnRef | null {
  if (!node) return null;
  if ('ColumnRef' in node) return node.ColumnRef;
  if ('TypeCast' in node) return columnReferenceOf(node.TypeCast.arg);
  if ('CollateClause' in node) return columnReferenceOf(node.CollateClause.arg);
  return null;
}

/** The column a condition is about, when its left side is a column. */
function columnOf(node: Node | undefined): { column: Node; columnName: string } | null {
  const reference = columnReferenceOf(node);
  const columnName = lastName(reference?.fields);
  return node && columnName !== null ? { column: node, columnName } : null;
}

function constantText(constant: A_Const): Literal | null {
  if (constant.isnull) return null;
  // The parser leaves out a zero or a false: `ival: {}` is 0.
  if (constant.ival)
    return { value: String(constant.ival.ival ?? 0), isNumber: true, cast: undefined };
  if (constant.fval) return { value: constant.fval.fval ?? '0', isNumber: true, cast: undefined };
  if (constant.sval) return { value: constant.sval.sval ?? '', isNumber: false, cast: undefined };
  if (constant.boolval) {
    return { value: String(constant.boolval.boolval ?? false), isNumber: false, cast: undefined };
  }
  return null;
}

/** A value written in the SQL: a constant, or a constant cast to a type. */
function literalOf(node: Node | undefined): Literal | null {
  if (!node) return null;
  if ('A_Const' in node) return constantText(node.A_Const);
  if (!('TypeCast' in node)) return null;
  const cast: TypeCast = node.TypeCast;
  if (!cast.arg || !('A_Const' in cast.arg)) return null;
  const literal = constantText(cast.arg.A_Const);
  return literal && { ...literal, cast: cast.typeName };
}

function operatorOf(expression: A_Expr): string | null {
  return lastName(expression.name);
}

/** A list of values written in the SQL (`IN (…)`, `BETWEEN … AND …`), or null. */
function literalsOf(node: Node | undefined): Literal[] | null {
  if (!node || !('List' in node)) return null;
  const literals = (node.List.items ?? []).map(literalOf);
  if (literals.some((literal) => literal === null)) return null;
  return literals as Literal[];
}

function bound(operator: BoundOperator, literal: Literal): Bound {
  return { operator, cast: literal.cast, literal };
}

function readCondition(condition: Node): ReadCondition {
  if (!('A_Expr' in condition)) return { kind: 'fixed' };
  const expression = condition.A_Expr;
  const column = columnOf(expression.lexpr);
  if (column === null) return { kind: 'fixed' };
  const operator = operatorOf(expression);
  if (expression.kind === 'AEXPR_BETWEEN') {
    const literals = literalsOf(expression.rexpr);
    if (literals?.length !== 2) return { kind: 'fixed' };
    const [low, high] = literals as [Literal, Literal];
    return { kind: 'between', ...column, lower: bound('>=', low), upper: bound('<=', high) };
  }
  if (expression.kind === 'AEXPR_IN' && operator === '=') {
    const literals = literalsOf(expression.rexpr);
    return literals ? { kind: 'multiple', ...column, literals } : { kind: 'fixed' };
  }
  const literal = literalOf(expression.rexpr);
  if (literal === null) return { kind: 'fixed' };
  if (expression.kind === 'AEXPR_LIKE' && operator === '~~') {
    return { kind: 'text', ...column, literal, operator: 'like' };
  }
  if (expression.kind === 'AEXPR_ILIKE' && operator === '~~*') {
    return { kind: 'text', ...column, literal, operator: 'ilike' };
  }
  if (expression.kind !== 'AEXPR_OP' || operator === null) return { kind: 'fixed' };
  if (operator === '=') return { kind: 'choice', ...column, literal };
  if (LOWER_OPERATORS.has(operator)) {
    return {
      kind: 'bound',
      ...column,
      side: 'lower',
      bound: bound(operator as BoundOperator, literal),
    };
  }
  if (UPPER_OPERATORS.has(operator)) {
    return {
      kind: 'bound',
      ...column,
      side: 'upper',
      bound: bound(operator as BoundOperator, literal),
    };
  }
  return { kind: 'fixed' };
}

/** The views and tables of the main query's FROM, by the name or alias the SQL uses for each. */
function relationsOf(query: CustomReportQuery): Map<string, string> {
  const relations = new Map<string, string>();
  const visit = (node: Node | undefined) => {
    if (!node) return;
    if ('RangeVar' in node) {
      const relation: RangeVar = node.RangeVar;
      if (!relation.relname) return;
      relations.set(relation.alias?.aliasname ?? relation.relname, relation.relname);
      return;
    }
    if ('JoinExpr' in node) {
      visit(node.JoinExpr.larg);
      visit(node.JoinExpr.rarg);
    }
  };
  for (const node of query.select.fromClause ?? []) visit(node);
  return relations;
}

/** Which view a column comes from, when the SQL and the views say so without doubt. */
function sourceOf(
  column: Node,
  columnName: string,
  relations: Map<string, string>,
  views: ViewColumnTypes | null,
): FilterSource | null {
  const fields = columnReferenceOf(column)?.fields ?? [];
  const hasColumn = (view: string) => views === null || views.get(view)?.has(columnName) === true;
  if (fields.length > 1) {
    const qualifier = lastName(fields.slice(0, -1));
    const view = qualifier === null ? undefined : relations.get(qualifier);
    return view !== undefined && hasColumn(view) ? { view, column: columnName } : null;
  }
  const candidates = [...new Set(relations.values())].filter(
    (view) => hasColumn(view) && (views === null || views.has(view)),
  );
  return candidates.length === 1 ? { view: candidates[0]!, column: columnName } : null;
}

function castTypeName(cast: TypeName | undefined): string | null {
  return lastName(cast?.names);
}

function typeOfCast(cast: TypeName | undefined): CustomReportFilterValueType | null {
  const name = castTypeName(cast);
  if (name === null) return null;
  if (name === 'date') return 'date';
  if (name.startsWith('timestamp')) return 'datetime';
  if (NUMBER_TYPES.has(name)) return 'number';
  return null;
}

function typeOfLiterals(literals: Literal[]): CustomReportFilterValueType | null {
  if (literals.every((literal) => literal.isNumber)) return 'number';
  if (literals.some((literal) => DATE_TIME_PATTERN.test(literal.value))) return 'datetime';
  if (literals.every((literal) => DATE_PATTERN.test(literal.value))) return 'date';
  return null;
}

function typeOfColumn(source: FilterSource | null, views: ViewColumnTypes | null) {
  const type = source && views?.get(source.view)?.get(source.column);
  if (!type) return null;
  if (type === 'date') return 'date';
  if (type.startsWith('timestamp')) return 'datetime';
  if (NUMBER_TYPES.has(type)) return 'number';
  return null;
}

/** Which input fits a range: what the SQL casts to, what its values look like, or the column's type. */
function rangeValueType(
  bounds: Bound[],
  source: FilterSource | null,
  views: ViewColumnTypes | null,
): CustomReportFilterValueType {
  for (const { cast } of bounds) {
    const type = typeOfCast(cast);
    if (type !== null) return type;
  }
  return typeOfLiterals(bounds.map((one) => one.literal)) ?? typeOfColumn(source, views) ?? 'text';
}

/** A range being put together from >= and <= conditions on one column. */
type OpenRange = {
  columnText: string;
  column: Node;
  columnName: string;
  lower: Bound | null;
  upper: Bound | null;
  isBetween: boolean;
  conditionIndexes: number[];
};

type Draft =
  | { kind: 'range'; range: OpenRange }
  | {
      kind: 'other';
      read: Exclude<ReadCondition, { kind: 'fixed' | 'bound' | 'between' }>;
      index: number;
    };

/** Groups the conditions into filters in the order they appear, pairing a range's two ends. */
function draftsOf(conditions: Node[]): Draft[] {
  const drafts: Draft[] = [];
  conditions.forEach((condition, index) => {
    const read = readCondition(condition);
    if (read.kind === 'fixed') return;
    if (read.kind === 'between') {
      const range: OpenRange = {
        columnText: sqlText(read.column),
        column: read.column,
        columnName: read.columnName,
        lower: read.lower,
        upper: read.upper,
        isBetween: true,
        conditionIndexes: [index],
      };
      drafts.push({ kind: 'range', range });
      return;
    }
    if (read.kind === 'bound') {
      const columnText = sqlText(read.column);
      const open = drafts.find(
        (draft): draft is Extract<Draft, { kind: 'range' }> =>
          draft.kind === 'range' &&
          !draft.range.isBetween &&
          draft.range.columnText === columnText &&
          draft.range[read.side] === null,
      );
      if (open) {
        open.range[read.side] = read.bound;
        open.range.conditionIndexes.push(index);
        return;
      }
      drafts.push({
        kind: 'range',
        range: {
          columnText,
          column: read.column,
          columnName: read.columnName,
          lower: read.side === 'lower' ? read.bound : null,
          upper: read.side === 'upper' ? read.bound : null,
          isBetween: false,
          conditionIndexes: [index],
        },
      });
      return;
    }
    drafts.push({ kind: 'other', read, index });
  });
  return drafts;
}

function rangeFilter(
  id: string,
  range: OpenRange,
  source: FilterSource | null,
  views: ViewColumnTypes | null,
): PlannedFilter {
  const bounds = [range.lower, range.upper].filter((one): one is Bound => one !== null);
  return {
    definition: {
      id,
      kind: 'range',
      column: range.columnName,
      valueType: rangeValueType(bounds, source, views),
      defaultValue: {
        from: range.lower?.literal.value ?? null,
        to: range.upper?.literal.value ?? null,
      },
    },
    column: range.column,
    shape: { kind: 'range', lower: range.lower, upper: range.upper, isBetween: range.isBetween },
    conditionIndexes: range.conditionIndexes,
    source,
  };
}

function otherFilter(
  id: string,
  draft: Extract<Draft, { kind: 'other' }>,
  source: FilterSource | null,
): PlannedFilter {
  const { read, index } = draft;
  const common = { column: read.column, conditionIndexes: [index], source };
  if (read.kind === 'choice') {
    return {
      ...common,
      definition: {
        id,
        kind: 'choice',
        column: read.columnName,
        defaultValue: read.literal.value,
        options: null,
      },
      shape: { kind: 'choice', cast: read.literal.cast },
    };
  }
  if (read.kind === 'multiple') {
    return {
      ...common,
      definition: {
        id,
        kind: 'multiple',
        column: read.columnName,
        defaultValue: read.literals.map((literal) => literal.value),
        options: null,
      },
      shape: { kind: 'multiple' },
    };
  }
  return {
    ...common,
    definition: {
      id,
      kind: 'text',
      column: read.columnName,
      operator: read.operator,
      defaultValue: read.literal.value,
    },
    shape: { kind: 'text', operator: read.operator },
  };
}

/**
 * The filters of a report's SQL and the conditions that stay fixed. `views` (the report views'
 * columns, when this server can read them) types the ranges and says which view each column comes
 * from, to list choices.
 */
export function planCustomReportFilters(
  query: CustomReportQuery,
  views: ViewColumnTypes | null,
): FilterPlan {
  const conditions = topLevelConditions(query);
  const relations = relationsOf(query);
  const filters = draftsOf(conditions).map((draft, position) => {
    const id = `f${position + 1}`;
    if (draft.kind === 'range') {
      const source = sourceOf(draft.range.column, draft.range.columnName, relations, views);
      return rangeFilter(id, draft.range, source, views);
    }
    const source = sourceOf(draft.read.column, draft.read.columnName, relations, views);
    return otherFilter(id, draft, source);
  });
  const replaced = new Set(filters.flatMap((filter) => filter.conditionIndexes));
  const fixedConditions = conditions
    .filter((_condition, index) => !replaced.has(index))
    .map((condition) => sqlText(condition));
  return { conditions, filters, fixedConditions };
}
