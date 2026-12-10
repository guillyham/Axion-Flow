// Runrun.it ids to ours: tasks, people and stages through what the import stored in
// external_refs, and the owner's mapping file for people it does not know. Synthetic data only.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { externalRefs, users, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { createTestUser, seedCompany, type TestUser } from '../../test/helpers.js';
import { loadIds, readPeopleMapping } from './matching.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let admin: TestUser;
const files = useTempDir('time-reimport-matching');

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({ admin } = await seedCompany(db));
  companyId = admin.companyId;
});

afterEach(async () => {
  await drop();
});

async function linkRunrunit(entityType: string, externalId: string, internalId: string) {
  const now = new Date();
  await db.insert(externalRefs).values({
    id: newId(),
    companyId,
    source: 'runrunit',
    entityType,
    externalId,
    internalId,
    createdAt: now,
    updatedAt: now,
  });
}

async function mappingFile(lines: string[]) {
  const file = join(files.path, 'pessoas.csv');
  await writeFile(file, ['runrunit_id,username', ...lines].join('\n'));
  return file;
}

it('finds tasks, people and stages by their Runrun.it ids', async () => {
  const taskId = newId();
  const stageId = newId();
  await linkRunrunit('task', '9001', taskId);
  await linkRunrunit('user', 'ana-teste', admin.id);
  await linkRunrunit('board_stage', '77', stageId);
  const ids = await loadIds(db, companyId, new Map());
  expect(ids.tasks.get(9001)).toBe(taskId);
  expect(ids.users.get('ana-teste')).toBe(admin.id);
  expect(ids.stages.get(77)).toBe(stageId);
});

it("the owner's mapping file names people the import did not know", async () => {
  const person = await createTestUser(db, admin, { username: 'bruno-lima' });
  const mapping = await readPeopleMapping(
    await mappingFile(['bruno-teste,bruno-lima']),
    db,
    companyId,
  );
  expect(mapping.get('bruno-teste')).toBe(person.id);
  const ids = await loadIds(db, companyId, mapping);
  expect(ids.users.get('bruno-teste')).toBe(person.id);
});

it('refuses a mapping to a username nobody has, or to a bot', async () => {
  await expect(readPeopleMapping(await mappingFile(['x,ninguem']), db, companyId)).rejects.toThrow(
    /line 2.*ninguem/,
  );
  const bot = await createTestUser(db, admin, { username: 'robo' });
  await db.update(users).set({ isBot: true }).where(eq(users.id, bot.id));
  await expect(readPeopleMapping(await mappingFile(['x,robo']), db, companyId)).rejects.toThrow(
    /line 2.*bot/,
  );
});
