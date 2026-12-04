// Profile API pairs use independent random values and always authenticate one active user.
import { randomBytes } from 'node:crypto';
import { userApiCredentials, users, type Db } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import { hashToken, randomToken } from './secrets.js';

export function newProfileApiCredentials() {
  return { appKey: randomBytes(16).toString('hex'), userToken: randomToken() };
}

/** Hashing keeps token matching case-sensitive even on ICU text collation. */
export async function findProfileApiUser(db: Db, appKey: string, userToken: string) {
  if (!/^[a-f0-9]{32}$/.test(appKey) || !/^[A-Za-z0-9_-]{43}$/.test(userToken)) return null;
  const [row] = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(userApiCredentials)
    .innerJoin(
      users,
      and(
        eq(users.id, userApiCredentials.userId),
        eq(users.companyId, userApiCredentials.companyId),
      ),
    )
    .where(
      and(
        eq(userApiCredentials.appKey, appKey),
        eq(userApiCredentials.userTokenHash, hashToken(userToken)),
        eq(users.isActive, true),
      ),
    );
  return row ?? null;
}
