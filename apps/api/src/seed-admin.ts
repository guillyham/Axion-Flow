// Creates a company and its first admin:
//
//   pnpm --filter @rr/api seed:admin --company "Nome" --username ana --name "Ana" [--email ana@example.com]
//
// The admin logs in with the username and the password (there is no email login); the email is
// optional. Asks for the password (typed twice, not shown). When the input is piped, or with
// `--password-stdin`, the password is the first line of standard input and nothing is asked
// (`echo "$PASSWORD" | pnpm --filter @rr/api seed:admin ... --password-stdin`). Reads the same environment as the API (DATABASE_URL, …); `--timezone` overrides
// COMPANY_TIMEZONE. The database must already be migrated (`pnpm --filter @rr/db migrate`).
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, users, type Db } from '@rr/db';
import { AppError, loadConfig, newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { executeCommand } from './commands/bus.js';
import { createCompany, systemActor } from './commands/companies.js';
import { createUser } from './commands/users.js';
import { readPassword } from './read-password.js';

export type SeedAdminInput = {
  company: string;
  username: string;
  email?: string;
  name: string;
  password: string;
  timezone: string;
};

/**
 * Creates the company (`companies.create`) and then its admin (`users.create`), both as the
 * system. Refuses a username that already belongs to a user of any company, because people log
 * in with the username alone. Bad input → `AppError('validation')` from the commands.
 */
export async function seedAdmin(
  db: Db,
  input: SeedAdminInput,
  now: Date = new Date(),
): Promise<{ companyId: string; userId: string }> {
  const username = input.username.trim().toLowerCase();
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, username));
  if (taken) throw new Error(`A user with the username ${username} already exists`);
  // Checked here too, so a bad admin does not leave a company without one behind.
  const admin = {
    username,
    ...(input.email === undefined ? {} : { email: input.email }),
    name: input.name,
    role: 'admin',
    password: input.password,
  };
  const checked = await createUser.input.safeParseAsync(admin);
  if (!checked.success) {
    throw new Error(
      checked.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; '),
    );
  }

  const ctx = { actor: systemActor(newId()), now };
  const { result: company } = await executeCommand(db, ctx, createCompany, {
    name: input.company,
    timezone: input.timezone,
  });
  const { result: user } = await executeCommand(db, ctx, createUser, admin);
  return { companyId: company.id, userId: user.id };
}

const USAGE =
  'Usage: pnpm --filter @rr/api seed:admin --company "Nome" --username nome --name "Nome" [--email x@example.com] [--timezone America/Sao_Paulo] [--password-stdin]';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      company: { type: 'string' },
      username: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      timezone: { type: 'string' },
      'password-stdin': { type: 'boolean' },
    },
  });
  const { company, username, email, name } = values;
  if (!company || !username || !name) throw new Error(USAGE);

  const config = loadConfig();
  const password = await readPassword(values['password-stdin'] === true);
  const db = createDb(config.databaseUrl);
  try {
    const created = await seedAdmin(db, {
      company,
      username,
      email,
      name,
      password,
      timezone: values.timezone ?? config.companyTimezone,
    });
    console.log(`Created company ${created.companyId} and admin ${created.userId} (${username}).`);
  } finally {
    await db.$client.end();
  }
}

function describe(error: unknown): string {
  if (error instanceof AppError && error.code === 'validation') {
    const issues = (error.details as { issues?: { path: string; message: string }[] }).issues ?? [];
    return issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ') || error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`seed:admin failed: ${describe(error)}`);
    process.exit(1);
  });
}
