// Former people: Runrun.it users deactivated there before the import (spec §10).
//
// Runrun.it's GET /users lists only active people, and GET /users/:id answers 404 for a
// deactivated one. Deactivating someone there hands their open tasks to a chosen person, but the
// tasks they created and the comments they wrote stay theirs. We keep that history with them
// rather than handing it to anybody: when a task or
// comment names somebody who was not imported, they are created here as a former person instead
// of being left out: inactive, with no email and no password, so they can never log in. Their
// name comes from the record that names them (`user_name`, `assignee_name`, `commenter_name`);
// with none, their Runrun.it id stands in, and the problems say so.
//
// They are linked through `external_refs` like everybody imported, so a re-run finds them and
// creates nobody twice, and if they show up in GET /users again (reactivated there), the people import
// updates that same row (`users.ts`).
import { users, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import type { CommandContext, CommandIO } from '../commands/bus.js';
import { profileForNewPerson } from '../commands/permission-profiles.js';
import { addImportedId, cut, importedIds, SOURCE, type ImportCounts } from './imported-rows.js';
import { freeUsername } from './users.js';

/** A Runrun.it user as a record names them: the id, and the name next to it when there is one. */
export type NamedPerson = { runrunitId: string; name: string | null | undefined };

/**
 * Our ids of the people, by Runrun.it id. Anyone not imported yet is created as a former person
 * first, once each, however many times the records name them.
 */
export async function ourPeople(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  counts: ImportCounts,
  people: NamedPerson[],
): Promise<Map<string, string>> {
  const runrunitIds = [...new Set(people.map((person) => person.runrunitId))];
  const ourIds = await importedIds(tx, ctx.actor.companyId, 'user', runrunitIds);
  for (const runrunitId of runrunitIds) {
    if (ourIds.has(runrunitId)) continue;
    const name = nameGiven(runrunitId, people);
    if (name === null) {
      counts.problems.push(
        `user ${runrunitId}: left Runrun.it and no record gives a name, so the Runrun.it id is the name`,
      );
    }
    ourIds.set(runrunitId, await createFormerPerson(tx, ctx, io, runrunitId, name ?? runrunitId));
  }
  return ourIds;
}

/** The first name any record gives the person, or null when none does. */
function nameGiven(runrunitId: string, people: NamedPerson[]): string | null {
  for (const person of people) {
    if (person.runrunitId !== runrunitId) continue;
    const name = cut((person.name ?? '').trim(), 255);
    if (name !== '') return name;
  }
  return null;
}

async function createFormerPerson(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  runrunitId: string,
  name: string,
): Promise<string> {
  // A member: Runrun.it no longer says what they were. Board memberships from their tasks are
  // never admin ones (`tasks.ts`), so an inactive person administers nothing.
  const after = {
    username: await freeUsername(tx, name, runrunitId),
    email: null,
    name,
    role: 'member' as const,
    profileId: await profileForNewPerson(tx, ctx.actor, 'member', undefined),
    isActive: false,
    locale: 'pt-BR',
  };
  const userId = newId();
  await tx.insert(users).values({
    id: userId,
    companyId: ctx.actor.companyId,
    ...after,
    passwordHash: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  await addImportedId(tx, ctx, 'user', runrunitId, userId);
  io.emit({
    type: 'user.imported',
    entityType: 'user',
    entityId: userId,
    payload: { source: SOURCE, externalId: runrunitId, isFormer: true, before: null, after },
  });
  return userId;
}
