// How the scale simulation measures: the wall time of each scenario run (its requests sent
// together, as a screen sends them), the statements behind it (pg_stat_statements, reset before
// each scenario so every statement is charged to the screen that ran it), and the plans of the
// slow ones (auto_explain, switched on only for a separate pass so its instrumentation never
// slows the timed runs).
import type { FastifyInstance } from 'fastify';
import type { Db } from '@rr/db';
import type { PersonaName, Scenario, ScaleRequest } from './scale-scenarios.js';

export type Percentiles = {
  samples: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
};

export type ScenarioTiming = {
  scenario: string;
  area: string;
  persona: PersonaName;
  requests: number;
  timing: Percentiles;
  /** Responses that were not 2xx, with the first one's status and body, to fix the scenario. */
  failures: number;
  firstFailure?: string;
};

export type StatementCost = {
  query: string;
  calls: number;
  /** Calls per scenario run: far above 1 for a query not in a loop is an N+1. */
  callsPerRun: number;
  meanMs: number;
  totalMs: number;
  rowsPerCall: number;
  sharedBlocksReadPerCall: number;
  sharedBlocksHitPerCall: number;
};

/** p50/p95/p99 by nearest rank. */
export function percentiles(samples: number[]): Percentiles {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (fraction: number) =>
    round(sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? 0);
  return {
    samples: sorted.length,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
  };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Sends one scenario run's requests together; resolves with the wall time and any failure. */
export async function sendRun(
  app: FastifyInstance,
  cookie: string,
  requests: ScaleRequest[],
): Promise<{ ms: number; failure?: string }> {
  const started = performance.now();
  const responses = await Promise.all(
    requests.map((request) =>
      app.inject({
        method: request.method,
        url: `/api/v1${request.url}`,
        headers: { cookie },
        ...(request.payload === undefined ? {} : { payload: request.payload as object }),
      }),
    ),
  );
  const ms = performance.now() - started;
  const failed = responses.findIndex((response) => response.statusCode >= 300);
  if (failed === -1) return { ms };
  const response = responses[failed]!;
  return {
    ms,
    failure: `${requests[failed]!.method} ${requests[failed]!.url} → ${response.statusCode} ${response.body.slice(0, 300)}`,
  };
}

/** Runs a scenario `iterations` times one after the other, after `warmup` untimed runs. */
export async function timeScenario(
  app: FastifyInstance,
  cookie: string,
  scenario: Scenario,
  persona: PersonaName,
  options: { iterations: number; warmup: number },
): Promise<ScenarioTiming> {
  const samples: number[] = [];
  let failures = 0;
  let firstFailure: string | undefined;
  for (let iteration = 0; iteration < options.warmup + options.iterations; iteration++) {
    const run = await sendRun(app, cookie, scenario.requests(iteration, persona));
    if (run.failure) {
      failures++;
      firstFailure ??= run.failure;
    }
    if (iteration >= options.warmup) samples.push(run.ms);
  }
  return {
    scenario: scenario.name,
    area: scenario.area,
    persona,
    requests: scenario.requests(0, persona).length,
    timing: percentiles(samples),
    failures,
    ...(firstFailure === undefined ? {} : { firstFailure }),
  };
}

/** Forgets what pg_stat_statements has counted so far (superuser connection). */
export async function resetStatements(admin: Db['$client']): Promise<void> {
  await admin.query('SELECT pg_stat_statements_reset()');
}

/** The statements counted since the last reset in this database, most total time first. */
export async function readStatements(
  admin: Db['$client'],
  databaseName: string,
  runs: number,
  limit = 8,
): Promise<StatementCost[]> {
  const { rows } = await admin.query<{
    query: string;
    calls: string;
    mean_exec_time: number;
    total_exec_time: number;
    rows: string;
    shared_blks_read: string;
    shared_blks_hit: string;
  }>(
    `SELECT s.query, s.calls, s.mean_exec_time, s.total_exec_time, s.rows,
            s.shared_blks_read, s.shared_blks_hit
     FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
     WHERE d.datname = $1 AND s.query NOT ILIKE '%pg_stat_statements%'
       AND s.query NOT IN ('BEGIN', 'COMMIT', 'ROLLBACK')
     ORDER BY s.total_exec_time DESC LIMIT $2`,
    [databaseName, limit],
  );
  return rows.map((row) => {
    const calls = Number(row.calls);
    return {
      query: row.query.replace(/\s+/g, ' ').trim(),
      calls,
      callsPerRun: round(calls / Math.max(1, runs)),
      meanMs: round(row.mean_exec_time),
      totalMs: round(row.total_exec_time),
      rowsPerCall: round(Number(row.rows) / Math.max(1, calls)),
      sharedBlocksReadPerCall: round(Number(row.shared_blks_read) / Math.max(1, calls)),
      sharedBlocksHitPerCall: round(Number(row.shared_blks_hit) / Math.max(1, calls)),
    };
  });
}

/** Every statement per run, all of them: the N+1 check counts statements, not their time. */
export async function countStatements(admin: Db['$client'], databaseName: string): Promise<number> {
  const { rows } = await admin.query<{ calls: string }>(
    `SELECT coalesce(sum(s.calls), 0) AS calls
     FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
     WHERE d.datname = $1 AND s.query NOT ILIKE '%pg_stat_statements%'`,
    [databaseName],
  );
  return Number(rows[0]?.calls ?? 0);
}
