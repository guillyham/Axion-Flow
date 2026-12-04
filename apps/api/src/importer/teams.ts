// Imports the teams and who is in them from Runrun.it (GET /teams; spec §10).
//
// A team's members are its `user_ids`; its `leader_id` is its manager. Members are only ever
// added: someone who left a team in Runrun.it stays in it here, because we have no event yet
// for taking a person off a team. People not imported (outside the token owner's view) are left
// out of the team, and so are inactive people: a former person (`former-people.ts`) joins no
// team, whichever entity happened to bring them in first.
import { teamMembers, teams, users, type Tx } from '@rr/db';
import { cleanText, newId } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { changedFields } from '../commands/changes.js';
import {
  addImportedId,
  importedText,
  externalIdsOf,
  importedIds,
  noCounts,
  skip,
  SOURCE,
  type ImportCounts,
} from './imported-rows.js';

const ENTITY_TYPE = 'team';

/** One team as GET /teams returns it (only the fields we use). */
export const runrunitTeam = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  leader_id: z.string().nullable().optional(),
  user_ids: z.array(z.string()).nullable().optional(),
});

export type RunrunitTeam = z.output<typeof runrunitTeam>;

type TeamRow = typeof teams.$inferSelect;

/** Our ids of the active imported people among `externalIds`, by Runrun.it id. */
async function activePeople(
  tx: Tx,
  companyId: string,
  externalIds: string[],
): Promise<Map<string, string>> {
  const imported = await importedIds(tx, companyId, 'user', externalIds);
  if (imported.size === 0) return imported;
  const active = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, [...imported.values()]), eq(users.isActive, true)));
  const activeIds = new Set(active.map((person) => person.id));
  return new Map([...imported].filter(([, userId]) => activeIds.has(userId)));
}

async function lockTeams(tx: Tx, ids: string[]): Promise<Map<string, TeamRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(teams).where(inArray(teams.id, ids)).for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

/** The team here: created, renamed or left as it is. Returns its id and what happened. */
async function importTeamRow(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  team: RunrunitTeam,
  existing: TeamRow | undefined,
): Promise<{ teamId: string; outcome: 'created' | 'updated' | 'unchanged' }> {
  const externalId = String(team.id);
  const fields = { name: importedText(team.name, 255) };
  if (!existing) {
    const teamId = newId();
    await tx.insert(teams).values({
      id: teamId,
      companyId: ctx.actor.companyId,
      ...fields,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    await addImportedId(tx, ctx, ENTITY_TYPE, externalId, teamId);
    io.emit({
      type: 'team.imported',
      entityType: ENTITY_TYPE,
      entityId: teamId,
      payload: { source: SOURCE, externalId, before: null, after: fields },
    });
    return { teamId, outcome: 'created' };
  }
  const { before, after, changed } = changedFields(existing, fields);
  if (!changed) return { teamId: existing.id, outcome: 'unchanged' };
  await tx
    .update(teams)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(teams.id, existing.id));
  io.emit({
    type: 'team.imported',
    entityType: ENTITY_TYPE,
    entityId: existing.id,
    payload: { source: SOURCE, externalId, before, after },
  });
  return { teamId: existing.id, outcome: 'updated' };
}

/** Adds the team's Runrun.it members who are not in it yet. Returns whether anyone was added. */
async function addMissingMembers(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  teamId: string,
  team: RunrunitTeam,
  userIds: Map<string, string>,
): Promise<boolean> {
  const present = await tx
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId));
  const already = new Set(present.map((member) => member.userId));
  let added = false;
  for (const externalUserId of team.user_ids ?? []) {
    const userId = userIds.get(externalUserId);
    if (!userId || already.has(userId)) continue;
    const isManager = team.leader_id === externalUserId;
    await tx.insert(teamMembers).values({
      teamId,
      userId,
      companyId: ctx.actor.companyId,
      isManager,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    already.add(userId);
    added = true;
    io.emit({
      type: 'team.member_added',
      entityType: ENTITY_TYPE,
      entityId: teamId,
      payload: { after: { userId, isManager } },
    });
  }
  return added;
}

/**
 * Creates or updates the teams of one GET /teams page and adds their missing members. Input:
 * `{ records }`. Emits `team.imported` per created or renamed team and `team.member_added` per
 * person added. A team counts as updated when it was renamed or gained members.
 */
export const importTeamsCommand = defineCommand({
  name: 'teams.import',
  input: z.strictObject({ records: z.array(runrunitTeam) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const ourIds = await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(input.records));
    const rows = await lockTeams(tx, [...ourIds.values()]);
    const memberIds = input.records.flatMap((team) => team.user_ids ?? []);
    const userIds = await activePeople(tx, companyId, memberIds);

    for (const team of input.records) {
      if (cleanText(team.name) === '') {
        skip(counts, `team ${team.id}: no name`);
        continue;
      }
      const existing = rows.get(ourIds.get(String(team.id)) ?? '');
      const { teamId, outcome } = await importTeamRow(tx, ctx, io, team, existing);
      const membersAdded = await addMissingMembers(tx, ctx, io, teamId, team, userIds);
      counts[outcome === 'unchanged' && membersAdded ? 'updated' : outcome] += 1;
    }
    return counts;
  },
});
