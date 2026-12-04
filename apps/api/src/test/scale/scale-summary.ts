// The scale simulation's results as Markdown tables: what the console shows at the end of a run
// and, with RR_WRITE_REPORTS=true, docs/reports/scale-simulation/<preset>-<date>.md.
import type { CrowdResult } from './scale-crowd.js';
import type { FanOutResult } from './scale-live.js';
import type { LoadResult, MeasuredScenario } from './scale-simulation-run.js';
import type { StatementCost } from './scale-measure.js';

type SummaryInput = {
  hardware: Record<string, unknown>;
  sizes: object;
  generationSeconds: number;
  databaseSize: string;
  counts: Record<string, number>;
  reads: MeasuredScenario[];
  load: LoadResult;
  crowd: CrowdResult & { statements: StatementCost[] };
  writes: MeasuredScenario[];
  fanOut: FanOutResult & { statements: StatementCost[] };
};

export function summaryMarkdown(results: SummaryInput): string {
  return [
    '# Scale simulation results',
    `Hardware: ${JSON.stringify(results.hardware)}`,
    `Data: ${results.databaseSize}, generated in ${results.generationSeconds} s. ${counts(results.counts)}`,
    '## Reads, one at a time',
    scenarioTable(results.reads),
    `## Under load: ${results.load.users} people at once, ${results.load.seconds} s, ${results.load.runs} runs`,
    loadTable(results.load),
    `## Crowd: ${results.crowd.people} people at once, ${results.crowd.seconds} s, ` +
      `about ${results.crowd.thinkMs} ms between screens`,
    `${results.crowd.screens} screens (${results.crowd.screensPerSecond} per second), ` +
      `${results.crowd.requests} requests, ${results.crowd.failures} failed` +
      (results.crowd.firstFailure ? ` (first: ${escape(results.crowd.firstFailure)})` : '') +
      '.',
    crowdTable(results.crowd),
    'Statements with the most database time over the whole crowd (calls per screen):',
    statementTable(results.crowd.statements),
    '## Writes',
    scenarioTable(results.writes),
    '## Live fan-out',
    `${results.fanOut.events} events to ${results.fanOut.connections} sockets: ` +
      `${results.fanOut.totalMs} ms, ${results.fanOut.msPerEvent} ms per event, ` +
      `${results.fanOut.messagesSent} messages sent.`,
    statementTable(results.fanOut.statements),
    '## Costliest statements per scenario',
    results.reads
      .concat(results.writes)
      .filter((result) => result.timing.p95Ms >= 50)
      .map(
        (result) =>
          `### ${result.scenario} as ${result.persona}\n\n${statementTable(result.statements.slice(0, 4))}`,
      )
      .join('\n\n'),
  ].join('\n\n');
}

function counts(values: Record<string, number>): string {
  return Object.entries(values)
    .map(([table, count]) => `${table} ${count.toLocaleString('en-US')}`)
    .join(', ');
}

function scenarioTable(results: MeasuredScenario[]): string {
  const header =
    '| scenario | persona | requests | p50 ms | p95 ms | p99 ms | statements/run | failures |\n' +
    '|---|---|--:|--:|--:|--:|--:|--:|';
  const rows = results.map(
    (result) =>
      `| ${result.scenario} | ${result.persona} | ${result.requests} | ${result.timing.p50Ms} | ` +
      `${result.timing.p95Ms} | ${result.timing.p99Ms} | ${result.statementsPerRun} | ` +
      `${result.failures === 0 ? '' : `${result.failures}: ${escape(result.firstFailure ?? '')}`} |`,
  );
  return [header, ...rows].join('\n');
}

function loadTable(load: LoadResult): string {
  const header =
    '| scenario | persona | runs | p50 ms | p95 ms | p99 ms |\n|---|---|--:|--:|--:|--:|';
  const rows = [...load.timings]
    .sort((a, b) => b.timing.p95Ms - a.timing.p95Ms)
    .map(
      (row) =>
        `| ${row.scenario} | ${row.persona} | ${row.timing.samples} | ${row.timing.p50Ms} | ` +
        `${row.timing.p95Ms} | ${row.timing.p99Ms} |`,
    );
  return [header, ...rows].join('\n');
}

function crowdTable(crowd: CrowdResult): string {
  const header =
    '| screen | opened | p50 ms | p95 ms | p99 ms | max ms |\n|---|--:|--:|--:|--:|--:|';
  const rows = crowd.timings.map(
    (row) =>
      `| ${row.screen} | ${row.timing.samples} | ${row.timing.p50Ms} | ${row.timing.p95Ms} | ` +
      `${row.timing.p99Ms} | ${row.timing.maxMs} |`,
  );
  return [header, ...rows].join('\n');
}

function statementTable(statements: StatementCost[]): string {
  const header =
    '| calls/run | mean ms | rows/call | blocks read/call | statement |\n|--:|--:|--:|--:|---|';
  const rows = statements.map(
    (statement) =>
      `| ${statement.callsPerRun} | ${statement.meanMs} | ${statement.rowsPerCall} | ` +
      `${statement.sharedBlocksReadPerCall} | \`${escape(statement.query.slice(0, 400))}\` |`,
  );
  return [header, ...rows].join('\n');
}

function escape(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/`/g, "'");
}
