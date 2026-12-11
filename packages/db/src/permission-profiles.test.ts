// Permission profile rows and their reach (docs/permissions.md): what is stored in
// `permission_profile_grants`, how it is read back, and how the readable view shows it.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from './client.js';
import {
  grantsOfProfile,
  insertBuiltInProfiles,
  permissionsOfUser,
} from './permission-profiles.js';
import { companies, permissionProfileGrants, permissionProfiles, users } from './schema/index.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
const companyId = newId();
const profileId = newId();
const now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  await db.insert(companies).values({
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

test('a reach its key does not offer reads as the key’s narrowest, never its widest', async () => {
  await db.execute(sql`DELETE FROM permission_profile_grants WHERE profile_id = ${profileId}`);
  await storeGrant('boards.archive', 'own');
  await storeGrant('people.edit', 'own');
  // A switch that is simply on or off has no reach to narrow to.
  await storeGrant('tasks.create', 'team');

  const grants = await grantsOfProfile(db, profileId);

  expect(grants).toHaveLength(3);
  expect(grants).toContainEqual({ key: 'boards.archive', reach: 'administered' });
  expect(grants).toContainEqual({ key: 'people.edit', reach: 'team' });
  expect(grants).toContainEqual({ key: 'tasks.create', reach: null });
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

test('built-in profiles store the reach of every switch that has one, as converted ones do', async () => {
  const otherCompany = newId();
  await db
    .insert(companies)
    .values({ id: otherCompany, name: 'Beta', timezone: 'UTC', createdAt: now, updatedAt: now });
  await insertBuiltInProfiles(db, otherCompany, now);

  const rows = await db.execute<{ permission_key: string; reach: string }>(
    sql`SELECT DISTINCT permission_key, reach FROM permission_profile_grants WHERE company_id = ${otherCompany} AND reach IS NOT NULL ORDER BY permission_key`,
  );

  expect(rows.rows).toEqual([
    { permission_key: 'boards.edit_settings', reach: 'administered' },
    { permission_key: 'boards.edit_stages', reach: 'administered' },
    { permission_key: 'boards.manage_members', reach: 'administered' },
    { permission_key: 'boards.manage_rules', reach: 'administered' },
    { permission_key: 'tasks.assign', reach: 'all' },
    { permission_key: 'tasks.delete', reach: 'all' },
    { permission_key: 'tasks.edit', reach: 'all' },
    { permission_key: 'time.see_others', reach: 'all' },
  ]);
});

test('built-in profiles are written as already holding reaches, so the conversion skips them', async () => {
  const thirdCompany = newId();
  await db
    .insert(companies)
    .values({ id: thirdCompany, name: 'Gama', timezone: 'UTC', createdAt: now, updatedAt: now });
  await insertBuiltInProfiles(db, thirdCompany, now);

  const rows = await db.execute<{ has_reaches: boolean }>(
    sql`SELECT has_reaches FROM permission_profiles WHERE company_id = ${thirdCompany}`,
  );

  expect(rows.rows.map((row) => row.has_reaches)).toEqual([true, true, true, true]);
});

test('a profile stored before this column is marked as not yet holding reaches', async () => {
  const [row] = await db
    .select({ hasReaches: permissionProfiles.hasReaches })
    .from(permissionProfiles)
    .where(sql`${permissionProfiles.id} = ${profileId}`);

  expect(row?.hasReaches).toBe(false);
});

test('permissionsOfUser carries each stored reach, and leaves a switch without one to its widest', async () => {
  await db.execute(sql`DELETE FROM permission_profile_grants WHERE profile_id = ${profileId}`);
  await storeGrant('tasks.delete', 'team');
  await storeGrant('people.edit', null);
  await storeGrant('tasks.create', null);
  const userId = newId();
  await db.insert(users).values({
    id: userId,
    companyId,
    profileId,
    username: 'pessoa-com-alcance',
    name: 'Pessoa',
    role: 'member',
    createdAt: now,
    updatedAt: now,
  });

  const holder = await permissionsOfUser(db, companyId, userId);

  expect([...(holder?.permissions ?? [])].sort()).toEqual([
    'people.edit',
    'tasks.create',
    'tasks.delete',
  ]);
  expect(holder?.reaches).toEqual({ 'tasks.delete': 'team' });
});
