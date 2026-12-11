// Permissions in the questions program: whose hours an answer adds up is read from the person's
// profile at each question, on the searches' own read-only connection. Every question here goes to
// the program itself, as the API passes it on.
import { createDb, permissionProfileGrants, permissionProfiles, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { convertProfilesOfEveryCompany } from '../maintenance/convert-profiles-to-reaches.js';
import { fakeEmbedder } from '../search/fake-embedder.js';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  testConfig,
  type TestApp,
} from '../test/helpers.js';
import { buildQuestionsApp } from './questions-app.js';
import { createQuestionDb } from './question-db.js';

let database: Awaited<ReturnType<typeof createTestDb>>;
let lightDb: Db;
let questionDb: Db;
let questions: FastifyInstance;
let api: TestApp;
let managerCookie: string;
let profileId: string;

beforeAll(async () => {
  database = await createTestDb();
  lightDb = createDb(database.url);
  questionDb = createQuestionDb(database.url);
  questions = await buildQuestionsApp({
    db: lightDb,
    questionDb,
    config: testConfig,
    embedder: fakeEmbedder(),
  });
  api = await buildTestApp({ db: database.db });

  const { admin, member } = await seedCompany(database.db);
  const manager = await createTestUser(database.db, admin, { role: 'manager', name: 'Gina' });
  const projectId = await createTestProject(database.db, admin);
  const adminCookie = await loginAs(api.app, admin);
  managerCookie = await loginAs(api.app, manager);
  const post = async (url: string, payload: object) => {
    const response = await api.app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      headers: { cookie: adminCookie },
      payload,
    });
    expect(response.statusCode, response.body).toBeLessThan(300);
    return response.body === '' ? null : response.json();
  };
  const board = await post('/boards', { name: 'Entregas', memberIds: [member.id, manager.id] });
  const task = await post('/tasks', { boardId: board.id, projectId, title: 'Tarefa comum' });
  // Márcio shares a team with Gina; Ana does not.
  const team = await post('/teams', { name: 'Desenvolvimento' });
  for (const person of [member, manager]) {
    await post(`/teams/${team.id}/members`, { userId: person.id });
  }
  const logged = [
    [admin.id, 4],
    [member.id, 2],
    [manager.id, 1],
  ] as const;
  for (const [userId, hours] of logged) {
    await post(`/tasks/${task.number}/time-entries`, {
      workedOn: '2026-11-10',
      durationSeconds: hours * 3600,
      userId,
    });
  }
  const [person] = await database.db
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, manager.id));
  profileId = person!.profileId!;
});

beforeEach(() => storeSeeOthers('all'));

afterAll(async () => {
  await api.close();
  await questions.close();
  await Promise.all([questionDb.$client.end(), lightDb.$client.end()]);
  await database.drop();
});

const ofSeeOthers = () =>
  and(
    eq(permissionProfileGrants.profileId, profileId),
    eq(permissionProfileGrants.permissionKey, 'time.see_others'),
  );

async function storeSeeOthers(reach: 'team' | 'all' | null) {
  await database.db.update(permissionProfileGrants).set({ reach }).where(ofSeeOthers());
}

async function totalsForManager() {
  const response = await questions.inject({
    method: 'GET',
    url: `/api/v1/ask?${new URLSearchParams({ q: 'quantas horas no quadro entregas?' })}`,
    headers: { cookie: managerCookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  const { hours, timeReach, people } = response.json().totals;
  return { hours, timeReach, people: people.map((person: { name: string }) => person.name) };
}

const EVERYBODY = { hours: 7, timeReach: 'all', people: ['Ana Admin', 'Márcio Membro', 'Gina'] };

test('Horas dos outros at "da equipe" adds up only the team’s hours, and a change counts at once', async () => {
  expect(await totalsForManager()).toEqual(EVERYBODY);
  await storeSeeOthers('team');
  expect(await totalsForManager()).toEqual({
    hours: 3,
    timeReach: 'team',
    people: ['Márcio Membro', 'Gina'],
  });
});

// It may start before the API has converted the profiles: the answers must not differ.
test('a profile not converted yet answers as it did before, and as it does once converted', async () => {
  await storeSeeOthers(null);
  await database.db
    .update(permissionProfiles)
    .set({ hasReaches: false })
    .where(eq(permissionProfiles.id, profileId));

  expect(await totalsForManager()).toEqual(EVERYBODY);

  await convertProfilesOfEveryCompany(database.db);
  const [stored] = await database.db
    .select({ reach: permissionProfileGrants.reach })
    .from(permissionProfileGrants)
    .where(ofSeeOthers());
  expect(stored).toEqual({ reach: 'all' });
  expect(await totalsForManager()).toEqual(EVERYBODY);
});

test('without the switch, only the asker’s own hours, converted or not', async () => {
  const removed = await database.db
    .delete(permissionProfileGrants)
    .where(ofSeeOthers())
    .returning();
  try {
    for (const hasReaches of [false, true]) {
      await database.db
        .update(permissionProfiles)
        .set({ hasReaches })
        .where(eq(permissionProfiles.id, profileId));
      expect(await totalsForManager()).toEqual({ hours: 1, timeReach: 'own', people: ['Gina'] });
    }
  } finally {
    await database.db.insert(permissionProfileGrants).values(removed);
  }
});
