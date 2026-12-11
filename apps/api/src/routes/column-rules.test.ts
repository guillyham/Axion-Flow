// Regras de colunas (user request 2026-11-29): a board's admins say what a task needs before it may
// enter a column ("Entregue exige anexo .sql"), and every way into the column enforces it: a drop
// or the stepper (`tasks.move`), Entregar (bulk deliver), play, and a move to another board.
// Someone with "Mover tarefas sem cumprir os requisitos" may move in anyway with an explicit
// override, which the task's history records.
import { events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let cookies: Record<'admin' | 'member', string>;
type Who = keyof typeof cookies;
type Reply = { status: number; body: any };

let boardId: string;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;
let backlog: { id: string };
let doing: { id: string };
let delivered: { id: string };
let webType: { id: string; name: string };
let dbType: { id: string; name: string };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(
  who: Who,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function newBoard(name: string, stages: [string, string][]) {
  const board = await ok('admin', 'POST', '/boards', { name });
  await ok('admin', 'POST', `/boards/${board.id}/members`, { userId: member.id });
  const created: Record<string, { id: string }> = { Backlog: board.stages[0] };
  for (const [stageName, timeBehaviour] of stages) {
    created[stageName] = await ok('admin', 'POST', `/boards/${board.id}/stages`, {
      name: stageName,
      timeBehaviour,
    });
  }
  return { id: board.id as string, stages: created };
}

/** A new task on the board, in the Backlog, created by the member. */
async function newTask(fields: object = {}, onBoard = boardId): Promise<any> {
  return ok('member', 'POST', '/tasks', {
    boardId: onBoard,
    projectId,
    title: 'Migrar a tabela',
    ...fields,
  });
}

/** Attaches a file to the task the way a browser's FormData sends it. */
async function attach(number: number, fileName: string): Promise<void> {
  const body = new FormData();
  body.append('file', new Blob(['select 1;'], { type: 'text/plain' }), fileName);
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie: cookies.member, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(res.statusCode, res.body).toBe(201);
}

const move = (who: Who, number: number, body: object) =>
  call(who, 'POST', `/tasks/${number}/move`, body);

async function stageOf(number: number): Promise<string> {
  return (await call('member', 'GET', `/tasks/${number}`)).body.stageId;
}

async function eventsOf(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** Replaces every column rule of the board with these. */
async function setRules(rules: object[], onBoard = boardId): Promise<any[]> {
  const current = await call('admin', 'GET', `/boards/${onBoard}/column-rules`);
  for (const rule of current.body.items) await ok('admin', 'DELETE', `/column-rules/${rule.id}`);
  let items: any[] = [];
  for (const rule of rules) {
    items = (await ok('admin', 'POST', `/boards/${onBoard}/column-rules`, rule)).items;
  }
  return items;
}

const sqlOnDelivered = () => ({
  stageId: delivered.id,
  requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
  taskTypeIds: null,
});

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  cookies = { admin: await loginAs(app, admin), member: await loginAs(app, member) };
  const board = await newBoard('Sprint 161', [
    ['Fazendo', 'counting'],
    ['Entregue', 'done'],
  ]);
  boardId = board.id;
  backlog = board.stages.Backlog!;
  doing = board.stages.Fazendo!;
  delivered = board.stages.Entregue!;
  webType = await ok('admin', 'POST', '/task-types', { name: 'Implementação Web' });
  dbType = await ok('admin', 'POST', '/task-types', { name: 'Banco de dados' });
});

afterAll(async () => {
  await t.close();
});

describe('the board admins keep the rules', () => {
  test('a rule is added, read back by column with its extensions in lower case', async () => {
    const created = await ok('admin', 'POST', `/boards/${boardId}/column-rules`, {
      stageId: delivered.id,
      requirement: { kind: 'attachment_extension', extensions: ['SQL', '.Zip', '.sql'] },
      taskTypeIds: [dbType.id, webType.id],
    });

    const { body } = await call('member', 'GET', `/boards/${boardId}/column-rules`);

    expect(body.items).toEqual(created.items);
    expect(body.items).toEqual([
      {
        id: expect.any(String),
        stageId: delivered.id,
        stageName: 'Entregue',
        requirement: { kind: 'attachment_extension', extensions: ['.sql', '.zip'] },
        taskTypes: [
          { id: dbType.id, name: 'Banco de dados' },
          { id: webType.id, name: 'Implementação Web' },
        ],
      },
    ]);
    const [event] = await eventsOf(boardId, 'board.column_rule_created');
    expect(event!.payload).toEqual({
      ruleId: body.items[0].id,
      after: {
        stageId: delivered.id,
        requirement: { kind: 'attachment_extension', extensions: ['.sql', '.zip'] },
        taskTypeIds: [dbType.id, webType.id].sort(),
      },
    });
  });

  test('a change is recorded with only what changed; a delete with the whole rule', async () => {
    const [rule] = await setRules([sqlOnDelivered()]);

    await ok('admin', 'PUT', `/column-rules/${rule.id}`, {
      ...sqlOnDelivered(),
      requirement: { kind: 'attachment_extension', extensions: ['.sql', '.txt'] },
    });
    const after = await ok('admin', 'DELETE', `/column-rules/${rule.id}`);

    const [updated] = await eventsOf(boardId, 'board.column_rule_updated');
    expect(updated!.payload).toEqual({
      ruleId: rule.id,
      before: { requirement: { kind: 'attachment_extension', extensions: ['.sql'] } },
      after: { requirement: { kind: 'attachment_extension', extensions: ['.sql', '.txt'] } },
    });
    expect(after.items).toEqual([]);
    const deleted = await eventsOf(boardId, 'board.column_rule_deleted');
    expect(deleted.at(-1)!.payload).toMatchObject({ ruleId: rule.id });
  });

  test('a member who is not the board admin cannot add, change or delete rules', async () => {
    const [rule] = await setRules([sqlOnDelivered()]);

    const added = await call('member', 'POST', `/boards/${boardId}/column-rules`, sqlOnDelivered());
    const changed = await call('member', 'PUT', `/column-rules/${rule.id}`, sqlOnDelivered());
    const removed = await call('member', 'DELETE', `/column-rules/${rule.id}`);

    expect([added.status, changed.status, removed.status]).toEqual([403, 403, 403]);
  });

  test('a column of another board is refused; an extension that is not one is a 400', async () => {
    const other = await newBoard('Outro', [['Entregue', 'done']]);

    const foreign = await call('admin', 'POST', `/boards/${boardId}/column-rules`, {
      ...sqlOnDelivered(),
      stageId: other.stages.Entregue!.id,
    });
    const badExtension = await call('admin', 'POST', `/boards/${boardId}/column-rules`, {
      ...sqlOnDelivered(),
      requirement: { kind: 'attachment_extension', extensions: ['.s q l'] },
    });

    expect(foreign.status).toBe(400);
    expect(badExtension.status).toBe(400);
  });

  test('removing a column removes its rules, each with its event', async () => {
    const board = await newBoard('Com coluna a remover', [
      ['Revisão', 'not_counting'],
      ['Entregue', 'done'],
    ]);
    const review = board.stages.Revisão!;
    const [rule] = await setRules([{ ...sqlOnDelivered(), stageId: review.id }], board.id);

    await ok('admin', 'DELETE', `/stages/${review.id}`);

    const deleted = await eventsOf(board.id, 'board.column_rule_deleted');
    expect(deleted.map((event) => (event.payload as any).ruleId)).toEqual([rule.id]);
  });
});

describe('a task enters a column only when it meets its rules', () => {
  beforeAll(async () => {
    await setRules([sqlOnDelivered()]);
  });

  test('a drop without the attachment is refused, naming what is missing', async () => {
    const task = await newTask();

    const { status, body } = await move('member', task.number, { stageId: delivered.id });

    expect(status).toBe(422);
    expect(body.error.code).toBe('column_requirements_unmet');
    expect(body.error.details).toEqual({
      stageId: delivered.id,
      stageName: 'Entregue',
      unmet: [
        {
          ruleId: expect.any(String),
          requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
        },
      ],
      canOverride: false,
    });
    expect(await stageOf(task.number)).toBe(backlog.id);
  });

  test('with a .sql attached it goes through, whatever the case of the extension', async () => {
    const task = await newTask();
    await attach(task.number, 'Migracao.SQL');

    const { status } = await move('member', task.number, { stageId: delivered.id });

    expect(status).toBe(200);
    expect(await stageOf(task.number)).toBe(delivered.id);
  });

  test('a file with another extension does not meet it', async () => {
    const task = await newTask();
    await attach(task.number, 'notas.sql.txt');

    const { status } = await move('member', task.number, { stageId: delivered.id });

    expect(status).toBe(422);
  });

  test('Entregar (deliver) is refused the same way', async () => {
    const task = await newTask();

    const body = await ok('member', 'POST', '/tasks/bulk', {
      numbers: [task.number],
      action: { kind: 'deliver' },
    });

    expect(body.changed).toEqual([]);
    expect(body.refused).toEqual([
      { number: task.number, code: 'column_requirements_unmet', message: expect.any(String) },
    ]);
  });

  test('a move to another board is refused by that board’s rules', async () => {
    const other = await newBoard('Sprint 162', [['Entregue', 'done']]);
    const otherDelivered = other.stages.Entregue!;
    await setRules([{ ...sqlOnDelivered(), stageId: otherDelivered.id }], other.id);
    const task = await newTask();

    // "Alterar etapa e quadro" (bulk move) is how a task goes to another board.
    const body = await ok('member', 'POST', '/tasks/bulk', {
      numbers: [task.number],
      action: { kind: 'move', boardId: other.id, stageId: otherDelivered.id },
    });

    expect(body.refused).toEqual([
      { number: task.number, code: 'column_requirements_unmet', message: expect.any(String) },
    ]);
    expect(await stageOf(task.number)).toBe(backlog.id);
  });

  test('play into a working column with a rule is refused, and the timer does not start', async () => {
    const [rule] = await setRules([{ ...sqlOnDelivered(), stageId: doing.id }]);
    const task = await newTask({ assigneeIds: [member.id] });

    const { status, body } = await call('member', 'POST', `/tasks/${task.number}/timer/start`);

    expect(status, JSON.stringify(body)).toBe(422);
    expect(body.error.details.unmet[0].ruleId).toBe(rule.id);
    expect(await stageOf(task.number)).toBe(backlog.id);
    await ok('admin', 'DELETE', `/column-rules/${rule.id}`);
    await setRules([sqlOnDelivered()]);
  });

  test('reordering inside the column it is already in is never refused', async () => {
    const task = await newTask();
    await move('admin', task.number, { stageId: delivered.id, overrideColumnRules: true });

    const { status } = await move('member', task.number, { stageId: delivered.id });

    expect(status).toBe(200);
  });
});

describe('a rule for some task types', () => {
  beforeAll(async () => {
    await setRules([{ ...sqlOnDelivered(), taskTypeIds: [dbType.id] }]);
  });

  afterAll(async () => {
    await setRules([sqlOnDelivered()]);
  });

  test('applies to a task of one of its types', async () => {
    const task = await newTask({ typeId: dbType.id });

    const { status } = await move('member', task.number, { stageId: delivered.id });

    expect(status).toBe(422);
  });

  test('ignores tasks of other types and tasks with no type', async () => {
    const web = await newTask({ typeId: webType.id });
    const untyped = await newTask();

    const webMove = await move('member', web.number, { stageId: delivered.id });
    const untypedMove = await move('member', untyped.number, { stageId: delivered.id });

    expect([webMove.status, untypedMove.status]).toEqual([200, 200]);
  });
});

describe('moving without meeting the rules', () => {
  beforeAll(async () => {
    await setRules([sqlOnDelivered()]);
  });

  test('Administrador is asked first: without the override the move is refused, saying it may', async () => {
    const task = await newTask();

    const { status, body } = await move('admin', task.number, { stageId: delivered.id });

    expect(status).toBe(422);
    expect(body.error.details.canOverride).toBe(true);
  });

  test('with the override it goes through and the task records which rule and who', async () => {
    const task = await newTask();
    const [rule] = (await call('admin', 'GET', `/boards/${boardId}/column-rules`)).body.items;

    const { status } = await move('admin', task.number, {
      stageId: delivered.id,
      overrideColumnRules: true,
    });

    expect(status).toBe(200);
    const [bypass] = await eventsOf(task.id, 'task.column_rules_bypassed');
    expect(bypass!.actorId).toBe(admin.id);
    expect(bypass!.payload).toEqual({
      stageId: delivered.id,
      rules: [
        { ruleId: rule.id, requirement: { kind: 'attachment_extension', extensions: ['.sql'] } },
      ],
    });
  });

  test('an override that was not needed records nothing', async () => {
    const task = await newTask();
    await attach(task.number, 'ok.sql');

    await move('admin', task.number, { stageId: delivered.id, overrideColumnRules: true });

    expect(await eventsOf(task.id, 'task.column_rules_bypassed')).toEqual([]);
  });

  test('play with the override moves the task and starts the timer', async () => {
    const [rule] = await setRules([{ ...sqlOnDelivered(), stageId: doing.id }]);
    const task = await ok('admin', 'POST', '/tasks', {
      boardId,
      projectId,
      title: 'Tocar sem o anexo',
      assigneeIds: [admin.id],
    });

    const { status } = await call('admin', 'POST', `/tasks/${task.number}/timer/start`, {
      overrideColumnRules: true,
    });

    expect(status).toBe(200);
    const [bypass] = await eventsOf(task.id, 'task.column_rules_bypassed');
    expect(bypass!.payload).toMatchObject({ stageId: doing.id, rules: [{ ruleId: rule.id }] });
    await call('admin', 'POST', `/tasks/${task.number}/timer/pause`);
    await setRules([sqlOnDelivered()]);
  });

  test('someone without the permission who sends the override is refused 403', async () => {
    const task = await newTask();

    const { status, body } = await move('member', task.number, {
      stageId: delivered.id,
      overrideColumnRules: true,
    });

    expect(status).toBe(403);
    expect(body.error.details).toEqual({ permission: 'tasks.move_without_requirements' });
    expect(await stageOf(task.number)).toBe(backlog.id);
  });
});

describe('copying a board’s automations', () => {
  let source: Awaited<ReturnType<typeof newBoard>>;

  beforeAll(async () => {
    source = await newBoard('Sprint 170', [
      ['Fazendo', 'counting'],
      ['Code review', 'paused'],
      ['Entregue', 'done'],
    ]);
    await ok('admin', 'PUT', `/boards/${source.id}/chain-rules`, {
      rules: [{ triggerTypeId: webType.id, followups: [{ typeId: dbType.id }] }],
    });
    await setRules(
      [
        { ...sqlOnDelivered(), stageId: source.stages.Entregue!.id, taskTypeIds: [dbType.id] },
        {
          stageId: source.stages['Code review']!.id,
          requirement: { kind: 'attachment_extension', extensions: ['.diff', '.patch'] },
          taskTypeIds: null,
        },
      ],
      source.id,
    );
  });

  test('a new board copied from another gets its columns, chain rules and column rules', async () => {
    const created = await ok('admin', 'POST', '/boards', {
      name: 'Sprint 171',
      copyAutomationsFromBoardId: source.id,
    });

    expect(created.stages.map((stage: any) => [stage.name, stage.timeBehaviour])).toEqual([
      ['Backlog', 'not_counting'],
      ['Fazendo', 'counting'],
      ['Code review', 'paused'],
      ['Entregue', 'done'],
    ]);
    expect(created.automationCopy).toEqual({
      chainRulesCopied: 1,
      columnRulesCopied: 2,
      skippedColumnRules: [],
      skippedChainRules: [],
      tasksToUpdate: 0,
    });
    const chain = await call('admin', 'GET', `/boards/${created.id}/chain-rules`);
    expect(chain.body.items.map((rule: any) => rule.triggerTypeName)).toEqual([
      'Implementação Web',
    ]);
    const rules = await call('admin', 'GET', `/boards/${created.id}/column-rules`);
    expect(
      rules.body.items.map((rule: any) => [rule.stageName, rule.requirement.extensions]),
    ).toEqual([
      ['Code review', ['.diff', '.patch']],
      ['Entregue', ['.sql']],
    ]);
    expect(rules.body.items[0].stageId).not.toBe(source.stages['Code review']!.id);
  });

  test('a new board copied from one with a renamed Backlog gets that name for its Backlog', async () => {
    // Since 2026-12-03 the Backlog can be renamed; a sprint's next board repeats its columns,
    // the Backlog's name included, so a rule on that column still finds it.
    const renamed = await newBoard('Sprint 180', [['Entregue', 'done']]);
    await ok('admin', 'PATCH', `/stages/${renamed.stages.Backlog!.id}`, { name: 'Entrada' });
    await setRules(
      [
        {
          stageId: renamed.stages.Backlog!.id,
          requirement: { kind: 'attachment_extension', extensions: ['.md'] },
          taskTypeIds: null,
        },
      ],
      renamed.id,
    );

    const created = await ok('admin', 'POST', '/boards', {
      name: 'Sprint 181',
      copyAutomationsFromBoardId: renamed.id,
    });

    expect(created.stages.map((stage: any) => [stage.name, stage.isFixed])).toEqual([
      ['Entrada', true],
      ['Entregue', false],
    ]);
    expect(created.automationCopy.skippedColumnRules).toEqual([]);
    const rules = await call('admin', 'GET', `/boards/${created.id}/column-rules`);
    expect(rules.body.items.map((rule: any) => rule.stageName)).toEqual(['Entrada']);
  });

  test('an existing board takes the rules whose column it has by name and lists the others', async () => {
    const target = await newBoard('Sprint 172', [['entregue ', 'done']]);

    const report = await ok('admin', 'POST', `/boards/${target.id}/automations/copy`, {
      fromBoardId: source.id,
      mode: 'replace',
    });

    expect(report).toEqual({
      chainRulesCopied: 1,
      columnRulesCopied: 1,
      skippedColumnRules: [
        {
          stageName: 'Code review',
          requirement: { kind: 'attachment_extension', extensions: ['.diff', '.patch'] },
        },
      ],
      skippedChainRules: [],
      tasksToUpdate: 0,
    });
    const rules = await call('admin', 'GET', `/boards/${target.id}/column-rules`);
    // The column keeps its own name; names are trimmed when a column is made.
    expect(rules.body.items.map((rule: any) => rule.stageName)).toEqual(['entregue']);
  });

  test('adding keeps the board’s own rules and does not repeat one it already has', async () => {
    const target = await newBoard('Sprint 173', [['Entregue', 'done']]);
    await ok('admin', 'PUT', `/boards/${target.id}/chain-rules`, {
      rules: [{ triggerTypeId: webType.id, followups: [{ typeId: dbType.id }] }],
    });
    const own = {
      stageId: target.stages.Entregue!.id,
      requirement: { kind: 'attachment_extension', extensions: ['.pdf'] },
      taskTypeIds: null,
    };
    await setRules([own], target.id);
    const first = await ok('admin', 'POST', `/boards/${target.id}/automations/copy`, {
      fromBoardId: source.id,
      mode: 'add',
    });

    const again = await ok('admin', 'POST', `/boards/${target.id}/automations/copy`, {
      fromBoardId: source.id,
      mode: 'add',
    });

    expect(first.skippedChainRules).toEqual([{ triggerTypeName: 'Implementação Web' }]);
    expect(first.columnRulesCopied).toBe(1);
    expect(again.columnRulesCopied).toBe(0);
    const rules = await call('admin', 'GET', `/boards/${target.id}/column-rules`);
    expect(rules.body.items.map((rule: any) => rule.requirement.extensions)).toEqual([
      ['.pdf'],
      ['.sql'],
    ]);
  });

  test('copying needs the rules permission on the board, and a board one can see', async () => {
    const target = await newBoard('Sprint 174', [['Entregue', 'done']]);

    const asMember = await call('member', 'POST', `/boards/${target.id}/automations/copy`, {
      fromBoardId: source.id,
      mode: 'replace',
    });
    const fromItself = await call('admin', 'POST', `/boards/${target.id}/automations/copy`, {
      fromBoardId: target.id,
      mode: 'replace',
    });

    expect(asMember.status).toBe(403);
    expect(fromItself.status).toBe(400);
  });
});
