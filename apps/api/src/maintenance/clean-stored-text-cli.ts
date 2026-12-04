// Cleans the free text already stored, for every company or one (clean-stored-text.ts):
//
//   pnpm db:clean-text                              (the `pnpm dev` database, reads .env)
//   pnpm --filter @rr/api db:clean-text [--company <id>]   (DATABASE_URL from the environment)
//
// Safe to run again: rows already clean are left alone. The database must already be migrated.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { companies, createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { cleanStoredText } from './clean-stored-text.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { company: { type: 'string' } } });
  const db = createDb(loadConfig().databaseUrl);
  try {
    const all = await db.select({ id: companies.id, name: companies.name }).from(companies);
    const chosen = values.company ? all.filter((company) => company.id === values.company) : all;
    if (chosen.length === 0) throw new Error(`No company ${values.company ?? ''}`);
    for (const company of chosen) {
      console.log(`Cleaning the stored text of ${company.name} (${company.id})…`);
      const report = await cleanStoredText(db, company.id);
      for (const [table, { cleaned, problems }] of Object.entries(report)) {
        console.log(`  ${table}: ${cleaned} cleaned`);
        for (const problem of problems) console.log(`    left as it is: ${problem}`);
      }
    }
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`db:clean-text failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
