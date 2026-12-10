// Runrun.it ids to ours (design: time reimport, section 2): tasks, people and stages through what
// the import stored in `external_refs`, and the owner's mapping file for people it does not know.
// Nobody is created here: "we should have all users; if any is missing I can match" (owner,
// 2026-12-10).
import { readFile } from 'node:fs/promises';
import { users, type Db } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import { importedIds } from '../imported-rows.js';

export type RunrunitIds = {
  tasks: Map<number, string>;
  users: Map<string, string>;
  stages: Map<number, string>;
};

const byNumber = (ids: Map<string, string>) =>
  new Map([...ids].map(([externalId, internalId]) => [Number(externalId), internalId]));

/** Our tasks, people and stages by Runrun.it id; `peopleMapping` adds to (and wins over) people. */
export async function loadIds(
  db: Db,
  companyId: string,
  peopleMapping: ReadonlyMap<string, string>,
): Promise<RunrunitIds> {
  return db.transaction(async (tx) => {
    const people = await importedIds(tx, companyId, 'user');
    for (const [runrunitId, userId] of peopleMapping) people.set(runrunitId, userId);
    return {
      tasks: byNumber(await importedIds(tx, companyId, 'task')),
      users: people,
      stages: byNumber(await importedIds(tx, companyId, 'board_stage')),
    };
  });
}

/**
 * The owner's mapping file: CSV with the header `runrunit_id,username`, one person a line. Refuses
 * (naming the line) a username nobody in the company has, and a bot, which never has time.
 */
export async function readPeopleMapping(
  file: string,
  db: Db,
  companyId: string,
): Promise<Map<string, string>> {
  const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
  if ((lines[0] ?? '').trim() !== 'runrunit_id,username') {
    throw new Error(`${file}: the first line must be runrunit_id,username`);
  }
  const mapping = new Map<string, string>();
  for (const [index, text] of lines.entries()) {
    if (index === 0 || text.trim() === '') continue;
    const [runrunitId, username] = text.split(',').map((value) => value.trim());
    if (!runrunitId || !username)
      throw new Error(`${file} line ${index + 1}: expected runrunit_id,username`);
    const [person] = await db
      .select({ id: users.id, isBot: users.isBot })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.username, username)));
    if (!person) throw new Error(`${file} line ${index + 1}: nobody has the username ${username}`);
    if (person.isBot) throw new Error(`${file} line ${index + 1}: ${username} is a bot`);
    mapping.set(runrunitId, person.id);
  }
  return mapping;
}
