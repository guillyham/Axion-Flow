// Merges a duplicate person into the person who stays (owner, 2026-12-21). The Runrun.it import
// made one person per Runrun.it account, and some people had two: "Pedro Pichioli Neto" (an old
// account, imported as a former person) and "Pichioli" (the one in use). Merging moves everything
// that points at the duplicate (tasks it created, comments, files, memberships…) to the person
// who stays, then deletes the duplicate, in one command with one `user.merged` event.
//
// Which rows point at a person is read from the database's own foreign keys, so a table added
// later is moved too without this file knowing it. Where the person who stays already has the
// same row (both in one team or on one board), moving would break a unique key: that row of the
// duplicate is dropped instead, and counted as `alreadyThere`.
//
// Only an inactive duplicate is merged, without a running timer, API credentials or a bot's
// identity: those belong to someone signing in or to an integration, never to be handed over.
// Its old sign-ins are ended, not moved. Events are history and keep naming the duplicate's id;
// `user.merged` says who that id became.
import {
  apiTokens,
  externalRefs,
  isDuplicateEntryError,
  sessions,
  timeEntries,
  userApiCredentials,
  users,
  type Db,
  type Tx,
} from '@rr/db';
import { AppError, idInput } from '@rr/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../commands/bus.js';

/** A column that points at `users.id`, as `table.column`. */
type UserReference = { table: string; column: string };

/** Row counts by `table.column`. */
type Counts = Record<string, number>;

/** Tables whose rows are a person's own access, handled before the move instead of moved. */
const NOT_MOVED = new Set(['sessions', 'api_tokens', 'user_api_credentials']);

/** Every single-column foreign key to `users.id`, read from PostgreSQL's catalog. */
async function userReferences(tx: Tx | Db): Promise<UserReference[]> {
  const result = await tx.execute<{ table: string; column: string }>(sql`
    select referencing.relname as "table", attribute.attname as "column"
    from pg_constraint as foreign_key
    join pg_class as referencing on referencing.oid = foreign_key.conrelid
    join pg_attribute as attribute
      on attribute.attrelid = foreign_key.conrelid and attribute.attnum = foreign_key.conkey[1]
    where foreign_key.contype = 'f'
      and foreign_key.confrelid = 'users'::regclass
      and cardinality(foreign_key.conkey) = 1
    order by 1, 2`);
  return result.rows.filter((reference) => !NOT_MOVED.has(reference.table));
}

const nameOf = ({ table, column }: UserReference) => `${table}.${column}`;

/** How many rows point at `userId`, by `table.column`; references with none are left out. */
export async function previewMerge(db: Db, userId: string): Promise<Counts> {
  const counts: Counts = {};
  for (const reference of await userReferences(db)) {
    const result = await db.execute<{ count: number }>(sql`
      select count(*)::int as count from ${sql.identifier(reference.table)}
      where ${sql.identifier(reference.column)} = ${userId}`);
    const count = result.rows[0]!.count;
    if (count > 0) counts[nameOf(reference)] = count;
  }
  return counts;
}

/**
 * Points each row of `reference` from the duplicate to the person who stays, one row at a time:
 * a row the person who stays already has (a unique key says so) is dropped instead.
 */
async function moveRows(tx: Tx, reference: UserReference, duplicateId: string, keptId: string) {
  const table = sql.identifier(reference.table);
  const column = sql.identifier(reference.column);
  const rows = await tx.execute<{ row: string }>(
    sql`select ctid::text as row from ${table} where ${column} = ${duplicateId}`,
  );
  let moved = 0;
  let alreadyThere = 0;
  for (const { row } of rows.rows) {
    const atRow = sql`ctid = ${row}::tid`;
    try {
      // A savepoint: PostgreSQL aborts the whole transaction on a failed statement otherwise.
      await tx.transaction((savepoint) =>
        savepoint.execute(sql`update ${table} set ${column} = ${keptId} where ${atRow}`),
      );
      moved += 1;
    } catch (error) {
      if (!isDuplicateEntryError(error)) throw error;
      await tx.execute(sql`delete from ${table} where ${atRow}`);
      alreadyThere += 1;
    }
  }
  return { moved, alreadyThere };
}

/** The two people, locked for the merge; refuses what may not be merged (module comment). */
async function readPeople(tx: Tx, companyId: string, duplicateId: string, keptId: string) {
  if (duplicateId === keptId) throw new AppError('merge_same_person', 422);
  const people = await tx
    .select()
    .from(users)
    .where(and(eq(users.companyId, companyId), sql`${users.id} in (${duplicateId}, ${keptId})`))
    .for('update');
  const duplicate = people.find((person) => person.id === duplicateId);
  const kept = people.find((person) => person.id === keptId);
  if (!duplicate || !kept) throw new AppError('merge_person_not_found', 404);
  if (duplicate.isActive) throw new AppError('merge_duplicate_active', 422);
  const [running] = await tx
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, duplicateId), isNotNull(timeEntries.runningUserId)))
    .limit(1);
  if (running) throw new AppError('merge_duplicate_running', 422);
  const [token] = await tx.select().from(apiTokens).where(eq(apiTokens.userId, duplicateId));
  const [credentials] = await tx
    .select()
    .from(userApiCredentials)
    .where(eq(userApiCredentials.userId, duplicateId));
  if (duplicate.isBot || token || credentials) {
    throw new AppError('merge_duplicate_has_credentials', 422);
  }
  return { duplicate, kept };
}

export const mergePeople = defineCommand({
  name: 'maintenance.merge_people',
  input: z.strictObject({ duplicateId: idInput, keptId: idInput }),
  async run(tx, ctx, input, io) {
    const { duplicateId, keptId } = input;
    const { duplicate } = await readPeople(tx, ctx.actor.companyId, duplicateId, keptId);

    await tx.delete(sessions).where(eq(sessions.userId, duplicateId));
    const moved: Counts = {};
    const alreadyThere: Counts = {};
    for (const reference of await userReferences(tx)) {
      const counts = await moveRows(tx, reference, duplicateId, keptId);
      if (counts.moved > 0) moved[nameOf(reference)] = counts.moved;
      if (counts.alreadyThere > 0) alreadyThere[nameOf(reference)] = counts.alreadyThere;
    }
    // The duplicate's Runrun.it account is the same person: a later import finds who stays.
    await tx
      .update(externalRefs)
      .set({ internalId: keptId, updatedAt: ctx.now })
      .where(
        and(
          eq(externalRefs.companyId, ctx.actor.companyId),
          eq(externalRefs.internalId, duplicateId),
        ),
      );
    await tx.delete(users).where(eq(users.id, duplicateId));

    io.emit({
      type: 'user.merged',
      entityType: 'user',
      entityId: duplicateId,
      payload: {
        before: { username: duplicate.username, name: duplicate.name },
        keptId,
        moved,
        alreadyThere,
      },
    });
    return { moved, alreadyThere };
  },
});
