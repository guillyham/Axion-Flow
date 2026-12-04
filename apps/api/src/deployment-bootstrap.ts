// Only the explicitly enabled, local Compose trial may bootstrap an empty database.
import { companies, users, type Db } from '@rr/db';
import { seedAdmin, type SeedAdminInput } from './seed-admin.js';

export function parseTrialBootstrap(env: NodeJS.ProcessEnv): SeedAdminInput | null {
  if (env.RR_TRIAL_BOOTSTRAP !== 'true') return null;
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL ?? '');
  } catch {
    throw new Error('Invalid trial database configuration');
  }
  if (
    env.NODE_ENV !== 'development' ||
    url.protocol !== 'postgresql:' ||
    url.hostname !== 'postgres' ||
    url.pathname !== '/rr'
  ) {
    throw new Error('Trial bootstrapping requires the local development Compose database');
  }
  const password = env.RR_TRIAL_ADMIN_PASSWORD;
  if (!password || password.length < 12)
    throw new Error('Trial administrator password must have at least 12 characters');
  return {
    company: 'Demonstração',
    username: 'trial-admin',
    name: 'Administrador',
    password,
    timezone: env.COMPANY_TIMEZONE ?? 'America/Sao_Paulo',
  };
}

export async function bootstrapEmptyTrial(db: Db, input: SeedAdminInput): Promise<boolean> {
  if (
    (await db.select({ id: companies.id }).from(companies).limit(1)).length ||
    (await db.select({ id: users.id }).from(users).limit(1)).length
  )
    return false;
  await seedAdmin(db, input);
  return true;
}
