// Regression (hardening, 2026-12-07): what a person cannot see stays out of every answer that
// mentions it in passing, not only out of the lists and screens that show it directly
// (packages/db/src/visibility.ts decides; things out of sight answer 404 or are left out).
//
// - Simular of a board rule: a board out of sight is neither shown nor found by its name.
// - The `chain` of a task: chain tasks out of sight are left without their number or title.
// - The Registro: the numbers of tasks, and the names of boards and projects, out of sight are left
//   out; the entry itself stays.
// - A live pause by a switch to another task names that task only to who sees it.
// - A live clone names the task it was cloned from only to who sees that task (permissions
//   review, 2026-12-10).
// - "Pode editar": only someone who still sees the task's board may give it, even its creator.
// - Bots never follow tasks, nor have time logged for them: they stay out of people, assignments
//   and capacity.
import { events, projects, taskTypes, users, type Db } from '@rr/db';
import { newId, type Actor, type BoardAutomationBody, type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
import { userActor } from '../commands/users.js';
import type { EventFeed } from '../realtime/feed.js';
import { createRelay, type LiveConnection, type ServerMessage } from '../realtime/relay.js';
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
let member: TestUser;
const cookies = {} as Record<'admin' | 'member', string>;
type Who = keyof typeof cookies;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The board the member works on, and one only the administrator sees. */
const shared = { id: '', backlogId: '', doneId: '' };
const hidden = { id: '', backlogId: '', doneId: '' };
const HIDDEN_BOARD = 'Quadro Sigiloso';
const HIDDEN_PROJECT = 'Projeto Sigiloso';
let projectId = '';
let hiddenProjectId = '';
const types = { dev: '', review: '', test: '', web: '' };

async function call(who: Who, method: Method, path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(who: Who, method: Method, path: string, payload?: object) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** A board with a Backlog and an Entregue column, with these people on its list. */
async function newBoard(name: string, memberIds: string[]) {
  const board = await ok('admin', 'POST', '/boards', { name, memberIds });
  const done = await ok('admin', 'POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  return { id: board.id as string, backlogId: board.stages[0].id as string, doneId: done.id };
}

async function newTask(who: Who, boardId: string, title: string, extra: object = {}) {
  return ok(who, 'POST', '/tasks', { boardId, projectId, title, typeId: types.dev, ...extra });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  cookies.admin = await loginAs(app, admin);
  cookies.member = await loginAs(app, member);

  const typeRow = async (name: string, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId: admin.companyId, name, isChainable })
      .returning();
    return row!.id;
  };
  types.dev = await typeRow('Desenvolvimento', false);
  types.review = await typeRow('Revisão', true);
  types.test = await typeRow('Teste', true);
  types.web = await typeRow('Implementação Web', false);
  projectId = await createTestProject(db, admin, 'Portal');
  hiddenProjectId = await createTestProject(db, admin, HIDDEN_PROJECT);
  await db
    .update(projects)
    .set({ isVisibleToEveryone: false })
    .where(eq(projects.id, hiddenProjectId));

  Object.assign(shared, await newBoard('Produto', [member.id]));
  Object.assign(hidden, await newBoard(HIDDEN_BOARD, []));
});

afterAll(async () => {
  await t?.close();
});

describe('Simular of a board rule', () => {
  function rule(extra: Partial<BoardAutomationBody>): BoardAutomationBody {
    return {
      name: 'Entregue → outro quadro',
      isEnabled: true,
      triggerStageId: shared.doneId,
      taskTypeId: types.dev,
      targetMode: 'current_sprint',
      targetNameStem: null,
      targetBoardId: null,
      createdTypeId: types.web,
      missingEstimatePolicy: 'create_and_warn',
      ...extra,
    };
  }
  const previewPath = () => `/boards/${shared.id}/automations/preview`;

  test('a fixed board out of sight answers 404, and no board out of sight is found by its name', async () => {
    const fixed = await call('member', 'POST', previewPath(), {
      rule: rule({ targetMode: 'fixed_board', targetBoardId: hidden.id }),
    });
    expect(fixed.status).toBe(404);
    expect(JSON.stringify(fixed.body)).not.toContain(HIDDEN_BOARD);

    const byName = await ok('member', 'POST', previewPath(), {
      rule: rule({ targetNameStem: HIDDEN_BOARD }),
    });
    expect(byName.target).toBeNull();
    expect(byName.targetStageName).toBeNull();
    expect(JSON.stringify(byName)).not.toContain(HIDDEN_BOARD);

    // A rule an administrator saved for that board is read by everyone on the source board.
    await ok('admin', 'POST', `/boards/${shared.id}/automations`, {
      ...rule({ targetMode: 'fixed_board', targetBoardId: hidden.id }),
      isEnabled: false,
    });
    const listed = await ok('member', 'GET', `/boards/${shared.id}/automations`);
    expect(listed.items[0].targetToday).toBeNull();
    expect(JSON.stringify(listed)).not.toContain(HIDDEN_BOARD);
  });
});

describe('the chain of a task', () => {
  test('chain tasks, and the task one was made from, out of sight show no number or title', async () => {
    const main = await newTask('admin', hidden.id, 'Principal sigilosa', {
      followups: [{ typeId: types.review }, { typeId: types.test }],
      // Titles of their own: a generated one quotes the main task, and the review is readable.
      followupDetails: [
        { typeId: types.review, title: 'Revisar', maxDurationMinutes: null },
        { typeId: types.test, title: 'Testar', maxDurationMinutes: null },
      ],
    });
    await ok('admin', 'POST', `/tasks/${main.number}/move`, { stageId: hidden.doneId });
    const review = await ok('admin', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    // The member reads the review only because they follow it.
    await ok('admin', 'POST', `/tasks/${review.number}/followers`, { userId: member.id });
    await ok('admin', 'POST', `/tasks/${review.number}/move`, { stageId: hidden.doneId });
    const test = await ok('admin', 'POST', `/followups/${main.chain.followups[1].id}/create`);
    await ok('admin', 'PATCH', `/tasks/${test.number}`, { title: 'Teste sigiloso' });

    const seen = await ok('member', 'GET', `/tasks/${review.number}`);

    expect(seen.chain.main).toBeNull();
    expect(seen.chain.isMainHidden).toBe(true);
    expect(seen.chain.followups.map((step: any) => step.task?.number ?? null)).toEqual([
      review.number,
      null,
    ]);
    expect(seen.chain.followups[1].isTaskHidden).toBe(true);
    const shown = JSON.stringify(seen.chain);
    for (const secret of ['Principal sigilosa', 'Teste sigiloso']) {
      expect(shown).not.toContain(secret);
    }
    expect(shown).not.toContain(`"number":${main.number}`);
    expect(shown).not.toContain(`"number":${test.number}`);

    // "Criar a partir desta" from a task out of sight: the number it was made from is left out.
    const fromSecret = await newTask('admin', shared.id, 'Feita a partir da sigilosa', {
      createdFromNumber: main.number,
    });
    expect((await ok('member', 'GET', `/tasks/${fromSecret.number}`)).createdFrom).toBeNull();
    expect((await ok('admin', 'GET', `/tasks/${fromSecret.number}`)).createdFrom).toEqual({
      number: main.number,
    });
  });
});

describe('the Registro', () => {
  test('a rule’s run, the board and project chosen, and a clone leave out what is out of sight', async () => {
    const otherHidden = await newBoard(`${HIDDEN_BOARD} 2`, []);
    const saved = await ok('admin', 'POST', `/boards/${shared.id}/automations`, {
      name: 'Entregue → sigiloso',
      isEnabled: true,
      triggerStageId: shared.doneId,
      taskTypeId: types.dev,
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: hidden.id,
      createdTypeId: types.web,
      missingEstimatePolicy: 'create_and_warn',
    });
    const source = await newTask('member', shared.id, 'Origem da regra');
    await ok('admin', 'PUT', `/tasks/${source.number}/planned-targets/${saved.id}`, {
      boardId: otherHidden.id,
    });
    await ok('admin', 'PUT', `/tasks/${source.number}/planned-projects/${saved.id}`, {
      projectId: hiddenProjectId,
    });
    await ok('member', 'POST', `/tasks/${source.number}/move`, { stageId: shared.doneId });
    const [moved] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, source.id), eq(events.type, 'task.moved')));
    const { result } = await executeCommand(
      db,
      {
        actor: userActor(admin),
        now: t.clock.now(),
        causationId: moved!.id,
        automationId: saved.id,
      },
      applyBoardAutomation,
      { automationId: saved.id, taskId: source.id, triggerEventId: moved!.id },
    );
    expect(result?.createdTaskId).toBeTruthy();
    const secretTask = await newTask('admin', hidden.id, 'Tarefa sigilosa');
    const clone = await ok('admin', 'POST', `/tasks/${secretTask.number}/clone`, {
      boardId: shared.id,
      stageId: shared.backlogId,
      title: 'Clone visível',
    });

    const sourceLog = await ok('member', 'GET', `/tasks/${source.number}/log`);
    const cloneLog = await ok('member', 'GET', `/tasks/${clone.number}/log`);

    const ran = sourceLog.items.find((entry: any) => entry.type === 'board_automation.ran');
    expect(ran.data).toMatchObject({
      outcome: 'created',
      createdTaskNumber: null,
      targetBoardName: null,
    });
    const shown = JSON.stringify(sourceLog);
    expect(shown).not.toContain(HIDDEN_BOARD);
    expect(shown).not.toContain(HIDDEN_PROJECT);
    const cloned = cloneLog.items.find((entry: any) => entry.type === 'task.cloned');
    expect(cloned.data.fromNumber).toBeUndefined();
    expect(JSON.stringify(cloneLog)).not.toContain(`"fromNumber":${secretTask.number}`);
  });
});

describe('live events that name another task', () => {
  /** A feed the test pushes events into, instead of polling the table. */
  function manualFeed(): EventFeed & { push(event: StoredEvent): void } {
    const listeners = new Set<(event: StoredEvent) => void>();
    return {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async close() {
        listeners.clear();
      },
      push(event) {
        for (const listener of listeners) listener(event);
      },
    };
  }

  function fakeConnection(actor: Actor): LiveConnection & { sent: ServerMessage[] } {
    const sent: ServerMessage[] = [];
    return {
      actor,
      credential: { kind: 'session', id: newId() },
      sent,
      send: (message) => sent.push(message),
      close() {},
      revalidate: async () => actor,
    };
  }

  test('names the task played instead only to who sees it, live and in the Registro', async () => {
    const visible = await newTask('admin', shared.id, 'Cronômetro visível', {
      assigneeIds: [admin.id],
    });
    const secret = await newTask('admin', hidden.id, 'Cronômetro sigiloso', {
      assigneeIds: [admin.id],
    });
    await ok('admin', 'POST', `/tasks/${visible.number}/timer/start`);
    await ok('admin', 'POST', `/tasks/${secret.number}/timer/start`);
    const [stopped] = (await db
      .select()
      .from(events)
      .where(eq(events.type, 'time_entry.stopped'))
      .orderBy(asc(events.seq))) as StoredEvent[];
    expect(stopped!.payload).toMatchObject({ switchedToTaskNumber: secret.number });

    const feed = manualFeed();
    const relay = createRelay({ db, feed });
    const byMember = fakeConnection(userActor(member));
    const byAdmin = fakeConnection(userActor(admin));
    for (const connection of [byMember, byAdmin]) {
      relay.add(connection);
      expect(await relay.subscribe(connection, `board:${shared.id}`)).toBe('subscribed');
      expect(await relay.subscribe(connection, `task:${visible.number}`)).toBe('subscribed');
    }
    feed.push(stopped!);
    await relay.close();

    const heard = (connection: { sent: ServerMessage[] }) =>
      connection.sent.flatMap((message) =>
        message.op === 'event' && message.event.id === stopped!.id
          ? [message.event.payload as Record<string, unknown>]
          : [],
      );
    expect(heard(byMember)).toHaveLength(2);
    for (const payload of heard(byMember)) {
      expect(payload.switchedToTaskId).toBeUndefined();
      expect(payload.switchedToTaskNumber).toBeUndefined();
      expect(payload.reason).toBe('switched');
    }
    expect(heard(byAdmin)).toHaveLength(2);
    for (const payload of heard(byAdmin)) {
      expect(payload.switchedToTaskNumber).toBe(secret.number);
    }

    const log = await ok('member', 'GET', `/tasks/${visible.number}/log`);
    const pause = log.items.find((entry: any) => entry.type === 'time_entry.stopped');
    expect(pause.data.reason).toBe('switched');
    expect(pause.data.switchedToTaskNumber).toBeUndefined();
    expect(pause.data.switchedToTaskId).toBeUndefined();
  });

  test('a clone names the task it was cloned from only to who sees that task', async () => {
    const secret = await newTask('admin', hidden.id, 'Origem sigilosa');
    const clone = await ok('admin', 'POST', `/tasks/${secret.number}/clone`, {
      boardId: shared.id,
      stageId: shared.backlogId,
      title: 'Clone no quadro do membro',
    });
    const [cloned] = (await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'task.cloned'), eq(events.entityId, clone.id)))) as StoredEvent[];
    expect(cloned!.payload).toEqual({ fromNumber: secret.number });

    const feed = manualFeed();
    const relay = createRelay({ db, feed });
    const byMember = fakeConnection(userActor(member));
    const byAdmin = fakeConnection(userActor(admin));
    for (const connection of [byMember, byAdmin]) {
      relay.add(connection);
      expect(await relay.subscribe(connection, `board:${shared.id}`)).toBe('subscribed');
    }
    feed.push(cloned!);
    await relay.close();

    const heard = (connection: { sent: ServerMessage[] }) =>
      connection.sent.flatMap((message) =>
        message.op === 'event' && message.event.id === cloned!.id ? [message.event.payload] : [],
      );
    expect(heard(byMember)).toEqual([{}]);
    expect(heard(byAdmin)).toEqual([{ fromNumber: secret.number }]);
  });
});

describe('Seguidores', () => {
  test('the creator gives "pode editar" only while they still see the task’s board', async () => {
    const left = await newBoard('Quadro antigo', [member.id]);
    const task = await newTask('member', left.id, 'Criada e deixada');
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: member.id });
    await ok('admin', 'DELETE', `/boards/${left.id}/members/${member.id}`);

    const granted = await call('member', 'PATCH', `/tasks/${task.number}/followers/${member.id}`, {
      canEdit: true,
    });

    expect(granted.status).toBe(403);
    const followers = await ok('member', 'GET', `/tasks/${task.number}/followers`);
    expect(followers.items ?? followers).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: member.id, canEdit: false })]),
    );
  });

  test('a bot cannot be added as a follower', async () => {
    const bot = await createTestUser(db, admin, { role: 'member', name: 'Robô Leitor' });
    await db.update(users).set({ isBot: true }).where(eq(users.id, bot.id));
    const task = await newTask('member', shared.id, 'Sem robôs');

    const added = await call('member', 'POST', `/tasks/${task.number}/followers`, {
      userId: bot.id,
    });

    expect(added.status).toBe(422);
    const followers = await ok('member', 'GET', `/tasks/${task.number}/followers`);
    expect(JSON.stringify(followers)).not.toContain(bot.id);
  });
  // Permissions review, 2026-12-10: Ajustar with someone else's id took any user of the company.
  test('nobody logs time for a bot, not even an administrator', async () => {
    const bot = await createTestUser(db, admin, { role: 'member', name: 'Robô Sem Horas' });
    await db.update(users).set({ isBot: true }).where(eq(users.id, bot.id));
    const task = await newTask('admin', shared.id, 'Horas só de pessoas');

    const added = await call('admin', 'POST', `/tasks/${task.number}/time-entries`, {
      workedOn: '2026-11-27',
      durationSeconds: 600,
      userId: bot.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(404);
    const time = await ok('admin', 'GET', `/tasks/${task.number}/time`);
    expect(time.workedSeconds).toBe(0);
  });
});
