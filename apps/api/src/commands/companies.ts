import { companies, defaultGrantsOf, insertBuiltInProfiles } from '@rr/db';
import {
  AppError,
  nameInput,
  BUILT_IN_PROFILES,
  permissionKeyList,
  reachesByKey,
  type Actor,
  type BuiltInRole,
} from '@rr/shared';
import { z } from 'zod';
import { defineCommand } from './bus.js';

/**
 * The actor for work nobody is logged in for (the seed script, later the scheduler).
 * `companyId` is the company the work belongs to; its events are stored under it.
 */
export function systemActor(companyId: string): Actor {
  return { kind: 'system', id: 'system', companyId, userId: null, role: null };
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates a company. Only the system may. The company's id is the actor's `companyId`
 * (the `company.created` event is stored under it), so the caller picks the id:
 *
 *     const companyId = newId();
 *     await executeCommand(db, { actor: systemActor(companyId), now }, createCompany, { name, timezone });
 */
export const createCompany = defineCommand({
  name: 'companies.create',
  input: z.strictObject({
    name: nameInput,
    timezone: z
      .string()
      .max(64)
      .refine(isTimeZone, 'must be an IANA time zone, like America/Sao_Paulo'),
  }),
  async run(tx, ctx, input, io) {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);

    const company = { id: ctx.actor.companyId, name: input.name, timezone: input.timezone };
    await tx.insert(companies).values({ ...company, createdAt: ctx.now, updatedAt: ctx.now });
    io.emit({
      type: 'company.created',
      entityType: 'company',
      entityId: company.id,
      payload: { after: { name: company.name, timezone: company.timezone } },
    });
    // Every company starts with the four built-in permission profiles (spec §23).
    const profileIds = await insertBuiltInProfiles(tx, company.id, ctx.now);
    for (const [role, profileId] of Object.entries(profileIds)) {
      const grants = defaultGrantsOf(role as BuiltInRole);
      const reaches = reachesByKey(grants);
      io.emit({
        type: 'permission_profile.created',
        entityType: 'permission_profile',
        entityId: profileId,
        payload: {
          after: {
            ...BUILT_IN_PROFILES[role as BuiltInRole],
            grants: role === 'admin' ? [...permissionKeyList] : grants.map((grant) => grant.key),
            ...(Object.keys(reaches).length === 0 ? {} : { reaches }),
            builtInRole: role as BuiltInRole,
          },
        },
      });
    }
    return company;
  },
});
