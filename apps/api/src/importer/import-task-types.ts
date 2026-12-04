// Imports the task types from Runrun.it into a company (spec §10; delivery 1 I1):
//
//   pnpm import:task-types                               (the `pnpm dev` database, reads .env)
//   pnpm --filter @rr/api import:task-types [--company <id>]   (DATABASE_URL from the environment)
//
// Reads RUNRUNIT_APP_KEY and RUNRUNIT_USER_TOKEN from the environment and never prints them.
// Sends one request (GET /task_types). Without `--company` it imports into the only company
// there is. Safe to run again: unchanged types are left alone. The database must already be
// migrated.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { chooseCompany } from './choose-company.js';
import { createRunrunitClient } from './runrunit-client.js';
import { importTaskTypes } from './task-types.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { company: { type: 'string' } } });
  const client = createRunrunitClient({
    appKey: process.env.RUNRUNIT_APP_KEY ?? '',
    userToken: process.env.RUNRUNIT_USER_TOKEN ?? '',
  });
  const db = createDb(loadConfig().databaseUrl);
  try {
    const companyId = await chooseCompany(db, values.company);
    console.log('Reading the task types from Runrun.it (GET /task_types)…');
    const result = await importTaskTypes({ db, client, companyId, now: new Date() });
    const requests = result.requests === 1 ? '1 request' : `${result.requests} requests`;
    console.log(
      `Task types: ${result.created} created, ${result.updated} updated, ` +
        `${result.unchanged} unchanged (${requests} to Runrun.it).`,
    );
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    // Our own messages: they name paths and statuses, never the credentials.
    console.error(`import:task-types failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
