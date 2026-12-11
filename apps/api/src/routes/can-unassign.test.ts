// `canUnassign`: whether the reader may take off someone already there (a task's assignees, a chain
// step's planned person, a Planejamento row's), as Atribuir tarefas at their reach decides when
// they try (`assertMayAssign`). The people a board offers (`GET /boards/:id/people`) cannot say it:
// a teammate who was deactivated, or who left the board, is not offered there and may still be
// taken off. So each flag here is matched against what the server then does.
import { taskTypes } from '@rr/db';
import type { PermissionKey, PermissionReach } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { countQueries } from '../test/count-queries.js';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

type Person = { id: string; name: string; canUnassign?: boolean };
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

let t: TestApp;
let app: FastifyInstance;
let adminCookie: string;
let probeCookie: string;
let probeProfileId: string;
let projectId: string;
let boardId: string;
let ruledStageId: string;
let mainTypeId: string;
/** Three types a chain's steps can have; a rule creates the first one's task on another board. */
let stepTypeIds: string[];
/** Who is already there, by what they are to the probe. */
let people: { teammate: TestUser; deactivated: TestUser; offTheBoard: TestUser; other: TestUser };

const WHO = ['teammate', 'deactivated', 'offTheBoard', 'other'] as const;
type Who = (typeof WHO)[number];

const BASE: PermissionKey[] = ['tasks.create', 'tasks.edit'];
/** Atribuir tarefas at each setting, and whom it then lets the probe take off. */
const settings: { reach: PermissionReach | 'off'; allowed: readonly Who[] }[] = [
  { reach: 'off', allowed: [] },
  { reach: 'own', allowed: [] },
  { reach: 'team', allowed: ['teammate', 'deactivated', 'offTheBoard'] },
  { reach: 'all', allowed: WHO },
];

async function call(cookie: string, method: Method, path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(method: Method, path: string, payload?: object) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function setAssign(reach: PermissionReach | 'off'): Promise<void> {
  const isOn = reach !== 'off';
  await asAdmin('PATCH', `/permission-profiles/${probeProfileId}`, {
    grants: isOn ? [...BASE, 'tasks.assign'] : BASE,
    reaches: { 'tasks.edit': 'all', ...(isOn ? { 'tasks.assign': reach } : {}) },
  });
}

const asProbe = async (path: string) => {
  const res = await call(probeCookie, 'GET', path);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};

/** A task with `who` on it, a step of its own planned for each, and a planned Planejamento row. */
async function taskWith(who: readonly Who[], planned: Who): Promise<number> {
  const main = await asAdmin('POST', '/tasks', {
    boardId,
    projectId,
    title: 'Com gente',
    typeId: mainTypeId,
    assigneeIds: who.map((each) => people[each].id),
    followups: stepTypeIds.slice(0, Math.min(who.length, 3)).map((typeId) => ({ typeId })),
    followupDetails: stepTypeIds.slice(0, Math.min(who.length, 3)).map((typeId, index) => ({
      typeId,
      maxDurationMinutes: null,
      plannedAssigneeId: people[index === 0 ? planned : who[index]!].id,
    })),
  });
  await asAdmin('PUT', `/tasks/${main.number}/planned-assignees/${stepTypeIds[0]}`, {
    userId: people[planned].id,
  });
  return main.number;
}

/** Each kind of task is made while everyone may still be picked: then two of them leave. */
const tasksOf = new Map<string, number>();

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const { admin, member: probe } = await seedCompany(t.db);
  adminCookie = await loginAs(app, admin);
  projectId = await createTestProject(t.db, admin);
  const person = (name: string) => createTestUser(t.db, admin, { role: 'member', name });
  people = {
    teammate: await person('Da equipe'),
    deactivated: await person('Desativada'),
    offTheBoard: await person('Saiu do quadro'),
    other: await person('De outra equipe'),
  };
  const memberIds = [probe, ...Object.values(people)].map((each) => each.id);
  boardId = (await asAdmin('POST', '/boards', { name: 'Produto', memberIds })).id;
  const targetBoardId = (await asAdmin('POST', '/boards', { name: 'Destino', memberIds })).id;
  const team = await asAdmin('POST', '/teams', { name: 'Equipe da sonda' });
  for (const each of [probe, people.teammate, people.deactivated, people.offTheBoard])
    await asAdmin('POST', `/teams/${team.id}/members`, { userId: each.id });
  mainTypeId = (await asAdmin('POST', '/task-types', { name: 'Desenvolver' })).id;
  const names = ['Conferir', 'Testar', 'Publicar'];
  const stepTypes = await t.db
    .insert(taskTypes)
    .values(names.map((name) => ({ companyId: admin.companyId, name, isChainable: true })))
    .returning();
  stepTypeIds = names.map((name) => stepTypes.find((type) => type.name === name)!.id);
  ruledStageId = (await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Conferência' })).id;
  await asAdmin('POST', `/boards/${boardId}/automations`, {
    name: 'Conferir em outro quadro',
    isEnabled: true,
    triggerStageId: ruledStageId,
    taskTypeId: null,
    targetMode: 'fixed_board',
    targetNameStem: null,
    targetBoardId,
    createdTypeId: stepTypeIds[0],
    missingEstimatePolicy: 'create_and_warn',
  });
  const profile = await asAdmin('POST', '/permission-profiles', { name: 'Sonda', grants: BASE });
  probeProfileId = profile.id;
  await asAdmin('PUT', `/permission-profiles/${probeProfileId}/people`, { userIds: [probe.id] });
  probeCookie = await loginAs(app, probe);

  for (const { reach } of settings)
    for (const who of WHO) tasksOf.set(`${reach} ${who}`, await taskWith([who], who));
  tasksOf.set('few', await taskWith(['other'], 'other'));
  tasksOf.set('many', await taskWith(WHO, 'other'));

  await asAdmin('PATCH', `/users/${people.deactivated.id}`, { isActive: false });
  for (const id of [boardId, targetBoardId])
    await asAdmin('DELETE', `/boards/${id}/members/${people.offTheBoard.id}`);
});

afterAll(async () => {
  await t.close();
});

test('the deactivated and the one who left the board are on their tasks, and offered nowhere', async () => {
  const offered = (await asAdmin('GET', `/boards/${boardId}/people`)).userIds;
  for (const who of ['deactivated', 'offTheBoard'] as const) {
    expect(offered).not.toContain(people[who].id);
    const task = await asAdmin('GET', `/tasks/${tasksOf.get(`team ${who}`)}`);
    expect(task.assignees.map((each: Person) => each.id)).toEqual([people[who].id]);
  }
});

describe.each(settings)('Atribuir tarefas at $reach', ({ reach, allowed }) => {
  beforeEach(() => setAssign(reach));

  test.each(WHO)(
    'someone already there (%s): the flag is what the server then does',
    async (who) => {
      const number = tasksOf.get(`${reach} ${who}`)!;
      const isAllowed = allowed.includes(who);
      const { id, name } = people[who];
      const task = await asProbe(`/tasks/${number}`);
      const step = task.chain.followups[0];
      const row = (await asProbe(`/tasks/${number}/planning`)).groups[0].rows[0];

      const expected = { id, name, canUnassign: isAllowed };
      expect(task.assignees).toEqual([expected]);
      expect(step.plannedAssignee).toEqual(expected);
      expect(row.plannedAssignee).toEqual(expected);

      const tries = [
        await call(probeCookie, 'PATCH', `/tasks/${number}`, { assigneeIds: [] }),
        await call(probeCookie, 'PUT', `/followups/${step.id}/planned-assignee`, { userId: null }),
        await call(probeCookie, 'PUT', `/tasks/${number}/planned-assignees/${stepTypeIds[0]}`, {
          userId: null,
        }),
      ];
      const answers = tries.map((res) => (res.status < 300 ? 'done' : res.status));
      expect(answers).toEqual(tries.map(() => (isAllowed ? 'done' : 403)));
      const after = await asAdmin('GET', `/tasks/${number}`);
      expect(after.assignees).toHaveLength(isAllowed ? 0 : 1);
    },
  );
});

test('the flags cost the same queries however many people are there', async () => {
  await setAssign('team');
  // The lowest of some tries: the live relay may add its own queries to one, never take any away.
  const queriesFor = async (key: string, path = '') => {
    const counts: number[] = [];
    for (let attempt = 0; attempt < 5; attempt++)
      counts.push(await countQueries(t.db, () => asProbe(`/tasks/${tasksOf.get(key)}${path}`)));
    return Math.min(...counts);
  };

  expect(await queriesFor('many')).toBe(await queriesFor('few'));
  expect(await queriesFor('many', '/planning')).toBe(await queriesFor('few', '/planning'));
});
