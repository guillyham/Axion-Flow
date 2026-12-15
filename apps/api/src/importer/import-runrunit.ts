// Imports the company's data from Runrun.it (spec §10), from the command line. Configurações ›
// Importar does the same in the app; both go through runrunit-run.ts.
//
//   pnpm import:runrunit                         (the `pnpm dev` database, reads .env)
//   pnpm import:runrunit -- --only=tasks         (one entity; several: --only=tasks,comments)
//   pnpm import:runrunit -- --refresh            (ask Runrun.it again instead of using the cache)
//   pnpm import:runrunit -- --boards="Sprint 150..161"   (only those boards, complete)
//   pnpm import:runrunit -- --only=attachments,description-images --dry-run   (count the files only)
//   pnpm --filter @rr/api import:runrunit [--company <id>]   (DATABASE_URL from the environment)
//
// Reads RUNRUNIT_APP_KEY and RUNRUNIT_USER_TOKEN from the environment and never prints them.
// Answers are kept in RR_RUNRUNIT_DIR (default `.data/runrunit`) with the progress file; a run
// that stops (a 429, Ctrl+C) continues where it stopped when run again. The database must
// already be migrated (the root `pnpm import:runrunit` does that).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, type Db } from '@rr/db';
import { loadConfig, type Config } from '@rr/shared';
import { parseBoardSelectors } from './board-selection.js';
import { chooseCompany } from './choose-company.js';
import { fileReportLines, writeLeftOutFiles } from './file-report.js';
import type { ImportFiles } from './imported-files.js';
import { filesOnThisServer } from './room-for-files.js';
import { RunrunitRateLimitError } from './runrunit-client.js';
import { ENTITY_NAMES } from './runrunit-import.js';
import { connectToRunrunit, runRunrunitImport } from './runrunit-run.js';

function parseOptions(args: string[]) {
  const { values } = parseArgs({
    // `pnpm import:runrunit -- --only=tasks` may pass the `--` through.
    args: args.filter((arg) => arg !== '--'),
    options: {
      company: { type: 'string' },
      only: { type: 'string' },
      boards: { type: 'string' },
      refresh: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  return {
    company: values.company,
    only: parseOnly(values.only),
    boards: parseBoardSelectors(values.boards),
    refresh: values.refresh,
    isDryRun: values['dry-run'],
  };
}

/**
 * The entities named by `--only`, separated by commas or spaces: PowerShell passes an unquoted
 * `users,teams` on as `users teams`. Undefined (every entity) when the option is not given.
 */
export function parseOnly(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value.split(/[\s,]+/).filter((entity) => entity !== '');
}

export type ImportCommandIo = {
  db: Db;
  /** RUNRUNIT_APP_KEY, RUNRUNIT_USER_TOKEN and RR_RUNRUNIT_DIR come from here. */
  env: Record<string, string | undefined>;
  /** Where the files go, and the most the company's may take. */
  config: Pick<Config, 'filesDir' | 'uploadsCompanyMaxBytes'>;
  print: (line: string) => void;
  /** Tests pass the fake Runrun.it; the real command uses the network. */
  fetch?: typeof globalThis.fetch;
  pauseMs?: number;
  /** Ctrl+C: once aborted, the run stops before its next request, or halfway through a file. */
  signal?: AbortSignal;
};

/** Why the command stopped, in a line for the person at the terminal. Never a credential. */
function failureLines(error: unknown): string[] {
  if (error instanceof RunrunitRateLimitError) {
    return [
      'Runrun.it answered 429 (too many requests), so the import stopped and sent nothing more. ' +
        'What was imported is saved: wait a few minutes and run the same command to continue.',
    ];
  }
  // Our own messages: they name paths and statuses, never the credentials.
  return [
    `import:runrunit failed: ${error instanceof Error ? error.message : error}`,
    'What was imported is saved: run the same command to continue.',
  ];
}

/** `pnpm import:runrunit` with `args`; returns the exit code. */
export async function importCommand(args: string[], io: ImportCommandIo): Promise<number> {
  const started = Date.now();
  let connection: ReturnType<typeof connectToRunrunit> | undefined;
  let files: ImportFiles | undefined;
  const dir = resolve(io.env.RR_RUNRUNIT_DIR || '.data/runrunit');
  try {
    const options = parseOptions(args);
    connection = connectToRunrunit({
      appKey: io.env.RUNRUNIT_APP_KEY ?? '',
      userToken: io.env.RUNRUNIT_USER_TOKEN ?? '',
      dir,
      refresh: options.refresh,
      ...(io.fetch === undefined ? {} : { fetch: io.fetch }),
      ...(io.pauseMs === undefined ? {} : { pauseMs: io.pauseMs }),
    });
    const companyId = await chooseCompany(io.db, options.company);
    io.print(`Importing ${(options.only ?? ENTITY_NAMES).join(', ')} from Runrun.it`);
    io.print(`Answers and progress in ${dir}${options.refresh ? ' (refreshing)' : ''}`);
    const { isDryRun } = options;
    files = await filesOnThisServer({ db: io.db, companyId, config: io.config, isDryRun });
    await runRunrunitImport(connection, {
      db: io.db,
      companyId,
      files,
      only: options.only,
      boards: options.boards,
      log: io.print,
      signal: io.signal,
    });
    io.print(isDryRun ? 'Dry run finished: nothing was imported.' : 'Import finished.');
    return 0;
  } catch (error) {
    for (const line of failureLines(error)) io.print(line);
    return 1;
  } finally {
    // Also when the run stopped: how far it got.
    if (files) {
      for (const line of fileReportLines(files)) io.print(line);
      const report = await writeLeftOutFiles(dir, files, new Date());
      if (report !== null) io.print(`Left-out files listed in ${report}`);
    }
    if (connection) {
      const minutes = Math.round((Date.now() - started) / 60_000);
      io.print(
        `${connection.source.counts.fetched} requests to Runrun.it, ` +
          `${connection.source.counts.cached} answers from the cache, ${minutes} min.`,
      );
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  let exitCode = 1;
  // The first Ctrl+C stops the run cleanly, with no half file left; a second one ends it at once.
  const interrupt = new AbortController();
  process.once('SIGINT', () => interrupt.abort());
  process.once('SIGTERM', () => interrupt.abort());
  try {
    exitCode = await importCommand(process.argv.slice(2), {
      db,
      env: process.env,
      config,
      signal: interrupt.signal,
      print: (line) => console.log(line),
    });
  } finally {
    await db.$client.end();
  }
  process.exit(exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`import:runrunit failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
