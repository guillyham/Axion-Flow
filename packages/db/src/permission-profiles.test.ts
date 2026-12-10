// Permission profile rows and their reach (docs/permissions.md): what is stored in
// `permission_profile_grants`, how it is read back, and how the readable view shows it.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from './client.js';
import { grantsOfProfile, insertBuiltInProfiles } from './permission-profiles.js';
import { companies, permissionProfileGrants, permissionProfiles } from './schema/index.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
const companyId = newId();
const profileId = newId();
const now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  await db
    .insert(companies)
    .values({
      id: companyId,
      name: 'Acme',
      timezone: 'America/Sao_Paulo',
      createdAt: now,
      updatedAt: now,
    });
  await db.insert(permissionProfiles).values({
    id: profileId,
    companyId,
    name: 'Equipe',
    description: '',
    createdAt: now,
    updatedAt: now,
  });
});
afterAll(async () => {
  await drop();
});

async function storeGrant(permissionKey: string, reach: string | null) {
  await db.insert(permissionProfileGrants).values({
    profileId,
    companyId,
    permissionKey,
    reach: reach as never,
    createdAt: now,
  });
}

test('grantsOfProfile returns each stored key with its reach, and leaves out unknown keys', async () => {
  await storeGrant('tasks.delete', 'team');
  await storeGrant('tasks.create', null);
  await storeGrant('tasks.no_longer_exists', null);

  const grants = await grantsOfProfile(db, profileId);

  expect(grants).toHaveLength(2);
  expect(grants).toContainEqual({ key: 'tasks.delete', reach: 'team' });
  expect(grants).toContainEqual({ key: 'tasks.create', reach: null });
});

test('grantsOfProfile drops a reach its key does not offer, keeping the switch on', async () => {
  await db.execute(sql`DELETE FROM permission_profile_grants WHERE profile_id = ${profileId}`);
  await storeGrant('boards.archive', 'own');

  expect(await grantsOfProfile(db, profileId)).toEqual([{ key: 'boards.archive', reach: null }]);
});

test('the database refuses a reach that is not one of the four', async () => {
  await expect(storeGrant('tasks.edit', 'everyone')).rejects.toThrow();
});

test('report_permission_profiles shows the reach in words after the key', async () => {
  await db.execute(sql`DELETE FROM permission_profile_grants WHERE profile_id = ${profileId}`);
  await storeGrant('tasks.delete', 'team');
  await storeGrant('tasks.edit', 'own');
  await storeGrant('boards.archive', 'administered');
  await storeGrant('tasks.assign', 'all');
  await storeGrant('tasks.create', null);

  const result = await db.execute<{ permissions: string }>(
    sql`SELECT permissions FROM report_permission_profiles WHERE profile_id = ${profileId}`,
  );

  expect(result.rows[0]?.permissions).toBe(
    'boards.archive (os que administra), tasks.assign (todas), tasks.create, tasks.delete (da equipe), tasks.edit (as próprias)',
  );
});

test('built-in profiles are written with no reach, so every switch keeps its widest', async () => {
  const otherCompany = newId();
  await db
    .insert(companies)
    .values({ id: otherCompany, name: 'Beta', timezone: 'UTC', createdAt: now, updatedAt: now });
  await insertBuiltInProfiles(db, otherCompany, now);

  const rows = await db.execute<{ count: string }>(
    sql`SELECT count(*) FROM permission_profile_grants WHERE company_id = ${otherCompany} AND reach IS NOT NULL`,
  );

  expect(Number(rows.rows[0]?.count)).toBe(0);
});
