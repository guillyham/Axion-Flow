// What a request costs PostgreSQL, read from its plans: the statements it sends, and how many rows
// of one table their plans read with EXPLAIN (ANALYZE). For tests that keep a screen from reading
// a whole table again to show a few rows of it.
import type { Db } from '@rr/db';

export type Statement = { text: string; values: unknown[] };

/** The statements `action` sends to PostgreSQL, in order. */
export async function statementsOf(db: Db, action: () => Promise<unknown>): Promise<Statement[]> {
  const client = db.$client;
  const original = client.query.bind(client);
  const recorded: Statement[] = [];
  client.query = ((config: unknown, values?: unknown[]) => {
    if (typeof config === 'string') recorded.push({ text: config, values: values ?? [] });
    else if (config && typeof config === 'object' && 'text' in config)
      recorded.push({
        text: String((config as { text: string }).text),
        values: (config as { values?: unknown[] }).values ?? values ?? [],
      });
    return original(config as never, values as never);
  }) as typeof client.query;
  try {
    await action();
  } finally {
    client.query = original;
  }
  return recorded;
}

type PlanNode = {
  'Node Type'?: string;
  'Relation Name'?: string;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Index Recheck'?: number;
  Plans?: PlanNode[];
};

/**
 * Rows of `table` this plan read from the table's own rows, kept or thrown away by a filter, all
 * scans and loops. An index-only scan does not count: its rows come from the index, which is what
 * lets a query look at many tasks' stage without reading those tasks. (Its heap fetches, a check
 * of pages changed since the last vacuum, depend on when autovacuum last ran, not on the query.)
 */
function tableRowsRead(node: PlanNode, table: string): number {
  let own = 0;
  if (node['Relation Name'] === table && node['Node Type'] !== 'Index Only Scan') {
    const perLoop =
      (node['Actual Rows'] ?? 0) +
      (node['Rows Removed by Filter'] ?? 0) +
      (node['Rows Removed by Index Recheck'] ?? 0);
    own = perLoop * (node['Actual Loops'] ?? 1);
  }
  return own + (node.Plans ?? []).reduce((sum, child) => sum + tableRowsRead(child, table), 0);
}

/**
 * The live feed's reads of new events (apps/api/src/realtime/feed.ts), which run in the
 * background while a test that just wrote thousands of events measures a request.
 */
export function isLiveFeedRead(statement: Statement): boolean {
  // Which events are new, then those events, whole.
  return (
    /^select "id", "seq" from "events" where "events"\."seq" > /.test(statement.text) ||
    /^select "id", "seq", "company_id", .* from "events" where "events"\."id" in /.test(
      statement.text,
    )
  );
}

/**
 * Why `action` read what it read, for a failure message: the plans PostgreSQL ran for its read
 * statements, and what the planner knew of `table` (its size, how much of it the visibility map
 * marks all-visible, which index-only scans rely on, and when it was last vacuumed and analyzed).
 * A plan that reads a whole table on one machine and not on another is otherwise only a number.
 */
export async function planDiagnosis(
  db: Db,
  table: string,
  action: () => Promise<unknown>,
): Promise<string> {
  const lines: string[] = [];
  const { rows: tableStats } = await db.$client.query(
    `SELECT c.relpages, c.reltuples, c.relallvisible, s.n_live_tup, s.n_dead_tup,
            s.n_mod_since_analyze, s.last_vacuum, s.last_autovacuum, s.last_analyze,
            s.last_autoanalyze
     FROM pg_class c JOIN pg_stat_user_tables s ON s.relid = c.oid
     WHERE c.oid = $1::regclass`,
    [table],
  );
  lines.push(`${table}: ${JSON.stringify(tableStats[0] ?? null)}`);
  for (const statement of await statementsOf(db, action)) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await db.$client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, FORMAT TEXT) ${statement.text}`,
      statement.values,
    );
    lines.push(rows.map((row) => row['QUERY PLAN']).join('\n'));
  }
  return lines.join('\n\n');
}

/**
 * Rows of `table` the read statements `action` sends take from that table, all together, except
 * those `skip` says are not the action's.
 */
export async function tableRowsReadBy(
  db: Db,
  table: string,
  action: () => Promise<unknown>,
  skip: (statement: Statement) => boolean = () => false,
): Promise<number> {
  const statements = await statementsOf(db, action);
  let total = 0;
  for (const statement of statements) {
    if (!/^\s*(select|with)/i.test(statement.text) || skip(statement)) continue;
    const { rows } = await db.$client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    total += tableRowsRead(rows[0]!['QUERY PLAN'][0].Plan, table);
  }
  return total;
}
