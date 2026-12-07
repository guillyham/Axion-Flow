// The people imported from Runrun.it who cannot log in yet: active, with no password (spec §10
// brings people in without one). Configurações › Importar gives them its initial password, and
// `pnpm dev:test-logins` its test password; both leave alone anyone who has a password already.
import { externalRefs, users, type Db } from '@rr/db';
import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import { SOURCE } from './imported-rows.js';

export type PersonWithoutPassword = {
  userId: string;
  companyId: string;
  username: string;
  name: string;
};

/** Those of `companyId`, or of every company when it is not given; by username. */
export async function importedPeopleWithoutPassword(
  db: Db,
  companyId?: string,
): Promise<PersonWithoutPassword[]> {
  const conditions: SQL[] = [eq(users.isActive, true), isNull(users.passwordHash)];
  if (companyId !== undefined) conditions.push(eq(users.companyId, companyId));
  return db
    .selectDistinct({
      userId: users.id,
      companyId: users.companyId,
      username: users.username,
      name: users.name,
    })
    .from(users)
    .innerJoin(
      externalRefs,
      and(
        eq(externalRefs.internalId, users.id),
        eq(externalRefs.source, SOURCE),
        eq(externalRefs.entityType, 'user'),
      ),
    )
    .where(and(...conditions))
    .orderBy(asc(users.username));
}
