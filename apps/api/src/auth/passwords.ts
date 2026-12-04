import { hash, verify } from '@node-rs/argon2';
import { users, type Db } from '@rr/db';
import { and, eq, isNotNull } from 'drizzle-orm';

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

export function hashPassword(pw: string): Promise<string> {
  return hash(pw, ARGON2_OPTIONS);
}

/** False for a wrong password and also for a stored value that is not a valid hash. */
export async function verifyPassword(hash: string, pw: string): Promise<boolean> {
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
 * login by email (decided 2026-11-28).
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
    await verifyPassword(await dummyHash, password);
    return null;
  }
  if (!(await verifyPassword(user.passwordHash!, password))) return null;
  return {
    id: user.id,
    companyId: user.companyId,
    username: user.username,
    name: user.name,
    role: user.role,
  };
}
