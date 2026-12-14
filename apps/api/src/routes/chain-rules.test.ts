// Delivery 1, task A8 (spec §22, changed 2026-11-28): a task's follow-up chain comes from the
// board's chain rules per task type, applied on create and on a type change (and, since 2026-12-11,
// to the tasks that exist when a rule is saved: chain-rule-updates.test.ts); a type's short name is the tag of its follow-ups' titles; a move into an
// aborted done stage never offers the next follow-up.
import { events, taskTypes, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let manager: TestUser;
let member: TestUser;
let guest: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'guest' | 'outsider', string>;
type Who = keyof typeof cookies;

let board: any;
let otherBoard: any;
let doneId: string;
let abortedId: string;
let projectId: string;
const types = {} as Record<
  'web' | 'mobile' | 'semRegra' | 'outraSemRegra' | 'revisao' | 'teste' | 'semSigla',
  string
>;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventsOfType(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function setRules(rules: object[], boardId: string = board.id): Promise<any> {
  const res = await call('manager', 'PUT', `/boards/${boardId}/chain-rules`, { rules });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** The board's usual rule: a web task is followed by Revisão (60 min), then Teste. */
const webRule = () => ({
  triggerTypeId: types.web,
  followups: [{ typeId: types.revisao, maxDurationMinutes: 60 }, { typeId: types.teste }],
});

async function newTask(body: object, boardId: string = board.id): Promise<any> {
  const res = await call('member', 'POST', '/tasks', { boardId, projectId, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

async function getTask(number: number): Promise<any> {
  return (await call('member', 'GET', `/tasks/${number}`)).body;
}

async function changeType(number: number, typeId: string | null): Promise<any> {
  const res = await call('member', 'PATCH', `/tasks/${number}`, { typeId });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return getTask(number);
}

async function move(number: number, stageId: string): Promise<any> {
  const res = await call('member', 'POST', `/tasks/${number}/move`, { stageId });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** The chain as type ids and durations, which is what a rule decides. */
function chainOf(task: any) {
  return task.chain.followups.map((item: any) => ({
    typeId: item.typeId,
    maxDurationMinutes: item.maxDurationMinutes,
  }));
}

const webChain = () => [
  { typeId: types.revisao, maxDurationMinutes: 60 },
  { typeId: types.teste, maxDurationMinutes: null },
];

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, manager, member, guest, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  // The manager creates both boards, so the manager is their admin; the member is not.
  board = (await call('manager', 'POST', '/boards', { name: 'Produto' })).body;
  otherBoard = (await call('manager', 'POST', '/boards', { name: 'Suporte' })).body;
  for (const target of [board, otherBoard]) {
    for (const user of [member, guest]) {
      const res = await call('manager', 'POST', `/boards/${target.id}/members`, {
        userId: user.id,
      });
      expect(res.status).toBe(201);
    }
  }
  const stage = async (body: object) => {
    const res = await call('manager', 'POST', `/boards/${board.id}/stages`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body;
  };
  // Abortada comes first among the done stages, so "Entregar" must skip it.
  abortedId = (await stage({ name: 'Abortada', timeBehaviour: 'done', isAborted: true })).id;
  doneId = (await stage({ name: 'Entregue', timeBehaviour: 'done' })).id;

  const companyId = admin.companyId;
  // As the importer brings them from Runrun.it: no short name, except the ones set here to show
  // the title tag. Rules take any type; only Homologação is chainable, for the `followups` sent
  // with POST /tasks, which still accept chainable types only (A2).
  const typeRow = async (name: string, shortName: string | null = null, isChainable = false) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  types.web = await typeRow('Implementação Web');
  types.mobile = await typeRow('Implementação Mobile');
  types.semRegra = await typeRow('Reunião');
  types.outraSemRegra = await typeRow('Pesquisa');
  types.revisao = await typeRow('Revisar o código', 'Revisão');
  types.teste = await typeRow('Testar funcionalidade', 'TESTE');
  types.semSigla = await typeRow('Homologação', null, true);
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('GET and PUT /boards/:id/chain-rules', () => {
  afterEach(async () => {
    await setRules([]);
  });

  test('a board without rules lists none', async () => {
    const res = await call('member', 'GET', `/boards/${board.id}/chain-rules`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  test('a board admin sets the rules; everyone who sees the board reads them, with names', async () => {
    const saved = await setRules([
      webRule(),
      { triggerTypeId: types.mobile, followups: [{ typeId: types.semSigla }] },
    ]);

    const expected = {
      items: [
        {
          triggerTypeId: types.mobile,
          triggerTypeName: 'Implementação Mobile',
          followups: [
            {
              typeId: types.semSigla,
              typeName: 'Homologação',
              shortName: null,
              workKind: null,
              maxDurationMinutes: null,
            },
          ],
        },
        {
          triggerTypeId: types.web,
          triggerTypeName: 'Implementação Web',
          followups: [
            {
              typeId: types.revisao,
              typeName: 'Revisar o código',
              shortName: 'Revisão',
              workKind: null,
              maxDurationMinutes: 60,
            },
            {
              typeId: types.teste,
              typeName: 'Testar funcionalidade',
              shortName: 'TESTE',
              workKind: null,
              maxDurationMinutes: null,
            },
          ],
        },
      ],
    };
    expect(saved).toEqual({ ...expected, tasksToUpdate: 0 });
    expect((await call('guest', 'GET', `/boards/${board.id}/chain-rules`)).body).toEqual(expected);
  });

  test('PUT replaces every rule of the board, and an empty list removes them', async () => {
    await setRules([webRule()]);
    await setRules([{ triggerTypeId: types.mobile, followups: [{ typeId: types.teste }] }]);
    const replaced = (await call('member', 'GET', `/boards/${board.id}/chain-rules`)).body;
    expect(replaced.items.map((rule: any) => rule.triggerTypeId)).toEqual([types.mobile]);

    await setRules([]);
    expect((await call('member', 'GET', `/boards/${board.id}/chain-rules`)).body).toEqual({
      items: [],
    });
  });

  test('the rules of one board do not show on another', async () => {
    await setRules([webRule()]);
    const res = await call('member', 'GET', `/boards/${otherBoard.id}/chain-rules`);
    expect(res.body).toEqual({ items: [] });
  });

  test('a change emits board.chain_rules_set with both sides; the same rules again emit nothing', async () => {
    const before = (await eventsOfType(board.id, 'board.chain_rules_set')).length;
    await setRules([webRule()]);
    await setRules([webRule()]);

    const emitted = (await eventsOfType(board.id, 'board.chain_rules_set')).slice(before);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.payload).toEqual({
      before: [],
      after: [{ triggerTypeId: types.web, followups: webChain() }],
    });
  });

  test('only board admins may change the rules; a hidden board is a 404', async () => {
    const body = { rules: [webRule()] };
    expect((await call('member', 'PUT', `/boards/${board.id}/chain-rules`, body)).status).toBe(403);
    expect((await call('guest', 'PUT', `/boards/${board.id}/chain-rules`, body)).status).toBe(403);
    expect((await call('outsider', 'PUT', `/boards/${board.id}/chain-rules`, body)).status).toBe(
      404,
    );
    expect((await call('outsider', 'GET', `/boards/${board.id}/chain-rules`)).status).toBe(404);
    expect((await call(null, 'GET', `/boards/${board.id}/chain-rules`)).status).toBe(401);
  });

  test.each([
    ['a trigger type twice', () => [webRule(), webRule()]],
    [
      'a follow-up type twice',
      () => [
        {
          triggerTypeId: types.web,
          followups: [{ typeId: types.teste }, { typeId: types.teste }],
        },
      ],
    ],
    ['a rule with no follow-ups', () => [{ triggerTypeId: types.web, followups: [] }]],
    [
      'the trigger type among its own follow-ups',
      () => [{ triggerTypeId: types.web, followups: [{ typeId: types.web }] }],
    ],
    [
      'six follow-ups',
      () => [
        {
          triggerTypeId: types.semRegra,
          followups: [
            types.web,
            types.mobile,
            types.outraSemRegra,
            types.revisao,
            types.teste,
            types.semSigla,
          ].map((typeId) => ({ typeId })),
        },
      ],
    ],
  ])('refuses %s with 400', async (_name, rules) => {
    const res = await call('manager', 'PUT', `/boards/${board.id}/chain-rules`, {
      rules: rules(),
    });
    expect(res.status).toBe(400);
  });

  test('a type that is not the company’s is a 404, and nothing changes', async () => {
    await setRules([webRule()]);
    const res = await call('manager', 'PUT', `/boards/${board.id}/chain-rules`, {
      rules: [{ triggerTypeId: types.web, followups: [{ typeId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }] }],
    });
    expect(res.status).toBe(404);
    const kept = (await call('member', 'GET', `/boards/${board.id}/chain-rules`)).body;
    expect(kept.items).toHaveLength(1);
  });
});

describe('the rule on create', () => {
  beforeAll(async () => {
    await setRules([webRule()]);
  });
  afterAll(async () => {
    await setRules([]);
  });

  test('with applyChainRule, a task of the trigger type gets the rule’s chain, all pending', async () => {
    const task = await newTask({ title: 'Tela de login', typeId: types.web, applyChainRule: true });
    expect(chainOf(task)).toEqual(webChain());
    expect(task.chain.followups.every((item: any) => item.task === null)).toBe(true);

    const [created] = await eventsOfType(task.id, 'task.created');
    expect((created!.payload as any).appliedChainRule).toBe(true);
    expect((created!.payload as any).after.followups).toEqual(
      task.chain.followups.map((item: any) => ({
        id: item.id,
        typeId: item.typeId,
        maxDurationMinutes: item.maxDurationMinutes,
      })),
    );
  });

  test('without applyChainRule, the rule applies as well', async () => {
    const task = await newTask({ title: 'Pela API', typeId: types.web });

    expect(chainOf(task)).toEqual(webChain());
    const [created] = await eventsOfType(task.id, 'task.created');
    expect((created!.payload as any).appliedChainRule).toBe(true);
  });

  test('applyChainRule false ("Seguir a automação" off) attaches nothing', async () => {
    const task = await newTask({
      title: 'Sem tarefas seguintes',
      typeId: types.web,
      applyChainRule: false,
    });
    expect(chainOf(task)).toEqual([]);

    const [created] = await eventsOfType(task.id, 'task.created');
    expect((created!.payload as any).appliedChainRule).toBe(false);
    expect((created!.payload as any).after.followups).toBeUndefined();
  });

  test('applyChainRule on a type without a rule, or with no type, gives no chain and says so', async () => {
    const meeting = await newTask({
      title: 'Alinhamento',
      typeId: types.semRegra,
      applyChainRule: true,
    });
    expect(chainOf(meeting)).toEqual([]);
    const [created] = await eventsOfType(meeting.id, 'task.created');
    expect((created!.payload as any).appliedChainRule).toBe(false);
    expect(chainOf(await newTask({ title: 'Sem tipo', applyChainRule: true }))).toEqual([]);
  });

  test('the rule is the board’s: the same type on another board gets no chain', async () => {
    const task = await newTask(
      { title: 'Outra tela', typeId: types.web, applyChainRule: true },
      otherBoard.id,
    );
    expect(chainOf(task)).toEqual([]);
  });

  test('when the rule is applied, its chain wins over the followups sent', async () => {
    const task = await newTask({
      title: 'Regra e lista',
      typeId: types.web,
      applyChainRule: true,
      followups: [{ typeId: types.semSigla, maxDurationMinutes: 15 }],
    });
    expect(chainOf(task)).toEqual(webChain());
  });

  test('without applyChainRule, the followups sent are the chain even when a rule exists', async () => {
    const task = await newTask({
      title: 'Pelo importador',
      typeId: types.web,
      followups: [{ typeId: types.semSigla, maxDurationMinutes: 15 }],
    });
    expect(chainOf(task)).toEqual([{ typeId: types.semSigla, maxDurationMinutes: 15 }]);
  });

  test('a clone onto the board gets the rule’s chain, unless applyChainRule is false', async () => {
    const original = await newTask({ title: 'Original', typeId: types.web }, otherBoard.id);
    const clone = async (body: object) => {
      const res = await call('member', 'POST', `/tasks/${original.number}/clone`, {
        boardId: board.id,
        stageId: board.stages[0].id,
        ...body,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return getTask(res.body.number);
    };

    const plain = await clone({ applyChainRule: false });
    expect(chainOf(plain)).toEqual([]);
    const [plainCreated] = await eventsOfType(plain.id, 'task.created');
    expect((plainCreated!.payload as any).appliedChainRule).toBe(false);

    const withRule = await clone({});
    expect(chainOf(withRule)).toEqual(webChain());
    const [ruleCreated] = await eventsOfType(withRule.id, 'task.created');
    expect((ruleCreated!.payload as any).appliedChainRule).toBe(true);
  });
});

describe('the rule on a type change', () => {
  beforeAll(async () => {
    await setRules([
      webRule(),
      { triggerTypeId: types.mobile, followups: [{ typeId: types.semSigla }] },
    ]);
  });
  afterAll(async () => {
    await setRules([]);
  });

  /** A task whose chain came from the board's rule for its type. */
  const ruleTask = (body: object) => newTask({ ...body, applyChainRule: true });

  test('a chain from a rule follows the new type’s rule while nothing is created', async () => {
    const task = await ruleTask({ title: 'Muda de tipo', typeId: types.web });
    const changed = await changeType(task.number, types.mobile);
    expect(chainOf(changed)).toEqual([{ typeId: types.semSigla, maxDurationMinutes: null }]);

    const [set] = await eventsOfType(task.id, 'task.chain_set');
    expect(set!.payload).toEqual({
      before: task.chain.followups.map((item: any) => ({
        id: item.id,
        typeId: item.typeId,
        maxDurationMinutes: item.maxDurationMinutes,
      })),
      after: [
        { id: changed.chain.followups[0].id, typeId: types.semSigla, maxDurationMinutes: null },
      ],
    });
  });

  test('a type without a rule takes the rule’s chain away', async () => {
    const task = await ruleTask({ title: 'Vira reunião', typeId: types.web });
    expect(chainOf(await changeType(task.number, types.semRegra))).toEqual([]);
  });

  test('a task of a type without a rule gets the chain when it changes to a trigger type', async () => {
    const task = await newTask({ title: 'Vira web', typeId: types.semRegra });
    expect(chainOf(await changeType(task.number, types.web))).toEqual(webChain());
  });

  test('a trigger-type task created without the rule stays without a chain on another trigger type', async () => {
    const task = await newTask({
      title: 'Web sem cadeia',
      typeId: types.web,
      applyChainRule: false,
    });
    expect(chainOf(await changeType(task.number, types.mobile))).toEqual([]);
    expect(await eventsOfType(task.id, 'task.chain_set')).toEqual([]);
  });

  test('a chain sent with the task, not the rule’s, stays on a change between trigger types', async () => {
    const task = await newTask({
      title: 'Cadeia própria',
      typeId: types.web,
      followups: [{ typeId: types.semSigla, maxDurationMinutes: 15 }],
    });
    const changed = await changeType(task.number, types.mobile);
    expect(chainOf(changed)).toEqual([{ typeId: types.semSigla, maxDurationMinutes: 15 }]);
  });

  test('a follow-up created stays on a type change; the steps after it are the new rule’s', async () => {
    const task = await ruleTask({
      title: 'Já encadeada',
      typeId: types.web,
      assigneeIds: [member.id],
    });
    const moved = await move(task.number, doneId);
    const created = await call('member', 'POST', `/followups/${moved.nextFollowup.id}/create`);
    expect(created.status).toBe(201);
    // A delivered task is read-only until reopened (finished-tasks.test.ts), so it goes back to
    // its first stage before its type changes.
    const reopened = await call('member', 'POST', `/tasks/${task.number}/move`, {
      stageId: task.stageId,
      reopenReason: { choice: 'change_requested' },
    });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);

    const changed = await changeType(task.number, types.mobile);
    expect(chainOf(changed)).toEqual([
      { typeId: types.revisao, maxDurationMinutes: 60 },
      { typeId: types.semSigla, maxDurationMinutes: null },
    ]);
    expect(changed.chain.followups[0].task.number).toBe(created.body.number);
  });

  test('between two types without a rule, the chain sent on create stays', async () => {
    const task = await newTask({
      title: 'Cadeia da API',
      typeId: types.semRegra,
      followups: [{ typeId: types.semSigla }],
    });
    const changed = await changeType(task.number, types.outraSemRegra);
    expect(chainOf(changed)).toEqual([{ typeId: types.semSigla, maxDurationMinutes: null }]);
  });

  test('a follow-up task gets no chain of its own when its type changes', async () => {
    const main = await ruleTask({ title: 'Principal', typeId: types.web });
    const moved = await move(main.number, doneId);
    const followup = (await call('member', 'POST', `/followups/${moved.nextFollowup.id}/create`))
      .body;

    const changed = await changeType(followup.number, types.mobile);
    expect(changed.chain.main.number).toBe(main.number);
    expect(chainOf(changed)).toEqual(webChain());
  });

  test('the bulk "Alterar tipo" follows the same rule', async () => {
    const fromRule = await ruleTask({ title: 'Em massa, da regra', typeId: types.web });
    const plain = await newTask({
      title: 'Em massa, sem regra',
      typeId: types.web,
      applyChainRule: false,
    });
    const res = await call('member', 'POST', '/tasks/bulk', {
      numbers: [fromRule.number, plain.number],
      action: { kind: 'setType', typeId: types.mobile },
    });
    expect(res.body.changed).toEqual([fromRule.number, plain.number]);
    expect(chainOf(await getTask(fromRule.number))).toEqual([
      { typeId: types.semSigla, maxDurationMinutes: null },
    ]);
    expect(chainOf(await getTask(plain.number))).toEqual([]);
  });
});

describe('PATCH /task-types/:id (short name)', () => {
  test('an admin sets the short name; a follow-up title uses it in capitals', async () => {
    const res = await call('admin', 'PATCH', `/task-types/${types.semSigla}`, {
      shortName: 'homolog',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      id: types.semSigla,
      name: 'Homologação',
      shortName: 'homolog',
    });

    const main = await newTask({
      title: 'Relatório',
      typeId: types.semRegra,
      followups: [{ typeId: types.semSigla }],
    });
    const moved = await move(main.number, doneId);
    expect(moved.nextFollowup.title).toBe(`[HOMOLOG] ${main.number} - Relatório`);

    const [updated] = await eventsOfType(types.semSigla, 'task_type.updated');
    expect(updated!.payload).toEqual({
      before: { shortName: null },
      after: { shortName: 'homolog' },
    });
  });

  test('without a short name the title uses the type’s name in capitals', async () => {
    expect(
      (await call('admin', 'PATCH', `/task-types/${types.semSigla}`, { shortName: null })).status,
    ).toBe(200);

    const main = await newTask({
      title: 'Painel',
      typeId: types.semRegra,
      followups: [{ typeId: types.semSigla }],
    });
    const moved = await move(main.number, doneId);
    expect(moved.nextFollowup.title).toBe(`[HOMOLOGAÇÃO] ${main.number} - Painel`);
  });

  test('a short name is trimmed, and the same value again emits nothing', async () => {
    const before = (await eventsOfType(types.teste, 'task_type.updated')).length;
    const res = await call('admin', 'PATCH', `/task-types/${types.teste}`, {
      shortName: ' TESTE ',
    });
    expect(res.body.shortName).toBe('TESTE');
    expect(await eventsOfType(types.teste, 'task_type.updated')).toHaveLength(before);
  });

  test('only admins may change it; an unknown type is a 404; an empty or long one a 400', async () => {
    const path = `/task-types/${types.teste}`;
    expect((await call('manager', 'PATCH', path, { shortName: 'X' })).status).toBe(403);
    expect((await call('member', 'PATCH', path, { shortName: 'X' })).status).toBe(403);
    expect(
      (await call('admin', 'PATCH', '/task-types/01ARZ3NDEKTSV4RRFFQ69G5FAV', { shortName: 'X' }))
        .status,
    ).toBe(404);
    expect((await call('admin', 'PATCH', path, { shortName: '  ' })).status).toBe(400);
    expect((await call('admin', 'PATCH', path, { shortName: 'X'.repeat(33) })).status).toBe(400);
    expect((await call('admin', 'PATCH', path, { isChainable: true })).status).toBe(400);
  });
});

describe('aborted stages', () => {
  beforeAll(async () => {
    await setRules([webRule()]);
  });
  afterAll(async () => {
    await setRules([]);
  });

  test('the board lists the stage as aborted', async () => {
    const detail = (await call('member', 'GET', `/boards/${board.id}`)).body;
    const flags = detail.stages.map((stage: any) => [stage.name, stage.isAborted]);
    expect(flags).toEqual([
      ['Backlog', false],
      ['Abortada', true],
      ['Entregue', false],
    ]);
  });

  test('moving a task there never offers the next follow-up; the chain stays pending', async () => {
    const task = await newTask({ title: 'Desistimos', typeId: types.web, applyChainRule: true });
    const moved = await move(task.number, abortedId);
    expect(moved.nextFollowup).toBeNull();

    const pending = (await getTask(task.number)).chain.followups[0];
    expect(pending.task).toBeNull();
    const created = await call('member', 'POST', `/followups/${pending.id}/create`);
    expect(created.status).toBe(201);
  });

  test('"Entregar" in bulk goes to the first done stage that is not aborted', async () => {
    const task = await newTask({ title: 'Entregar', typeId: types.web, applyChainRule: true });
    const res = await call('member', 'POST', '/tasks/bulk', {
      numbers: [task.number],
      action: { kind: 'deliver' },
    });
    expect(res.body.changed).toEqual([task.number]);
    expect(res.body.nextFollowups).toHaveLength(1);
    expect((await getTask(task.number)).stageId).toBe(doneId);
  });

  test('a bulk move into the aborted stage offers nothing', async () => {
    const task = await newTask({
      title: 'Abortar em massa',
      typeId: types.web,
      applyChainRule: true,
    });
    const res = await call('member', 'POST', '/tasks/bulk', {
      numbers: [task.number],
      action: { kind: 'move', boardId: board.id, stageId: abortedId },
    });
    expect(res.body.changed).toEqual([task.number]);
    expect(res.body.nextFollowups).toEqual([]);
  });

  test('only a done stage can be aborted', async () => {
    const created = await call('manager', 'POST', `/boards/${board.id}/stages`, {
      name: 'Fazendo',
      timeBehaviour: 'counting',
      isAborted: true,
    });
    expect(created.status).toBe(400);

    const away = await call('manager', 'PATCH', `/stages/${abortedId}`, {
      timeBehaviour: 'paused',
    });
    expect(away.status).toBe(400);
  });

  test('a stage is marked and unmarked aborted with PATCH, recorded in board.stage_updated', async () => {
    const res = await call('manager', 'PATCH', `/stages/${doneId}`, { isAborted: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.isAborted).toBe(true);
    const back = await call('manager', 'PATCH', `/stages/${doneId}`, { isAborted: false });
    expect(back.body.isAborted).toBe(false);

    const updates = await eventsOfType(board.id, 'board.stage_updated');
    expect(updates.slice(-2).map((event) => event.payload)).toEqual([
      { stageId: doneId, before: { isAborted: false }, after: { isAborted: true } },
      { stageId: doneId, before: { isAborted: true }, after: { isAborted: false } },
    ]);
  });
});

describe('the API document', () => {
  test('lists the chain-rule and task-type routes and the stage’s isAborted', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/boards/{id}/chain-rules'] ?? {}).sort()).toEqual([
      'get',
      'put',
    ]);
    expect(Object.keys(doc.paths['/api/v1/task-types/{id}'] ?? {})).toEqual(['patch']);
    const stage = JSON.stringify(doc.paths['/api/v1/stages/{id}'].patch.requestBody);
    expect(stage).toContain('isAborted');
  });
});
