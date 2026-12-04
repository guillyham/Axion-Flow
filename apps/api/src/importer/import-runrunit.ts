// Imports the company's data from Runrun.it (spec §10):
//
//   pnpm import:runrunit                         (the `pnpm dev` database, reads .env)
//   pnpm import:runrunit -- --only=tasks         (one entity; several: --only=tasks,comments)
//   pnpm import:runrunit -- --refresh            (ask Runrun.it again instead of using the cache)
//   pnpm import:runrunit -- --boards="Sprint 150..161"   (only those boards, complete)
//   pnpm --filter @rr/api import:runrunit [--company <id>]   (DATABASE_URL from the environment)
//
// Reads RUNRUNIT_APP_KEY and RUNRUNIT_USER_TOKEN from the environment and never prints them.
// Answers are kept in RR_RUNRUNIT_DIR (default `.data/runrunit`) with the progress file; a run
// that stops (a 429, Ctrl+C) continues where it stopped when run again. The database must
// already be migrated (the root `pnpm import:runrunit` does that).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { parseBoardSelectors } from './board-selection.js';
import { chooseCompany } from './choose-company.js';
import { openProgressFile } from './import-progress.js';
import { createCachedSource } from './response-cache.js';
import { createRunrunitClient, RunrunitRateLimitError } from './runrunit-client.js';
import { ENTITY_NAMES, importFromRunrunit } from './runrunit-import.js';

function parseOptions() {
  const { values } = parseArgs({
    // `pnpm import:runrunit -- --only=tasks` may pass the `--` through.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      company: { type: 'string' },
      only: { type: 'string' },
      boards: { type: 'string' },
      refresh: { type: 'boolean', default: false },
    },
  });
  return {
    company: values.company,
    only: parseOnly(values.only),
    boards: parseBoardSelectors(values.boards),
    refresh: values.refresh,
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

async function main(): Promise<void> {
  const options = parseOptions();
  const dir = resolve(process.env.RR_RUNRUNIT_DIR || '.data/runrunit');
  const client = createRunrunitClient({
    appKey: process.env.RUNRUNIT_APP_KEY ?? '',
    userToken: process.env.RUNRUNIT_USER_TOKEN ?? '',
  });
  const source = createCachedSource({ client, dir, refresh: options.refresh });
  const db = createDb(loadConfig().databaseUrl);
  const started = Date.now();
  try {
    const companyId = await chooseCompany(db, options.company);
    console.log(`Importing ${(options.only ?? ENTITY_NAMES).join(', ')} from Runrun.it`);
    console.log(`Answers and progress in ${dir}${options.refresh ? ' (refreshing)' : ''}`);
    await importFromRunrunit({
      db,
      source,
      progress: await openProgressFile(dir),
      companyId,
      only: options.only,
      boards: options.boards,
      log: (line) => console.log(line),
    });
    console.log('Import finished.');
  } finally {
    const minutes = Math.round((Date.now() - started) / 60_000);
    console.log(
      `${source.counts.fetched} requests to Runrun.it, ${source.counts.cached} answers from the ` +
        `cache, ${minutes} min.`,
    );
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    if (error instanceof RunrunitRateLimitError) {
      console.error(
        'Runrun.it answered 429 (too many requests), so the import stopped and sent nothing more. ' +
          'What was imported is saved: wait a few minutes and run the same command to continue.',
      );
    } else {
      // Our own messages: they name paths and statuses, never the credentials.
      console.error(`import:runrunit failed: ${error instanceof Error ? error.message : error}`);
      console.error('What was imported is saved: run the same command to continue.');
    }
    process.exit(1);
  });
}
