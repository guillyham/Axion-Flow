// Merges a duplicate person into the person who stays (merge-people.ts). A dry run unless
// `--apply` is given: it names both people and counts the rows that point at the duplicate, and
// writes nothing. Each person is given by username or id.
//
//   pnpm db:merge-people --duplicate <username or id> --into <username or id> [--apply]
//                                                                 (the `pnpm dev` database, reads .env)
//   pnpm --filter @rr/api db:merge-people --duplicate <…> --into <…> [--apply]
//                                                                 (DATABASE_URL from the environment)
//
// Run it on a copy of the database first, and look at the result, before the real one.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, users, type Db } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { eq, or } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { mergePeople, previewMerge } from './merge-people.js';

/** The one person whose username or id is `given`. */
async function findPerson(db: Db, given: string) {
  const found = await db
    .select({
      id: users.id,
      companyId: users.companyId,
      name: users.name,
      username: users.username,
      isActive: users.isActive,
    })
    .from(users)
    .where(or(eq(users.username, given), eq(users.id, given)));
  if (found.length !== 1) throw new Error(`No single person is "${given}" (found ${found.length})`);
  return found[0]!;
}

function describe(person: Awaited<ReturnType<typeof findPerson>>): string {
  const state = person.isActive ? 'active' : 'inactive';
  return `${person.name} (${person.username}, ${person.id}, ${state})`;
}

function printCounts(heading: string, counts: Record<string, number>): void {
  console.log(heading);
  const entries = Object.entries(counts);
  if (entries.length === 0) console.log('  nothing');
  for (const [reference, count] of entries) console.log(`  ${reference}: ${count}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      duplicate: { type: 'string' },
      into: { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  if (!values.duplicate || !values.into) {
    throw new Error('Say who: --duplicate <username or id> --into <username or id>');
  }
  const db = createDb(loadConfig().databaseUrl);
  try {
    const duplicate = await findPerson(db, values.duplicate);
    const kept = await findPerson(db, values.into);
    console.log(`Duplicate: ${describe(duplicate)}`);
    console.log(`Stays:     ${describe(kept)}`);
    if (values.apply !== true) {
      printCounts('Rows that point at the duplicate (dry run, add --apply to merge):', {
        ...(await previewMerge(db, duplicate.id)),
      });
      return;
    }
    const ctx = { actor: systemActor(duplicate.companyId), now: new Date() };
    const { result } = await executeCommand(db, ctx, mergePeople, {
      duplicateId: duplicate.id,
      keptId: kept.id,
    });
    printCounts('Moved to the person who stays:', result.moved);
    printCounts('Dropped, the person who stays already had them:', result.alreadyThere);
    console.log('The duplicate is deleted; the history keeps a user.merged event.');
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`db:merge-people failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
