// The first administrator of a one-command install (install.sh): username `admin`, password
// `admin`, so the first login needs nothing but those two words (owner decision, 2026-12-07).
// Anyone can guess them, so the account is the setup account (`users.is_setup_account`): it may
// only manage people (SETUP_ACCOUNT_PERMISSIONS, auth/setup-account.ts), and for as long as it
// exists the top bar shows an alert to the people who may delete it (`setupAccountExists`, GET
// /auth/me). Once the company has an administrator of its own, Excluir in Configurações ›
// Usuários deletes it for good (commands/setup-account.ts): the one person ever deleted.
//
//   node --import tsx src/initial-admin.ts [--company "Nome"]
//
// Creates the company and the user only in an empty database; run again, it changes nothing.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { companies, createDb, users, type Db } from '@rr/db';
import { AppError, loadConfig, newId } from '@rr/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword } from './auth/passwords.js';
import { defineCommand, executeCommand } from './commands/bus.js';
import { createCompany, systemActor } from './commands/companies.js';
import { createUser } from './commands/users.js';

export const INITIAL_ADMIN_USERNAME = 'admin';
/** Shorter than the minimum people may choose (PASSWORD_MIN_LENGTH): the owner wants `admin`. */
export const INITIAL_ADMIN_PASSWORD = 'admin';
export const DEFAULT_INITIAL_COMPANY = 'Minha empresa';

/**
 * Makes the just-created `admin` the setup account and gives it its password. Only the system,
 * only the user named `admin` and only while it has no password, so it can never reset a password
 * someone set. The `user.password_set` event holds neither the password nor its hash.
 */
export const setInitialAdminPassword = defineCommand({
  name: 'users.setInitialAdminPassword',
  input: z.strictObject({ userId: z.string() }),
  async run(tx, ctx, input, io): Promise<void> {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, input.userId),
          eq(users.companyId, ctx.actor.companyId),
          eq(users.username, INITIAL_ADMIN_USERNAME),
          isNull(users.passwordHash),
        ),
      )
      .for('update');
    if (!row) throw new AppError('not_found', 404);
    await tx
      .update(users)
      .set({
        passwordHash: await hashPassword(INITIAL_ADMIN_PASSWORD),
        isSetupAccount: true,
        updatedAt: ctx.now,
      })
      .where(eq(users.id, row.id));
    io.emit({
      type: 'user.setup_account_marked',
      entityType: 'user',
      entityId: row.id,
      payload: {},
    });
    io.emit({ type: 'user.password_set', entityType: 'user', entityId: row.id, payload: {} });
  },
});

/**
 * In an empty database: the company and its administrator `admin` / `admin`, through commands.
 * When any company exists already → `'exists'`, and nothing changes.
 */
export async function createInitialAdmin(
  db: Db,
  input: { company: string; timezone: string },
  now: Date = new Date(),
): Promise<'created' | 'exists'> {
  const [existing] = await db.select({ id: companies.id }).from(companies).limit(1);
  if (existing) return 'exists';
  await createSetupAccount(db, input, now);
  return 'created';
}

/**
 * A new company with its setup account `admin` / `admin`, whatever else the database holds; the
 * e2e run uses it beside its own company (apps/web/e2e/setup-account.spec.ts). Returns the account.
 */
export async function createSetupAccount(
  db: Db,
  input: { company: string; timezone: string },
  now: Date = new Date(),
): Promise<{ id: string; companyId: string }> {
  const ctx = { actor: systemActor(newId()), now };
  await executeCommand(db, ctx, createCompany, { name: input.company, timezone: input.timezone });
  const { result: user } = await executeCommand(db, ctx, createUser, {
    username: INITIAL_ADMIN_USERNAME,
    name: 'Administrador',
    role: 'admin',
  });
  await executeCommand(db, ctx, setInitialAdminPassword, { userId: user.id });
  return { id: user.id, companyId: user.companyId };
}

/** The id of the installer's setup account while the company still has it: the top bar's alert. */
export async function setupAccountIdOf(db: Db, companyId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.companyId, companyId), eq(users.isSetupAccount, true)))
    .limit(1);
  return row?.id ?? null;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { company: { type: 'string' } } });
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  try {
    const outcome = await createInitialAdmin(db, {
      company: values.company ?? DEFAULT_INITIAL_COMPANY,
      timezone: config.companyTimezone,
    });
    console.log(
      outcome === 'created'
        ? `Created the company and its administrator ${INITIAL_ADMIN_USERNAME}.`
        : 'A company exists already; no administrator was created.',
    );
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    // Database errors may include connection parameters; say only what failed.
    console.error(
      `initial-admin failed: ${error instanceof AppError ? error.message : 'check the database configuration'}`,
    );
    process.exit(1);
  });
}
