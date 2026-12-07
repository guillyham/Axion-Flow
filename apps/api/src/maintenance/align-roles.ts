// Puts every person's `users.role` back in step with their permission profile, by the rule new
// changes follow (commands/permission-profiles.ts `roleOnProfile`): a built-in profile's own role,
// and never `admin` off the Administrador profile. Rows from before that rule may disagree: an
// administrator moved to a custom profile kept the `admin` role (hardening 2026-12-07),
// and people bound to Administrador before 2026-12-03 kept `member`.
//
// Administrator rights already come from the profile alone (visibility.ts, `permissionsOf`), so
// such a row grants nothing; the role is repaired so that what the database says, and what the
// report views and the screens show, agree with what the person may do. Each repair is the
// `user.profile_assigned` event Vincular pessoas writes, with the role on both sides, by the
// system. The API runs it as it starts (server.ts); a company whose roles all agree costs one
// read and writes nothing.
import { companies, permissionProfiles, users, type Db } from '@rr/db';
import { AppError } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { bindToProfile, roleOnProfile } from '../commands/permission-profiles.js';

/**
 * Repairs the role of each person of the actor's company whose role disagrees with their profile.
 * Only the system runs it. Returns the ids repaired.
 */
export const alignRolesWithProfiles = defineCommand({
  name: 'users.alignRolesWithProfiles',
  input: z.strictObject({}),
  async run(tx, ctx, _input, io): Promise<string[]> {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const people = await tx
      .select({
        id: users.id,
        profileId: users.profileId,
        role: users.role,
        builtInRole: permissionProfiles.builtInRole,
      })
      .from(users)
      .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
      .where(eq(users.companyId, ctx.actor.companyId))
      .for('update', { of: users });

    const repaired: string[] = [];
    for (const person of people) {
      if (roleOnProfile(person, person.role) === person.role) continue;
      const profile = { id: person.profileId, builtInRole: person.builtInRole };
      repaired.push(...(await bindToProfile(tx, ctx, io, profile, [person])));
    }
    return repaired;
  },
});

/** Runs `alignRolesWithProfiles` for every company. Returns how many people it repaired. */
export async function alignRolesOfEveryCompany(db: Db, now = new Date()): Promise<number> {
  const everyCompany = await db.select({ id: companies.id }).from(companies);
  let repaired = 0;
  for (const company of everyCompany) {
    const { result } = await executeCommand(
      db,
      { actor: systemActor(company.id), now },
      alignRolesWithProfiles,
      {},
    );
    repaired += result.length;
  }
  return repaired;
}
