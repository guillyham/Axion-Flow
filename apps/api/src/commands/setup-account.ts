// Excluir in Configurações › Usuários (owner, 2026-12-07): deletes install.sh's `admin` / `admin`
// for good once the company has an administrator of its own. People are otherwise never deleted,
// since tasks, time and history point at them (commands/user-edit.ts); this account only managed
// people (auth/setup-account.ts), so what points at it is its own sign-ins, schedule and the like,
// which go with it. Anything else that still points at it (a row it could only have made before
// it was the setup account) stops the delete with `setup_account_in_use`: deactivate it instead.
//
// The permanent history (`events`) keeps its rows: `actor_id` there is not a foreign key, and the
// `user.deleted` event says who that id was.
import {
  apiTokens,
  assertCanSee,
  builtInProfileId,
  errorGroupUsers,
  errorOccurrences,
  holidays,
  notifications,
  sessions,
  teamMembers,
  userApiCredentials,
  users,
  userTimeOff,
  userWorkSchedules,
} from '@rr/db';
import { AppError, idInput } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { assertAdministratorRemains } from './permission-profiles.js';
import { assertCan } from './permissions.js';

/** Whether `error`, or one it wraps, is PostgreSQL's foreign key violation. */
function isForeignKeyViolation(error: unknown): boolean {
  for (
    let current = error, depth = 0;
    current instanceof Error && depth < 5;
    current = current.cause, depth++
  ) {
    if ((current as Error & { code?: string }).code === '23503') return true;
  }
  return false;
}

/**
 * Deletes the setup account. Input: `{ id }`. Needs `people.deactivate`, which the setup account
 * has, so it may delete itself (its sessions go too: it is signed out). Somebody the actor cannot
 * see → `not_found`; anyone but the setup account → `not_setup_account` (422); no other active
 * Administrador → `last_administrator` (422); rows of its own beyond the personal ones →
 * `setup_account_in_use` (409).
 */
export const deleteSetupAccount = defineCommand({
  name: 'users.deleteSetupAccount',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io): Promise<void> {
    const { actor } = ctx;
    if (actor.kind !== 'user') throw new AppError('forbidden', 403);
    await assertCanSee('user', tx, actor, input.id);
    await assertCan(tx, actor, 'people.deactivate', { personId: input.id });

    const [person] = await tx
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        isSetupAccount: users.isSetupAccount,
      })
      .from(users)
      .where(and(eq(users.id, input.id), eq(users.companyId, actor.companyId)))
      .for('update');
    if (!person) throw new AppError('not_found', 404);
    if (!person.isSetupAccount) throw new AppError('not_setup_account', 422);

    // Somebody of the company's own must be left to run it.
    const administratorProfileId = await builtInProfileId(tx, actor.companyId, 'admin');
    if (administratorProfileId === null) throw new AppError('last_administrator', 422);
    await assertAdministratorRemains(tx, administratorProfileId, [person.id]);

    const id = person.id;
    try {
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await tx.delete(apiTokens).where(eq(apiTokens.userId, id));
      await tx.delete(userApiCredentials).where(eq(userApiCredentials.userId, id));
      await tx.delete(notifications).where(eq(notifications.userId, id));
      // What it told others ("Fulano te adicionou…") stays, without a name.
      await tx.update(notifications).set({ actorId: null }).where(eq(notifications.actorId, id));
      await tx
        .update(errorOccurrences)
        .set({ userId: null })
        .where(eq(errorOccurrences.userId, id));
      await tx.delete(errorGroupUsers).where(eq(errorGroupUsers.userId, id));
      await tx.delete(teamMembers).where(eq(teamMembers.userId, id));
      await tx.delete(userWorkSchedules).where(eq(userWorkSchedules.userId, id));
      await tx.delete(userTimeOff).where(eq(userTimeOff.userId, id));
      await tx.delete(holidays).where(eq(holidays.userId, id));
      await tx.delete(users).where(eq(users.id, id));
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new AppError('setup_account_in_use', 409);
      throw error;
    }
    io.emit({
      type: 'user.deleted',
      entityType: 'user',
      entityId: id,
      payload: { before: { username: person.username, name: person.name } },
    });
  },
});
