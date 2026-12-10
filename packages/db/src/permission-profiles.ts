// Reading and seeding permission profiles (spec §23). What a profile *means* (the catalogue and
// `can`) lives in `@rr/shared`; this module only knows the rows: which profile a person is bound
// to, which switches it has on, and the four built-in profiles every company starts with.
//
// Seeding is a helper, not a command: `companies.create` calls it inside its own transaction, so
// the company and its profiles are written, and logged, together.
import {
  BUILT_IN_PROFILES,
  builtInRoles,
  DEFAULT_GRANTS,
  isPermissionKey,
  newId,
  SETUP_ACCOUNT_PERMISSIONS,
  type BuiltInRole,
  type PermissionHolder,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { Db, Tx } from './client.js';
import { permissionProfileGrants, permissionProfiles, users } from './schema/index.js';

type Queryable = Db | Tx;

/** The built-in profile ids of a company, by the role they were made for. */
export type BuiltInProfileIds = Record<BuiltInRole, string>;

/** The grants a built-in profile is created with. Administrador has none: it has everything. */
export function defaultGrantsOf(role: BuiltInRole): readonly string[] {
  return role === 'admin' ? [] : DEFAULT_GRANTS[role];
}

/**
 * Writes the four built-in profiles of a new company, with their default grants, and returns
 * their ids. For a company that has none yet.
 */
export async function insertBuiltInProfiles(
  db: Queryable,
  companyId: string,
  now: Date,
): Promise<BuiltInProfileIds> {
  const ids = {} as BuiltInProfileIds;
  for (const role of builtInRoles) {
    const id = newId();
    ids[role] = id;
    const { name, description } = BUILT_IN_PROFILES[role];
    await db.insert(permissionProfiles).values({
      id,
      companyId,
      name,
      description,
      builtInRole: role,
      createdAt: now,
      updatedAt: now,
    });
    const grants = defaultGrantsOf(role);
    if (grants.length > 0) {
      await db.insert(permissionProfileGrants).values(
        grants.map((permissionKey) => ({
          profileId: id,
          companyId,
          permissionKey,
          createdAt: now,
        })),
      );
    }
  }
  return ids;
}

/** The id of the company's built-in profile for `role`, or null when it has none. */
export async function builtInProfileId(
  db: Queryable,
  companyId: string,
  role: BuiltInRole,
): Promise<string | null> {
  const [row] = await db
    .select({ id: permissionProfiles.id })
    .from(permissionProfiles)
    .where(
      and(eq(permissionProfiles.companyId, companyId), eq(permissionProfiles.builtInRole, role)),
    );
  return row?.id ?? null;
}

/** The switches that are on in a profile, as stored. Keys no longer in the catalogue are left out. */
export async function grantsOfProfile(db: Queryable, profileId: string): Promise<string[]> {
  const rows = await db
    .select({ key: permissionProfileGrants.permissionKey })
    .from(permissionProfileGrants)
    .where(eq(permissionProfileGrants.profileId, profileId));
  return rows.map((row) => row.key).filter(isPermissionKey);
}

/**
 * What a person's profile allows, read now (so a change to the profile applies on the very next
 * check, spec §23). A person of another company, or none → null.
 */
export async function permissionsOfUser(
  db: Queryable,
  companyId: string,
  userId: string,
): Promise<
  (PermissionHolder & { profileId: string; profileName: string; isSetupAccount: boolean }) | null
> {
  const [row] = await db
    .select({
      profileId: permissionProfiles.id,
      profileName: permissionProfiles.name,
      builtInRole: permissionProfiles.builtInRole,
      isReadOnly: permissionProfiles.isReadOnly,
      isSetupAccount: users.isSetupAccount,
    })
    .from(users)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
    .where(and(eq(users.id, userId), eq(users.companyId, companyId)));
  if (!row) return null;
  // The installer's admin: Administrador on paper, people management only in fact.
  if (row.isSetupAccount) {
    return {
      profileId: row.profileId,
      profileName: row.profileName,
      isAdministrator: false,
      isSetupAccount: true,
      permissions: [...SETUP_ACCOUNT_PERMISSIONS],
      reaches: {},
    };
  }
  const isAdministrator = row.builtInRole === 'admin';
  const permissions =
    isAdministrator || row.isReadOnly ? [] : await grantsOfProfile(db, row.profileId);
  return {
    profileId: row.profileId,
    profileName: row.profileName,
    isAdministrator,
    isSetupAccount: false,
    permissions: permissions.filter(isPermissionKey),
    reaches: {},
  };
}
