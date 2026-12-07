// Dev only: lets the people imported from Runrun.it log in, for testing with real people.
//
//   pnpm dev:test-logins
//
// Imported people come in without a password (spec §10). This gives every active one still
// without a password the same password, through `users.setPassword` (one `user.password_set`
// event each), and prints each username it set up. The password is asked for (typed twice, not
// shown) or, piped or with `--password-stdin`, read from the first line of standard input; never
// from an argument or a file in the repository. Refuses to run with NODE_ENV=production.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, type Db } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { executeCommand } from './commands/bus.js';
import { systemActor } from './commands/companies.js';
import { setPassword } from './commands/users.js';
import { importedPeopleWithoutPassword } from './importer/people-without-password.js';
import { readPassword } from './read-password.js';

export type TestLogin = { userId: string; username: string; name: string };

/**
 * Sets `password` for every active person imported from Runrun.it who has none yet, in every
 * company of the database, as the system. Returns who was set up, by username. People created
 * here and people who already have a password are left alone, so a second run sets up nobody.
 */
export async function setUpTestLogins(
  db: Db,
  password: string,
  options: { nodeEnv?: string; now?: Date } = {},
): Promise<TestLogin[]> {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  if (nodeEnv === 'production') throw new Error('dev:test-logins never runs in production');

  const people = await importedPeopleWithoutPassword(db);

  const now = options.now ?? new Date();
  for (const person of people) {
    await executeCommand(db, { actor: systemActor(person.companyId), now }, setPassword, {
      userId: person.userId,
      password,
    });
  }
  return people.map(({ userId, username, name }) => ({ userId, username, name }));
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'password-stdin': { type: 'boolean' } } });
  const config = loadConfig();
  const password = await readPassword(values['password-stdin'] === true);
  const db = createDb(config.databaseUrl);
  try {
    const people = await setUpTestLogins(db, password, { nodeEnv: config.nodeEnv });
    if (people.length === 0) {
      console.log('Nobody to set up: every imported person already has a password.');
      return;
    }
    console.log(`${people.length} people can now log in with that password:`);
    for (const person of people) console.log(`  ${person.username}  (${person.name})`);
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`dev:test-logins failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
