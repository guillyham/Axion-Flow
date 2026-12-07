// Runs people's own SQL for Relatórios › Personalizados (docs/reports.md), as safely as PostgreSQL
// lets us. Every layer below would be enough on its own for a well-made reporting role; together
// they also hold when one of them is set up wrong:
//
// - It logs in as the read-only reporting role (`pnpm report-reader`), from its own pool, never as
//   the app's user. Before each run it checks the role it got: one that can do more than read the
//   report views (a superuser, the app's user, a role that can read `users` or create objects) is
//   refused, so a REPORT_READER_DATABASE_URL pointing at the wrong user fails closed.
// - The SQL becomes the query of a cursor (`DECLARE … CURSOR FOR <sql>`), sent with the extended
//   protocol. PostgreSQL then accepts exactly one statement, and a cursor only takes a query
//   (SELECT, WITH … SELECT, VALUES, TABLE), without data-changing WITH parts.
// - The transaction is READ ONLY and always rolled back.
// - `statement_timeout` stops it; the time left is set again before every batch of rows, so the
//   limit covers the whole run, and the SQL cannot lift it for the next batch.
// - At most `rowLimit` rows come back (one more is read, to know whether more were left), and at
//   most RESULT_BYTES_MAX of text, so one run cannot fill the server's memory.
// - Filter values (Relatórios › Personalizados' WHERE filters) travel as bind parameters, never
//   inside the SQL text.
// - The connection is thrown away afterwards, so nothing the SQL set (a setting, an advisory lock)
//   outlives the run.
// - Memory and disk: each run sets `work_mem` to the reporting role's safe value, and a role
//   without a `temp_file_limit` (which only a superuser can set or lift) is refused. Any role may
//   raise its own `work_mem`, and PostgreSQL offers no way to forbid that, so SQL naming
//   `set_config`, or a function that runs SQL written as text (where the name could hide), is
//   refused before it runs. What remains is in docs/database.md, "Limites".
import {
  AppError,
  type CustomReportAvailability,
  type CustomReportCell,
  type CustomReportColumnKind,
  type CustomReportResult,
  type CustomReportViews,
  type ReportQueryFailedDetails,
} from '@rr/shared';
import { DatabaseError, Pool, types, type FieldDef, type PoolClient, type QueryConfig } from 'pg';
import { REPORT_READER_SETTINGS } from './report-reader.js';

export type CustomReportRunnerOptions = {
  /** REPORT_READER_DATABASE_URL: the reporting role's login. */
  databaseUrl: string;
  /** How long one run may take, in total; 30 s unless a test asks for less. */
  timeoutMilliseconds?: number;
};

/** A value for `$1`, `$2`…: text PostgreSQL reads as the type the SQL needs, or a list of them. */
export type CustomReportParameter = string | string[];

/** How a run ended: its rows, or the database's refusal (its SQL, or the time limit). */
export type CustomReportRun =
  | { outcome: 'succeeded'; result: CustomReportResult }
  | {
      outcome: 'failed' | 'timed_out';
      failure: ReportQueryFailedDetails;
      durationMilliseconds: number;
    };

export type CustomReportRunner = {
  /**
   * Runs one query and returns at most `rowLimit` rows. Throws `custom_reports_unavailable` when
   * the reporting role cannot be used (it does not connect, or it can do too much). `params` are
   * the values of `$1`, `$2`… in the SQL.
   */
  run(sql: string, rowLimit: number, params?: CustomReportParameter[]): Promise<CustomReportRun>;
  /** The report views the reporting role can read, with their columns: the in-app dictionary. */
  readableViews(): Promise<CustomReportViews['views']>;
  close(): Promise<void>;
};

const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
/** A few people running reports at once; more wait for a free connection. */
const MAX_CONNECTIONS = 4;
const CONNECT_TIMEOUT_MILLISECONDS = 10_000;
/** Rows read per FETCH: the byte limit is checked between batches. */
const BATCH_ROWS = 1000;
/** The most text one run may bring back: far above any readable report, far below a full memory. */
const RESULT_BYTES_MAX = 64 * 1024 * 1024;
const CURSOR = 'custom_report';
/** What goes before the person's SQL; error positions are counted back past it. */
const CURSOR_PREFIX = `DECLARE ${CURSOR} NO SCROLL CURSOR FOR\n`;

/**
 * The person's SQL as the cursor's query, sent with the extended protocol, where PostgreSQL takes
 * exactly one statement. `queryMode` is a pg 8 option its type definitions do not list yet.
 */
function cursorQuery(sql: string, params: CustomReportParameter[]): QueryConfig {
  return { text: CURSOR_PREFIX + sql, values: params, queryMode: 'extended' } as QueryConfig;
}

/** PostgreSQL type ids, as `pg` reports them for each column. */
const typeIds = {
  boolean: 16,
  bigint: 20,
  smallint: 21,
  integer: 23,
  oid: 26,
  real: 700,
  double: 701,
  date: 1082,
  timestamp: 1114,
  numeric: 1700,
} as const;
/** Exact in a JavaScript number, so they travel as numbers. */
const SMALL_NUMBER_TYPES = new Set<number>([
  typeIds.smallint,
  typeIds.integer,
  typeIds.oid,
  typeIds.real,
  typeIds.double,
]);
/** Numbers that could lose digits as a JavaScript number: they travel as PostgreSQL wrote them. */
const EXACT_NUMBER_TYPES = new Set<number>([typeIds.bigint, typeIds.numeric]);

/**
 * PostgreSQL's own text for every value, except small numbers and booleans. Dates and times stay
 * the text the views give (local time, no time zone shift on the way), and so do json, arrays
 * and intervals.
 */
function parserFor(typeId: number): (value: string) => CustomReportCell {
  if (typeId === typeIds.boolean) return (value) => value === 't';
  if (SMALL_NUMBER_TYPES.has(typeId)) {
    return (value) => {
      const number = Number(value);
      return Number.isFinite(number) ? number : value;
    };
  }
  return (value) => value;
}

const readerTypes = {
  getTypeParser(typeId: number, format?: 'text' | 'binary') {
    if (format === 'binary') return types.getTypeParser(typeId, format);
    return parserFor(typeId);
  },
} as unknown as typeof types;

function kindOf(field: FieldDef): CustomReportColumnKind {
  const typeId = field.dataTypeID;
  if (SMALL_NUMBER_TYPES.has(typeId) || EXACT_NUMBER_TYPES.has(typeId)) return 'number';
  if (typeId === typeIds.boolean) return 'boolean';
  if (typeId === typeIds.date) return 'date';
  if (typeId === typeIds.timestamp) return 'timestamp';
  return 'text';
}

function unavailable(reason: Exclude<CustomReportAvailability, 'ready'>): AppError {
  return new AppError('custom_reports_unavailable', 409, { reason });
}

/**
 * Whether the logged-in role can do more than the reporting role should: anything a superuser or
 * role administrator can, read the app's tables, create objects, or write temporary files without
 * limit (a role made before `pnpm report-reader` set one: run it again). Then the URL is the wrong
 * one.
 */
const TOO_POWERFUL = `
  SELECT role.rolsuper OR role.rolcreaterole OR role.rolcreatedb OR role.rolbypassrls
      OR role.rolreplication
      OR current_setting('temp_file_limit') = '-1'
      OR has_schema_privilege('public', 'CREATE')
      OR COALESCE(has_table_privilege(to_regclass('public.users'), 'SELECT'), false)
      OR COALESCE(has_table_privilege(to_regclass('public.events'), 'SELECT'), false)
      AS is_too_powerful
  FROM pg_roles AS role
  WHERE role.rolname = current_user`;

/** The error's character position in the person's SQL (from 1), past the cursor prefix. */
function positionInSql(error: DatabaseError): number | undefined {
  const position = Number(error.position);
  if (!Number.isInteger(position) || position <= CURSOR_PREFIX.length) return undefined;
  return position - CURSOR_PREFIX.length;
}

/** The database's refusal, as the person who ran the SQL may read it: never a stack or a URL. */
function failureOf(error: DatabaseError): ReportQueryFailedDetails {
  const position = positionInSql(error);
  return {
    message: error.message,
    sqlState: error.code ?? '',
    ...(position === undefined ? {} : { position }),
  };
}

/** Errors that say the connection or the server failed, not the person's SQL. */
function isConnectionProblem(error: DatabaseError): boolean {
  const sqlState = error.code ?? '';
  return sqlState.startsWith('08') || sqlState.startsWith('28') || sqlState.startsWith('57P');
}

const QUERY_CANCELED = '57014';

/**
 * Functions a report may not call: `set_config` changes the session's settings (`work_mem` above
 * all), and the others run SQL written inside a string, where `set_config` could be spelled in
 * pieces. A function is called by its name, written plainly, in double quotes or as a Unicode
 * escape (`U&"…"`); the first two are found below and the third is refused outright.
 */
const REFUSED_FUNCTIONS = [
  'set_config',
  'query_to_xml',
  'query_to_xml_and_xmlschema',
  'query_to_xmlschema',
  'ts_stat',
  'ts_rewrite',
];
const REFUSED_FUNCTION_NAME = new RegExp(`\\b(${REFUSED_FUNCTIONS.join('|')})\\b`);
const UNICODE_ESCAPED_NAME = /u&"/;

/** The function name the SQL may not use, or `undefined` when it uses none. */
function refusedFunctionIn(sql: string): string | undefined {
  const text = sql.toLowerCase();
  if (UNICODE_ESCAPED_NAME.test(text)) return 'U&"…"';
  return REFUSED_FUNCTION_NAME.exec(text.replaceAll('"', ''))?.[1];
}

/** A refusal of ours, worded like PostgreSQL's, for SQL that names a refused function. */
function refusedFunction(name: string): ReportQueryFailedDetails {
  return { message: `${name} cannot be used in a custom report`, sqlState: '42501' };
}

function textBytes(row: CustomReportCell[]): number {
  let bytes = 0;
  for (const cell of row) bytes += typeof cell === 'string' ? cell.length * 2 : 8;
  return bytes;
}

/** A refusal of ours, worded like PostgreSQL's, for a result too large to bring back. */
function tooLarge(): ReportQueryFailedDetails {
  return {
    message: `The result is larger than ${RESULT_BYTES_MAX / 1024 / 1024} MB: select fewer columns or rows`,
    sqlState: '54000',
  };
}

export function createCustomReportRunner(options: CustomReportRunnerOptions): CustomReportRunner {
  const timeoutMilliseconds = options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS;
  const pool = new Pool({
    connectionString: options.databaseUrl,
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MILLISECONDS,
    // A last guard in case the server stops answering: the statement timeout normally ends first.
    query_timeout: timeoutMilliseconds + 10_000,
    application_name: 'axion-flow-custom-reports',
    types: readerTypes,
  });
  // An idle connection dropped by the server must not crash the API.
  pool.on('error', () => {});

  /** A connection as the reporting role, inside a READ ONLY transaction, checked not too strong. */
  async function openReadOnly(): Promise<PoolClient> {
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch {
      throw unavailable('connection_failed');
    }
    try {
      await client.query('BEGIN READ ONLY');
      const { rows } = await client.query<{ is_too_powerful: boolean }>(TOO_POWERFUL);
      if (rows[0]?.is_too_powerful !== false) throw unavailable('reader_too_powerful');
      await client.query(`SET LOCAL work_mem = '${REPORT_READER_SETTINGS.work_mem}'`);
      return client;
    } catch (error) {
      client.release(true);
      if (error instanceof AppError) throw error;
      throw unavailable('connection_failed');
    }
  }

  /** Sets the time the run has left; PostgreSQL stops the next statement when it runs out. */
  async function limitTime(client: PoolClient, deadline: number) {
    const left = Math.max(1, Math.ceil(deadline - performance.now()));
    await client.query(`SET LOCAL statement_timeout = ${left}`);
  }

  async function fetchRows(client: PoolClient, rowLimit: number, deadline: number) {
    const rows: CustomReportCell[][] = [];
    let fields: FieldDef[] = [];
    let bytes = 0;
    const wanted = rowLimit + 1;
    while (rows.length < wanted) {
      await limitTime(client, deadline);
      const batch = await client.query<CustomReportCell[]>({
        text: `FETCH FORWARD ${Math.min(BATCH_ROWS, wanted - rows.length)} FROM ${CURSOR}`,
        rowMode: 'array',
      });
      fields = batch.fields;
      for (const row of batch.rows) bytes += textBytes(row);
      if (bytes > RESULT_BYTES_MAX) return { tooLarge: true as const };
      rows.push(...batch.rows);
      if (batch.rows.length < BATCH_ROWS) break;
    }
    return { tooLarge: false as const, rows, fields };
  }

  async function run(
    sql: string,
    rowLimit: number,
    params: CustomReportParameter[] = [],
  ): Promise<CustomReportRun> {
    const refusedName = refusedFunctionIn(sql);
    if (refusedName !== undefined) {
      return { outcome: 'failed', failure: refusedFunction(refusedName), durationMilliseconds: 0 };
    }
    const client = await openReadOnly();
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const deadline = started + timeoutMilliseconds;
    try {
      await limitTime(client, deadline);
      await client.query(cursorQuery(sql, params));
      const fetched = await fetchRows(client, rowLimit, deadline);
      if (fetched.tooLarge) {
        return { outcome: 'failed', failure: tooLarge(), durationMilliseconds: elapsed() };
      }
      const isTruncated = fetched.rows.length > rowLimit;
      const rows = isTruncated ? fetched.rows.slice(0, rowLimit) : fetched.rows;
      return {
        outcome: 'succeeded',
        result: {
          columns: fetched.fields.map((field) => ({ name: field.name, kind: kindOf(field) })),
          rows,
          rowCount: rows.length,
          rowLimit,
          isTruncated,
          durationMilliseconds: elapsed(),
        },
      };
    } catch (error) {
      if (!(error instanceof DatabaseError) || isConnectionProblem(error)) {
        throw unavailable('connection_failed');
      }
      return {
        outcome: error.code === QUERY_CANCELED ? 'timed_out' : 'failed',
        failure: failureOf(error),
        durationMilliseconds: elapsed(),
      };
    } finally {
      client.release(true);
    }
  }

  async function readableViews(): Promise<CustomReportViews['views']> {
    const client = await openReadOnly();
    try {
      // information_schema lists only what the logged-in role has privileges on: the views the
      // reporting role was granted, which are exactly the ones its SQL can read.
      const { rows } = await client.query<{ view: string; column: string; type: string }>(
        `SELECT table_name AS view, column_name AS column, data_type AS type
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name LIKE 'report\\_%'
         ORDER BY table_name, ordinal_position`,
      );
      const views = new Map<string, { name: string; type: string }[]>();
      for (const row of rows) {
        const columns = views.get(row.view) ?? [];
        columns.push({ name: row.column, type: row.type });
        views.set(row.view, columns);
      }
      return [...views].map(([name, columns]) => ({ name, columns }));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable('connection_failed');
    } finally {
      client.release(true);
    }
  }

  return { run, readableViews, close: () => pool.end() };
}
