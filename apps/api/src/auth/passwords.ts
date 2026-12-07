import { availableParallelism } from 'node:os';
import { hash, verify } from '@node-rs/argon2';
import { users, type Db } from '@rr/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import { ConcurrencyLimit } from './concurrency-limit.js';

// argon2id with the OWASP minimum (19 MiB, 2 passes, 1 lane). The parameters are stored inside
// each hash, so they can be raised later without breaking the hashes already saved.
const ARGON2_OPTIONS = {
  // `Algorithm.Argon2id`. The package exports a const enum, which `isolatedModules` cannot import.
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

// The limits live with the request schemas, so the web app checks the same ones.
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@rr/shared';

/**
 * argon2 hashes allowed at once: half the cores, at least one. Each hash keeps a core busy for
 * tens of milliseconds, so without a cap a burst of logins takes every core of a small server
 * (2 cores: one hash at a time, the other core keeps serving the app).
 */
export const MAX_PASSWORD_HASHES_AT_ONCE = Math.max(1, Math.floor(availableParallelism() / 2));

/**
 * Login checks that may wait for a free place; one more is refused (the login answers 429), so a
 * flood cannot pile up requests. Other hashing (setting a password) always waits its turn.
 */
export const MAX_LOGIN_CHECKS_WAITING = 64;

/** Every argon2 hash and check of the API goes through this limit. */
export const passwordHashLimit = new ConcurrencyLimit({
  maxRunning: MAX_PASSWORD_HASHES_AT_ONCE,
  maxWaiting: MAX_LOGIN_CHECKS_WAITING,
});

export function hashPassword(pw: string): Promise<string> {
  return passwordHashLimit.run(() => hash(pw, ARGON2_OPTIONS));
}

/** False for a wrong password and also for a stored value that is not a valid hash. */
export function verifyPassword(hash: string, pw: string): Promise<boolean> {
  return passwordHashLimit.run(() => verifyOrFalse(hash, pw));
}

/**
 * Like verifyPassword, but refused at once (ConcurrencyLimitBusyError) when too many checks
 * already wait: the login asks the client to retry instead of queueing without end.
 */
export function verifyPasswordForLogin(hash: string, pw: string): Promise<boolean> {
  return passwordHashLimit.run(() => verifyOrFalse(hash, pw), { refuseWhenBusy: true });
}

async function verifyOrFalse(hash: string, pw: string): Promise<boolean> {
  try {
    return await verify(hash, pw);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

export type LoginUser = {
  id: string;
  companyId: string;
  username: string;
  name: string;
  role: 'admin' | 'manager' | 'member' | 'guest';
};

/**
 * The active user with this username and password, or null. Costs one argon2 check whether the
 * username exists or not, so neither the answer nor its timing tells the two cases apart.
 * Usernames are unique across all companies, so there is at most one candidate. There is no
 * login by email (decided 2026-11-28). Throws ConcurrencyLimitBusyError when too many login checks
 * already wait for a free place (MAX_LOGIN_CHECKS_WAITING).
 */
export async function findUserByCredentials(
  db: Db,
  username: string,
  password: string,
): Promise<LoginUser | null> {
  const [user] = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.username, username),
        eq(users.isActive, true),
        eq(users.isBot, false),
        isNotNull(users.passwordHash),
      ),
    );

  if (!user) {
    dummyHash ??= hashPassword('no user has this password');
    await verifyPasswordForLogin(await dummyHash, password);
    return null;
  }
  if (!(await verifyPasswordForLogin(user.passwordHash!, password))) return null;
  return {
    id: user.id,
    companyId: user.companyId,
    username: user.username,
    name: user.name,
    role: user.role,
  };
}
