// The large-scale performance simulation behind `pnpm sim:scale` (scripts/scale-simulation.ts;
// findings in docs/reports/2026-12-03-scale-simulation.md).
//
// Starts its own throwaway PostgreSQL (with pg_stat_statements and auto_explain), fills a fresh
// database with a synthetic company (RR_SCALE=full|medium|tiny, sizes in scale-sizes.ts), then
// measures the API in five phases:
//   1. every read scenario, per persona, one run after the other: p50/p95/p99 and the statements
//      behind each scenario (pg_stat_statements, reset before each one);
//   2. the same reads from several simulated people at once (RR_SCALE_USERS, RR_SCALE_LOAD_SECONDS);
//   3. the crowd: many generated people (RR_SCALE_CROWD) at once, each with their own account,
//      boards and tasks, pausing between screens (RR_SCALE_THINK_MS), for RR_SCALE_CROWD_SECONDS;
//      the statements that take the most database time over the whole crowd are kept;
//   4. the writes (create, move, comment, timer, bulk, Organizar coluna);
//   5. the live updates' fan-out to one socket per person;
//   6. one more run of everything with auto_explain on, for the plans of the slow statements.
// The server and its data folder are deleted at the end. It never touches the dev database and
// never calls Runrun.it. Results print to the console; with RR_WRITE_REPORTS=true they are also
// saved under docs/reports/scale-simulation/.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, type Db } from '@rr/db';
import { createTestDb, startLocalPostgres } from '@rr/db/testing';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, loginAs, type TestApp } from '../helpers.js';
import { runCrowd } from './scale-crowd.js';
import { generateScaleData } from './scale-data.js';
import { measureFanOut } from './scale-live.js';
import {
  countStatements,
  percentiles,
  readStatements,
  resetStatements,
  sendRun,
  timeScenario,
  type Percentiles,
  type ScenarioTiming,
  type StatementCost,
} from './scale-measure.js';
import { buildScenarios, pickSamples, type PersonaName, type Scenario } from './scale-scenarios.js';
import { scaleSizesFromEnvironment } from './scale-sizes.js';
import { summaryMarkdown } from './scale-summary.js';

export type MeasuredScenario = ScenarioTiming & {
  statementsPerRun: number;
  statements: StatementCost[];
};
export type LoadTiming = { scenario: string; persona: PersonaName; timing: Percentiles };
export type LoadResult = { users: number; seconds: number; runs: number; timings: LoadTiming[] };
export type SlowPlan = { scenario: string; persona: PersonaName; durationMs: number; plan: string };

/** The knobs of a run, read from RR_SCALE_* (see the README's Scripts section). */
type RunOptions = {
  iterations: number;
  writeIterations: number;
  loadUsers: number;
  loadSeconds: number;
  crowdPeople: number;
  crowdSeconds: number;
  thinkMs: number;
  explainOverMs: number;
  sharedBuffers: string;
  effectiveCacheSize: string;
  /** RR_SCALE_CPUS: the logical CPUs the run is pinned to (scripts/scale-simulation.ts), or null. */
  pinnedCpus: number | null;
  /** Where to save the results: docs/reports with RR_WRITE_REPORTS=true, else RR_SCALE_OUTPUT. */
  outputFolder: string | null;
  preset: string;
};

/** What every phase needs: the app, the people's cookies and the superuser pool. */
type Run = {
  app: FastifyInstance;
  cookies: Record<PersonaName, string>;
  admin: Db['$client'];
  databaseName: string;
  options: RunOptions;
};

const log = (message: string) => console.log(`[scale] ${message}`);

export async function runScaleSimulation(environment: NodeJS.ProcessEnv): Promise<void> {
  const sizes = scaleSizesFromEnvironment(environment);
  const options: RunOptions = {
    iterations: Number(environment.RR_SCALE_ITERATIONS ?? 20),
    writeIterations: Number(environment.RR_SCALE_WRITE_ITERATIONS ?? 10),
    loadUsers: Number(environment.RR_SCALE_USERS ?? 8),
    loadSeconds: Number(environment.RR_SCALE_LOAD_SECONDS ?? 60),
    crowdPeople: Number(environment.RR_SCALE_CROWD ?? 200),
    crowdSeconds: Number(environment.RR_SCALE_CROWD_SECONDS ?? 90),
    thinkMs: Number(environment.RR_SCALE_THINK_MS ?? 2000),
    explainOverMs: Number(environment.RR_SCALE_EXPLAIN_OVER_MS ?? 30),
    sharedBuffers: environment.RR_SCALE_SHARED_BUFFERS ?? '2GB',
    effectiveCacheSize: environment.RR_SCALE_EFFECTIVE_CACHE_SIZE ?? '8GB',
    pinnedCpus: environment.RR_SCALE_CPUS ? Number(environment.RR_SCALE_CPUS) : null,
    outputFolder:
      environment.RR_WRITE_REPORTS === 'true'
        ? fileURLToPath(new URL('../../../../../docs/reports/scale-simulation/', import.meta.url))
        : (environment.RR_SCALE_OUTPUT ?? null),
    preset: environment.RR_SCALE ?? 'full',
  };
  log(`sizes ${JSON.stringify(sizes)}`);
  const server = await startLocalPostgres({ settings: serverSettings(options) });
  // createTestDb() clones a migrated template on the server named here.
  process.env.RR_TEST_POSTGRES_URL = server.url;
  // A superuser pool on the server's own `postgres` database: its statements stay out of the
  // simulated database's counts.
  const admin = createDb(server.url.replace(/\/rr$/, '/postgres')).$client;
  const testDb = await createTestDb();
  let testApp: TestApp | undefined;
  try {
    await admin.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
    const generationStarted = performance.now();
    const world = await generateScaleData(testDb.db, sizes, { log });
    const generationSeconds = Math.round((performance.now() - generationStarted) / 1000);
    const databaseName = new URL(testDb.url).pathname.slice(1);
    const databaseSize = await queryValue(
      admin,
      'SELECT pg_size_pretty(pg_database_size($1)) AS value',
      [databaseName],
    );
    log(`generated in ${generationSeconds} s, ${databaseSize}: ${JSON.stringify(world.counts)}`);

    testApp = await buildTestApp({ db: testDb.db });
    const cookies = {} as Record<PersonaName, string>;
    for (const persona of Object.keys(world.personas) as PersonaName[])
      cookies[persona] = await loginAs(testApp.app, world.personas[persona]);
    const run: Run = { app: testApp.app, cookies, admin, databaseName, options };
    const scenarios = buildScenarios(world, await pickSamples(testDb.db, world));
    const reads = scenarios.filter((scenario) => !scenario.isWrite);
    const writes = scenarios.filter((scenario) => scenario.isWrite);

    log('phase 1: reads, one at a time');
    const readResults = await measureEach(run, reads, options.iterations);
    log(`phase 2: ${options.loadUsers} people at once for ${options.loadSeconds} s`);
    const load = await runLoad(run, reads);
    log(`phase 3: a crowd of ${options.crowdPeople} people for ${options.crowdSeconds} s`);
    await resetStatements(admin);
    const crowd = await runCrowd(testApp.app, testDb.db, world.companyId, {
      people: options.crowdPeople,
      seconds: options.crowdSeconds,
      thinkMs: options.thinkMs,
    });
    const crowdStatements = await readStatements(admin, databaseName, crowd.screens, 12);
    log(
      `crowd: ${crowd.people} people, ${crowd.screens} screens (${crowd.screensPerSecond}/s), ` +
        `${crowd.failures} failed${crowd.firstFailure ? `: ${crowd.firstFailure}` : ''}`,
    );
    log('phase 4: writes');
    const writeResults = await measureEach(run, writes, options.writeIterations);
    log('phase 5: live fan-out');
    await resetStatements(admin);
    const fanOut = await measureFanOut(testDb.db, world.companyId, 50);
    const fanOutStatements = await readStatements(admin, databaseName, fanOut.events, 5);
    log(`fan-out: ${JSON.stringify(fanOut)}`);
    log(`phase 6: plans of statements over ${options.explainOverMs} ms`);
    const plans = await explainPass(run, scenarios);

    const results = {
      generatedAt: new Date().toISOString(),
      hardware: {
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        memoryGb: Math.round(totalmem() / 1024 ** 3),
        postgres: await queryValue(admin, 'SHOW server_version'),
        sharedBuffers: options.sharedBuffers,
        effectiveCacheSize: options.effectiveCacheSize,
        pinnedCpus: options.pinnedCpus,
      },
      sizes,
      generationSeconds,
      databaseSize,
      counts: world.counts,
      reads: readResults,
      load,
      crowd: { ...crowd, statements: crowdStatements },
      writes: writeResults,
      fanOut: { ...fanOut, statements: fanOutStatements },
    };
    const summary = summaryMarkdown(results);
    console.log(summary);
    if (options.outputFolder !== null)
      await saveResults(options.outputFolder, options.preset, results, summary, plans);
  } finally {
    await testApp?.close();
    await testDb.drop();
    await admin.end();
    await server.stop();
  }
}

/** The throwaway server's settings: statement statistics, plans on demand, and a JSON log. */
function serverSettings(options: RunOptions): Record<string, string> {
  return {
    shared_preload_libraries: 'pg_stat_statements,auto_explain',
    'pg_stat_statements.max': '10000',
    track_io_timing: 'on',
    // A server sized for this much data (the tests' own default is 32MB).
    shared_buffers: options.sharedBuffers,
    effective_cache_size: options.effectiveCacheSize,
    maintenance_work_mem: '1GB',
    max_wal_size: '16GB',
    checkpoint_timeout: '30min',
    // auto_explain stays off (log_min_duration -1, its default) until the last phase turns it on
    // with ALTER SYSTEM: its instrumentation would slow the timed runs. Not set here, since a
    // command-line setting would outrank ALTER SYSTEM.
    'auto_explain.log_analyze': 'on',
    'auto_explain.log_buffers': 'on',
    'auto_explain.log_nested_statements': 'on',
    logging_collector: 'on',
    log_destination: 'jsonlog',
    log_directory: 'log',
    log_filename: 'postgresql.log',
  };
}

async function queryValue(pool: Db['$client'], text: string, values: unknown[] = []) {
  const { rows } = await pool.query(text, values);
  return String(Object.values(rows[0] ?? {})[0]);
}

/** Phases 1 and 3: each scenario as each of its personas, with the statements behind it. */
async function measureEach(
  run: Run,
  scenarios: Scenario[],
  iterations: number,
): Promise<MeasuredScenario[]> {
  const results: MeasuredScenario[] = [];
  for (const scenario of scenarios)
    for (const persona of scenario.personas) {
      await resetStatements(run.admin);
      const timing = await timeScenario(run.app, run.cookies[persona], scenario, persona, {
        iterations,
        warmup: 2,
      });
      const runs = iterations + 2;
      const statementCount = await countStatements(run.admin, run.databaseName);
      const measured: MeasuredScenario = {
        ...timing,
        statementsPerRun: Math.round((statementCount / runs) * 10) / 10,
        statements: await readStatements(run.admin, run.databaseName, runs),
      };
      const failed = timing.failures ? `, ${timing.failures} FAILED: ${timing.firstFailure}` : '';
      log(
        `${scenario.name} as ${persona}: p50 ${timing.timing.p50Ms} p95 ${timing.timing.p95Ms} ms, ` +
          `${measured.statementsPerRun} statements/run${failed}`,
      );
      results.push(measured);
    }
  return results;
}

/** Phase 2: simulated people, each running the read scenarios in turn until time is up. */
async function runLoad(run: Run, reads: Scenario[]): Promise<LoadResult> {
  const { loadUsers, loadSeconds } = run.options;
  const pairs = reads.flatMap((scenario) =>
    scenario.personas.map((persona) => ({ scenario, persona })),
  );
  const samples = new Map<string, { scenario: string; persona: PersonaName; ms: number[] }>();
  const deadline = performance.now() + loadSeconds * 1000;
  let runs = 0;
  const person = async (user: number) => {
    // Each person starts at a different place in the list, so they do not move in lockstep.
    for (let step = user * 7; performance.now() < deadline; step++) {
      const { scenario, persona } = pairs[step % pairs.length]!;
      const result = await sendRun(run.app, run.cookies[persona], scenario.requests(step, persona));
      const key = `${scenario.name} ${persona}`;
      const entry = samples.get(key) ?? { scenario: scenario.name, persona, ms: [] };
      entry.ms.push(result.ms);
      samples.set(key, entry);
      runs++;
    }
  };
  await Promise.all(Array.from({ length: loadUsers }, (_, user) => person(user)));
  const timings = [...samples.values()].map((entry) => ({
    scenario: entry.scenario,
    persona: entry.persona,
    timing: percentiles(entry.ms),
  }));
  return { users: loadUsers, seconds: loadSeconds, runs, timings };
}

/**
 * Phase 5: auto_explain logs every statement over `explainOverMs` with its plan (ANALYZE,
 * BUFFERS) while each scenario runs once more; the log lines are matched to the scenario by time.
 */
async function explainPass(run: Run, scenarios: Scenario[]): Promise<SlowPlan[]> {
  const { admin, options } = run;
  await admin.query(
    `ALTER SYSTEM SET auto_explain.log_min_duration = '${options.explainOverMs}ms'`,
  );
  await admin.query('SELECT pg_reload_conf()');
  await pause(500);
  const windows: { scenario: string; persona: PersonaName; from: number; to: number }[] = [];
  for (const scenario of scenarios)
    for (const persona of scenario.personas) {
      const from = Date.now();
      await sendRun(run.app, run.cookies[persona], scenario.requests(1000, persona));
      windows.push({ scenario: scenario.name, persona, from, to: Date.now() + 5 });
    }
  await admin.query('ALTER SYSTEM RESET auto_explain.log_min_duration');
  await admin.query('SELECT pg_reload_conf()');
  await pause(1000);

  const logFolder = join(await queryValue(admin, 'SHOW data_directory'), 'log');
  const plans: SlowPlan[] = [];
  for (const file of await readdir(logFolder)) {
    if (!file.endsWith('.json')) continue;
    for (const line of (await readFile(join(logFolder, file), 'utf8')).split('\n')) {
      if (!line.includes('"duration: ')) continue;
      const record = JSON.parse(line) as { timestamp: string; message: string };
      const at = Date.parse(record.timestamp.replace(' UTC', 'Z').replace(' ', 'T'));
      const window = windows.find((candidate) => at >= candidate.from && at <= candidate.to);
      const duration = /^duration: ([\d.]+) ms/.exec(record.message);
      if (!window || !duration) continue;
      plans.push({
        scenario: window.scenario,
        persona: window.persona,
        durationMs: Number(duration[1]),
        plan: record.message,
      });
    }
  }
  return plans.sort((a, b) => b.durationMs - a.durationMs);
}

function pause(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function saveResults(
  folder: string,
  preset: string,
  results: object,
  summary: string,
  plans: SlowPlan[],
) {
  await mkdir(folder, { recursive: true });
  const name = `${preset}-${new Date().toISOString().slice(0, 10)}`;
  await writeFile(join(folder, `${name}.json`), JSON.stringify(results, null, 2) + '\n');
  await writeFile(join(folder, `${name}.md`), summary + '\n');
  const planText = plans
    .map(
      (plan) =>
        `## ${plan.scenario} as ${plan.persona}: ${plan.durationMs} ms\n\n\`\`\`\n${plan.plan}\n\`\`\``,
    )
    .join('\n\n');
  await writeFile(
    join(folder, `${name}-plans.md`),
    `# Slow statement plans (${name})\n\n${planText}\n`,
  );
  log(`saved ${name}.json, ${name}.md and ${name}-plans.md in ${folder}`);
}
