// Meu perfil's profile fields (Fuso horário) between the API's shape and the `users` columns,
// shared by Meu perfil (my-profile.ts) and Configurações › Usuários (user-edit.ts), so both read,
// compare and write them the same way. Cargo, Telefone, Data de nascimento and Na empresa desde
// were taken out again (user request 2026-11-29, migration 0038).
import { users, type Tx } from '@rr/db';
import { photoUrlOf } from '@rr/shared';
import { eq } from 'drizzle-orm';

/** The profile fields as the API and the `user.updated` event say them. */
export type ProfileFields = {
  timeZone: string | null;
};

export const PROFILE_FIELD_NAMES = ['timeZone'] as const satisfies readonly (keyof ProfileFields)[];

/** The columns to select for `profileFieldsOf` and `photoUrlFor`. */
export const profileColumns = {
  id: users.id,
  timeZone: users.timeZone,
  avatarFileKey: users.avatarFileKey,
};

/** The row's profile fields in the API's shape. */
export function profileFieldsOf(row: ProfileFields): ProfileFields {
  return { timeZone: row.timeZone };
}

/** The profile fields plus where the photo is, as `userResponse` and `myProfileResponse` show them. */
export function profileResponseOf(
  row: ProfileFields & { id: string; avatarFileKey: string | null },
): ProfileFields & { photoUrl: string | null } {
  return { ...profileFieldsOf(row), photoUrl: photoUrlOf(row.id, row.avatarFileKey) };
}

/** Only the profile fields among `changes` (the rest of a body is somebody else's business). */
export function pickProfileFields(changes: Partial<ProfileFields>): Partial<ProfileFields> {
  const picked: Partial<ProfileFields> = {};
  for (const name of PROFILE_FIELD_NAMES) {
    if (changes[name] !== undefined) picked[name] = changes[name];
  }
  return picked;
}

/** The person's profile fields, read inside the transaction (the row is already locked). */
export async function readProfileFields(tx: Tx, userId: string): Promise<ProfileFields> {
  const [row] = await tx.select(profileColumns).from(users).where(eq(users.id, userId));
  return profileFieldsOf(row!);
}
