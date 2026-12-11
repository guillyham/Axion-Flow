// Says, as the API starts, which permission profiles hold a switch that reaches replaced
// (`KEYS_REPLACED_BY_REACHES`) after their conversion to reaches. Only an older version of the API
// writes those, so one ran against this database after this version converted it. Their people
// are then missing what the old switch gave (nothing reads it any more), and the older version also
// saved the profile without reaches, which reads as the widest. Nothing is repaired here: what
// the profile should hold is the company's choice, and changing it in Perfis drops the old switches
// (docs/self-hosting.md, "Updating to the release with permission reach").
import { permissionProfileGrants, permissionProfiles, type Db } from '@rr/db';
import { KEYS_REPLACED_BY_REACHES } from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';

/** A converted profile with the replaced switches it holds: names only, nobody's data. */
export type ProfileWithReplacedKeys = { profile: string; keys: string[] };

export async function profilesWithReplacedKeys(db: Db): Promise<ProfileWithReplacedKeys[]> {
  const rows = await db
    .select({
      id: permissionProfiles.id,
      name: permissionProfiles.name,
      key: permissionProfileGrants.permissionKey,
    })
    .from(permissionProfileGrants)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, permissionProfileGrants.profileId))
    .where(
      and(
        eq(permissionProfiles.hasReaches, true),
        inArray(permissionProfileGrants.permissionKey, [...KEYS_REPLACED_BY_REACHES]),
      ),
    )
    .orderBy(asc(permissionProfiles.id), asc(permissionProfileGrants.permissionKey));
  const byProfile = new Map<string, ProfileWithReplacedKeys>();
  for (const { id, name, key } of rows) {
    const found = byProfile.get(id) ?? { profile: name, keys: [] };
    found.keys.push(key);
    byProfile.set(id, found);
  }
  return [...byProfile.values()];
}

/** Logs one error naming them, or nothing when there are none. */
export async function reportReplacedKeys(
  db: Db,
  log: { error: (details: object, message: string) => void },
): Promise<void> {
  const profiles = await profilesWithReplacedKeys(db);
  if (profiles.length === 0) return;
  log.error(
    { profiles },
    'permission profiles saved by an older version after their conversion to reaches: set their switches and reaches again in Perfis',
  );
}
