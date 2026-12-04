// The person behind a command's actor, for the things each person keeps for themself (favourite
// boards, their own task order). Only people have those: API tokens, the importer, rules and the
// system are refused.
import { users, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';

/**
 * The acting person's id, with their row locked so two saves of the same person's things run one
 * after the other. `forbidden` (403) for an actor that is not a person.
 */
export async function lockActingPerson(tx: Tx, actor: Actor): Promise<string> {
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, actor.userId), eq(users.companyId, actor.companyId)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
  return row.id;
}
