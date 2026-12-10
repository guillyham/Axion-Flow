// `pnpm time:reimport`: replaces the time the Runrun.it import brought with Runrun.it's own work
// periods (design: time reimport, 2026-12-10). It runs on a LOCAL COPY of production, never on the
// server, one step at a time, each safe to repeat:
//
//   --fetch                         asks Runrun.it (RUNRUNIT_APP_KEY, RUNRUNIT_USER_TOKEN) and saves
//                                   the answers in RR_RUNRUNIT_DIR; writes nothing to the database
//   --dry-run   --out=<folder>      the report: hours per person and month now, after, in Runrun.it
//   --apply     --out=<folder>      replaces the imported time of the local copy, batch by batch
//   --check     --out=<folder>      compares with Runrun.it (--reference=<xlsx> for its exports)
//   --export    --out=<folder>      writes changes.sql and undo.sql for production
//
//   --from=YYYY-MM-DD (default 2026-01-01), --people=<csv> (runrunit_id,username), --company=<id>,
//   --pause=<ms> between Runrun.it requests (default 800; more if Runrun.it answers 429)
//
// DATABASE_URL names the database (the restored backup). The folder of --out gets people's names
// and hours, so it must be outside the repository.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, type Db } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { chooseCompany } from '../choose-company.js';
import { RunrunitRateLimitError } from '../runrunit-client.js';
import { connectToRunrunit } from '../runrunit-run.js';
import { checkReimport } from './check.js';
import { exportChanges } from './export-sql.js';
import { fetchRunrunitTime } from './fetch-time.js';
import { firstRunrunitDay, importedTaskIdsFrom } from './imported-state.js';
import { runReimport } from './run-reimport.js';
import { DEFAULT_FROM } from './runrunit-time.js';

const STEPS = ['fetch', 'dry-run', 'apply', 'check', 'export'] as const;
type Step = (typeof STEPS)[number];

export type TimeReimportIo = {
  db: Db;
  env: Record<string, string | undefined>;
  print(line: string): void;
  /** Tests pass the fake Runrun.it; the real command uses the network. */
  fetch?: typeof globalThis.fetch;
  pauseMs?: number;
};

type Options = {
  step: Step;
  out: string | undefined;
  from: string;
  people: string | undefined;
  references: string[];
  company: string | undefined;
  /** Milliseconds between Runrun.it requests (`--pause`); the client's default otherwise. */
  pauseMs: number | undefined;
};

function parseOptions(args: string[]): Options {
  const { values } = parseArgs({
    args: args.filter((arg) => arg !== '--'),
    options: {
      fetch: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      export: { type: 'boolean', default: false },
      out: { type: 'string' },
      from: { type: 'string', default: DEFAULT_FROM },
      people: { type: 'string' },
      reference: { type: 'string', multiple: true, default: [] },
      company: { type: 'string' },
      pause: { type: 'string' },
    },
  });
  const steps = STEPS.filter((step) => values[step]);
  if (steps.length !== 1)
    throw new Error(`Give one of ${STEPS.map((step) => `--${step}`).join(', ')}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.from)) throw new Error('--from must be a day, YYYY-MM-DD');
  if (values.pause !== undefined && !/^\d+$/.test(values.pause)) {
    throw new Error('--pause must be a number of milliseconds, such as --pause=1500');
  }
  return {
    step: steps[0]!,
    out: values.out,
    from: values.from,
    people: values.people,
    references: values.reference,
    company: values.company,
    pauseMs: values.pause === undefined ? undefined : Number(values.pause),
  };
}

/** Whether `folder` is inside a checkout of this repository (its workspace file is above it). */
function insideRepository(folder: string): boolean {
  for (let current = folder; ; current = dirname(current)) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) return true;
    if (dirname(current) === current) return false;
  }
}

async function outFolder(out: string | undefined): Promise<string> {
  if (!out)
    throw new Error('Give --out=<folder> for the report and files (outside the repository)');
  const folder = resolve(out);
  if (insideRepository(folder)) {
    throw new Error(
      `${folder} is inside the repository; the files name people, so put them outside the repository`,
    );
  }
  await mkdir(folder, { recursive: true });
  return folder;
}

async function fetchStep(
  options: Options,
  io: TimeReimportIo,
  companyId: string,
  cacheDir: string,
) {
  const connection = connectToRunrunit({
    appKey: io.env.RUNRUNIT_APP_KEY ?? '',
    userToken: io.env.RUNRUNIT_USER_TOKEN ?? '',
    dir: cacheDir,
    refresh: false,
    ...(io.fetch === undefined ? {} : { fetch: io.fetch }),
    ...((options.pauseMs ?? io.pauseMs) === undefined
      ? {}
      : { pauseMs: options.pauseMs ?? io.pauseMs }),
  });
  const result = await fetchRunrunitTime(connection.source, {
    firstDay: await firstRunrunitDay(io.db, companyId),
    from: options.from,
    importedTaskIdsFrom: await importedTaskIdsFrom(io.db, companyId, options.from),
    log: io.print,
  });
  io.print(
    `Saved in ${cacheDir}: ${result.months} months of the day report, ${result.scopeTasks} tasks in scope; ` +
      `${result.requests} requests to Runrun.it, ${connection.source.counts.cached} answers already saved.`,
  );
}

async function runStep(options: Options, io: TimeReimportIo): Promise<void> {
  const companyId = await chooseCompany(io.db, options.company);
  const cacheDir = resolve(io.env.RR_RUNRUNIT_DIR || '.data/runrunit');
  if (options.step === 'fetch') return fetchStep(options, io, companyId, cacheDir);
  const outDir = await outFolder(options.out);
  const base = { db: io.db, companyId, outDir, from: options.from };
  if (options.step === 'dry-run' || options.step === 'apply') {
    const apply = options.step === 'apply';
    const summary = await runReimport({
      ...base,
      cacheDir,
      apply,
      log: io.print,
      now: () => new Date(),
      ...(options.people === undefined ? {} : { peopleFile: options.people }),
    });
    io.print(
      `${apply ? 'Applied' : 'Dry run'}: ${summary.batches} batches` +
        (apply ? `, ${summary.replaced} tasks replaced, ${summary.unchanged} already right` : '') +
        `; difference to Runrun.it after: ${(summary.differenceSeconds / 3600).toFixed(2)} h.`,
    );
    io.print(`Report: ${join(outDir, 'report.md')}`);
    return;
  }
  if (options.step === 'check') {
    const { differences } = await checkReimport({
      ...base,
      cacheDir,
      referenceFiles: options.references,
    });
    io.print(`${differences} differences: ${join(outDir, 'check.md')}`);
    return;
  }
  const result = await exportChanges({ ...base, now: () => new Date() });
  io.print(
    `changes.sql: ${result.removed} entries removed, ${result.added} added, ${result.events} events ` +
      `(${(result.bytes / 1024 / 1024).toFixed(1)} MB). Read ${join(outDir, 'summary.md')} before applying it.`,
  );
}

/** `pnpm time:reimport` with `args`; returns the exit code. Never prints a credential. */
export async function timeReimportCommand(args: string[], io: TimeReimportIo): Promise<number> {
  try {
    await runStep(parseOptions(args), io);
    return 0;
  } catch (error) {
    if (error instanceof RunrunitRateLimitError) {
      io.print(
        'Runrun.it answered 429 (too many requests); what was saved stays: wait a few minutes and run --fetch again.',
      );
      return 1;
    }
    io.print(`time:reimport failed: ${error instanceof Error ? error.message : error}`);
    return 1;
  }
}

async function main(): Promise<void> {
  const db = createDb(loadConfig().databaseUrl);
  let exitCode = 1;
  try {
    exitCode = await timeReimportCommand(process.argv.slice(2), {
      db,
      env: process.env,
      print: (line) => console.log(line),
    });
  } finally {
    await db.$client.end();
  }
  process.exit(exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`time:reimport failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
