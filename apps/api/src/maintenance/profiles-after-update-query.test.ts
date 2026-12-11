// The query docs/self-hosting.md ("Updating to the release with permission reach") gives whoever
// updates, run as it is written there: before the conversion it says which profiles are left, and
// after it none is.
import { readFileSync } from 'node:fs';
import { permissionProfileGrants, permissionProfiles, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { seedCompany } from '../test/helpers.js';
import { convertProfilesOfEveryCompany } from './convert-profiles-to-reaches.js';

const guide = readFileSync(new URL('../../../../docs/self-hosting.md', import.meta.url), 'utf8');

let db: Db;
let drop: () => Promise<void>;
const now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop?.();
});

type Line = { profile: string; people_count: string; converted: string; permissions: string };

/** The answer of the guide's query, by profile. */
async function profilesAsListed(): Promise<Map<string, Line>> {
  const queries = [...guide.matchAll(/```sql\r?\n([\s\S]*?)```/g)].map((block) => block[1]!);
  const query = queries.find((each) => each.includes('report_permission_profiles'))!;
  const { rows } = await db.execute<Line>(sql.raw(query));
  return new Map(rows.map((row) => [row.profile, row]));
}

test('lists each profile with its people, its reaches and whether it was converted', async () => {
  const { company } = await seedCompany(db);
  const id = newId();
  const old = { companyId: company.id, createdAt: now };
  await db
    .insert(permissionProfiles)
    .values({ ...old, id, name: 'Perfil antigo', description: '', updatedAt: now });
  await db.insert(permissionProfileGrants).values(
    ['tasks.work_on_own', 'time.see_others'].map((permissionKey) => ({
      ...old,
      profileId: id,
      permissionKey,
    })),
  );

  const before = await profilesAsListed();
  expect(before.get('Perfil antigo')).toMatchObject({
    converted: 'NO',
    permissions: 'tasks.work_on_own, time.see_others',
  });

  await convertProfilesOfEveryCompany(db, now);
  const after = await profilesAsListed();
  expect([...after.values()].map((line) => line.converted)).not.toContain('NO');
  expect(after.get('Perfil antigo')).toMatchObject({
    converted: 'yes',
    permissions: expect.stringMatching(/tasks\.edit \(as próprias\), time\.see_others \(todas\)$/),
  });
  const member = after.get('Membro')!;
  expect(Number(member.people_count)).toBe(1);
  for (const text of ['tasks.edit (todas)', 'boards.edit_stages (os que administra)'])
    expect(member.permissions).toContain(text);
});
