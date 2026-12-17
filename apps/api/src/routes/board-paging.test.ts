// A board loads its open columns in full and its done columns a page at a time, newest delivered
// first, with the counts and the board's filters answered by the server (plan
// 2026-11-28-board-paging): `GET /tasks?stageKind=…&order=newestInStage&<filters>` and
// `GET /boards/:id/task-counts`.
import type { FastifyInstance } from 'fastify';
import { fakeEmbedder } from '../search/fake-embedder.js';
import { requestTaskIndex, searchDatabase } from '../search/index-store.js';
import { indexPendingBatch } from '../search/indexer.js';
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
let admin: TestUser;
let member: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'outsider', string>;
type Who = keyof typeof cookies;

let boardId: string;
let backlogId: string;
let doingId: string;
let doneId: string;
let abortedId: string;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(who: Who, method: 'GET' | 'POST', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() } as Reply;
}

async function ok(who: Who, method: 'GET' | 'POST', path: string, payload?: object) {
  const reply = await call(who, method, path, payload);
  expect(reply.status, JSON.stringify(reply.body)).toBeLessThan(300);
  return reply.body;
}

/** A task in the Backlog, then moved to `stageId` (if given), one minute of the clock later. */
async function taskIn(stageId: string | null, extra: object = {}): Promise<number> {
  const task = await ok('member', 'POST', '/tasks', {
    boardId,
    projectId,
    title: 'Tarefa',
    ...extra,
  });
  t.clock.advance(60_000);
  if (stageId !== null) await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId });
  return task.number;
}

async function counts(query = ''): Promise<Record<string, number>> {
  const body = await ok('member', 'GET', `/boards/${boardId}/task-counts${query}`);
  return Object.fromEntries(body.stages.map((row: any) => [row.stageId, row.count]));
}

const numbers = (body: any): number[] => body.items.map((task: any) => task.number);

let open: number[];
let delivered: number[];
let aborted: number;

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  ({ admin, member } = await seedCompany(t.db));
  projectId = await createTestProject(t.db, admin);
  outsider = await createTestUser(t.db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, member, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  const board = await ok('admin', 'POST', '/boards', { name: 'Sprint' });
  boardId = board.id;
  await ok('admin', 'POST', `/boards/${boardId}/members`, { userId: member.id });
  backlogId = board.stages[0].id;
  const stage = (name: string, timeBehaviour: string, isAborted = false) =>
    ok('admin', 'POST', `/boards/${boardId}/stages`, { name, timeBehaviour, isAborted });
  doingId = (await stage('Trabalhando', 'counting')).id;
  doneId = (await stage('Entregue', 'done')).id;
  abortedId = (await stage('Abortada', 'done', true)).id;

  open = [await taskIn(null), await taskIn(doingId, { assigneeIds: [member.id] })];
  delivered = [];
  for (let index = 0; index < 5; index++) {
    delivered.push(await taskIn(doneId, index % 2 === 0 ? { assigneeIds: [member.id] } : {}));
  }
  aborted = await taskIn(abortedId, { desiredDueAt: '2026-12-01T15:00:00.000Z' });
});

afterAll(async () => {
  await t.close();
});

describe('GET /tasks for a board', () => {
  test('stageKind=open lists only the tasks of open stages, all of them', async () => {
    const body = await ok('member', 'GET', `/tasks?boardId=${boardId}&stageKind=open`);
    expect(numbers(body).sort()).toEqual([...open].sort());
  });

  test('stageKind=done lists only the delivered and aborted tasks', async () => {
    const body = await ok('member', 'GET', `/tasks?boardId=${boardId}&stageKind=done`);
    expect(numbers(body).sort()).toEqual([...delivered, aborted].sort());
  });

  test('a done column lists the newest delivered first, a page at a time', async () => {
    const path = `/tasks?stageId=${doneId}&order=newestInStage&limit=2`;
    const first = await ok('member', 'GET', path);
    const second = await ok('member', 'GET', `${path}&cursor=${first.nextCursor}`);
    const third = await ok('member', 'GET', `${path}&cursor=${second.nextCursor}`);

    const newestFirst = [...delivered].reverse();
    expect(numbers(first)).toEqual(newestFirst.slice(0, 2));
    expect(numbers(second)).toEqual(newestFirst.slice(2, 4));
    expect(numbers(third)).toEqual(newestFirst.slice(4));
    expect(third.nextCursor).toBeNull();
  });

  test('a task says when it entered its stage', async () => {
    const [newest] = (await ok('member', 'GET', `/tasks?stageId=${doneId}&order=newestInStage`))
      .items;
    expect(newest.enteredStageAt).toBe(newest.updatedAt);
  });

  test('reordering a delivered task within its column keeps its delivery time', async () => {
    const [oldest] = delivered;
    const before = await ok('member', 'GET', `/tasks/${oldest}`);
    t.clock.advance(60_000);
    await ok('member', 'POST', `/tasks/${oldest}/move`, { stageId: doneId });
    const after = await ok('member', 'GET', `/tasks/${oldest}`);
    expect(after.enteredStageAt).toBe(before.enteredStageAt);
  });

  test('the filters narrow a done column on the server', async () => {
    const assigned = await ok(
      'member',
      'GET',
      `/tasks?stageId=${doneId}&order=newestInStage&assignedTo=${member.id}`,
    );
    expect(numbers(assigned)).toEqual([delivered[4], delivered[2], delivered[0]]);

    const due = await ok('member', 'GET', `/tasks?boardId=${boardId}&stageKind=done&due=none`);
    expect(numbers(due).sort()).toEqual([...delivered].sort());
    const dueRange = '2026-12-01T00:00:00.000Z..2026-12-02T00:00:00.000Z';
    const dueThatDay = await ok('member', 'GET', `/tasks?boardId=${boardId}&due=${dueRange}`);
    expect(numbers(dueThatDay)).toEqual([aborted]);
  });

  test('a date filter that is neither "none" nor a range is refused', async () => {
    const reply = await call('member', 'GET', `/tasks?boardId=${boardId}&due=amanha`);
    expect(reply.status).toBe(400);
  });

  test('a cursor from the position order is refused by the newest-first order', async () => {
    const first = await ok('member', 'GET', `/tasks?stageId=${doneId}&limit=1`);
    const reply = await call(
      'member',
      'GET',
      `/tasks?stageId=${doneId}&order=newestInStage&cursor=${first.nextCursor}`,
    );
    expect(reply.status).toBe(400);
  });
});

describe('GET /boards/:id/task-counts', () => {
  test('counts the tasks of every column in one answer', async () => {
    expect(await counts()).toEqual({
      [backlogId]: 1,
      [doingId]: 1,
      [doneId]: delivered.length,
      [abortedId]: 1,
    });
  });

  test('counts with the board filters applied', async () => {
    expect(await counts(`?assignedTo=${member.id}`)).toEqual({ [doingId]: 1, [doneId]: 3 });
    expect(await counts(`?creatorIds=${admin.id}`)).toEqual({});
    expect(await counts(`?due=..2026-12-05T00:00:00.000Z`)).toEqual({ [abortedId]: 1 });
  });

  test('a board the person cannot see is not found, like a board that does not exist', async () => {
    const reply = await call('outsider', 'GET', `/boards/${boardId}/task-counts`);
    expect(reply.status).toBe(404);
  });
});

// "Buscar em <coluna>" with 20 cards loaded runs on the server: every word in the number or the
// title, accents and case ignored, only over what the person sees. Last here: it adds tasks.
describe('search', () => {
  let boletos: number;
  let estorno: number;

  beforeAll(async () => {
    boletos = await taskIn(doneId, { title: 'Análise de boletos' });
    estorno = await taskIn(doneId, { title: 'Estorno de BOLETOS' });
    await taskIn(doingId, { title: 'Análise de boletos em andamento' });
  });

  test('finds tasks of one column by title, ignoring accents and case', async () => {
    const body = await ok('member', 'GET', `/tasks?stageId=${doneId}&search=analise%20Boletos`);
    expect(numbers(body)).toEqual([boletos]);
    const both = await ok('member', 'GET', `/tasks?stageId=${doneId}&search=boletos`);
    expect(numbers(both).sort()).toEqual([boletos, estorno].sort());
  });

  test('finds a task by its number, with or without the #', async () => {
    const plain = await ok('member', 'GET', `/tasks?stageId=${doneId}&search=${estorno}`);
    expect(numbers(plain)).toEqual([estorno]);
    const marked = await ok('member', 'GET', `/tasks?stageId=${doneId}&search=%23${estorno}`);
    expect(numbers(marked)).toEqual([estorno]);
  });

  // Owner, 2026-12-16: somebody looked for "clientid" among their tasks and found nothing.
  describe('in the content', () => {
    let integracao: number;
    let conversa: number;
    const found = async (who: Who, words: string) =>
      numbers(
        await ok(who, 'GET', `/tasks?boardId=${boardId}&search=${encodeURIComponent(words)}`),
      );

    beforeAll(async () => {
      integracao = await taskIn(doneId, {
        title: 'Integração',
        description: '<p>Enviar o <strong>clientId</strong> na autenticação, caso 164290</p>',
      });
      conversa = await taskIn(doingId, { title: 'Conversa', assigneeIds: [member.id] });
      await ok('member', 'POST', `/tasks/${conversa}/comments`, {
        body: '<p>Falta o clientId do cliente</p>',
      });
      const store = searchDatabase(t.db);
      const { rows } = await store.query<{ id: string }>('SELECT id FROM tasks');
      for (const { id } of rows) await requestTaskIndex(store, id, 1);
      while (await indexPendingBatch(store, fakeEmbedder())) {}
    });

    test('finds a word of the description or of a comment, ignoring accents and case', async () => {
      expect((await found('member', 'CLIENTID')).sort()).toEqual([integracao, conversa].sort());
      expect(await found('member', 'autenticacao')).toEqual([integracao]);
    });

    test('the words may be in different places: one in the title, one in a comment', async () => {
      expect(await found('member', 'conversa clientid')).toEqual([conversa]);
      expect(await found('member', 'conversa autenticação')).toEqual([]);
    });

    test('only what people read counts, not the formatting around it', async () => {
      expect(await found('member', 'strong')).toEqual([]);
    });

    test('a number counts in the content only where one starts', async () => {
      expect(await found('member', '164290')).toEqual([integracao]);
      expect(await found('member', '64290')).toEqual([]);
    });

    test('keeps to the other filters, and counts what it lists', async () => {
      const path = `/tasks?boardId=${boardId}&stageKind=done&search=clientid`;
      expect(numbers(await ok('member', 'GET', path))).toEqual([integracao]);
      expect(await counts('?search=clientid')).toEqual({ [doneId]: 1, [doingId]: 1 });
    });

    // Owner, 2026-12-16: Eu looks only at the person's own tasks, whoever else's has the word.
    test('Eu’s lists find only among the person’s own tasks', async () => {
      const eu = async (who: Who, list: string) =>
        numbers(await ok(who, 'GET', `/tasks/rows?${list}&order=due&search=clientid`));

      expect(await eu('member', `assignedTo=${member.id}`)).toEqual([conversa]);
      expect(await eu('admin', `assignedTo=${admin.id}`)).toEqual([]);
      expect(await eu('admin', `createdBy=${admin.id}`)).toEqual([]);
      expect(await eu('admin', `followedBy=${admin.id}`)).toEqual([]);
    });

    test('says nothing to somebody who cannot see the tasks', async () => {
      expect(numbers(await ok('outsider', 'GET', '/tasks?search=clientid'))).toEqual([]);
    });
  });

  test('a % or _ in the search is a letter, not a wildcard', async () => {
    const body = await ok('member', 'GET', `/tasks?stageId=${doneId}&search=%25`);
    expect(numbers(body)).toEqual([]);
  });

  test('counts the matches of each column', async () => {
    expect(await counts('?search=boletos')).toEqual({ [doneId]: 2, [doingId]: 1 });
  });

  test('a column on a board the person cannot see is not found', async () => {
    const reply = await call('outsider', 'GET', `/tasks?stageId=${doneId}&search=boletos`);
    expect(reply.status).toBe(404);
  });
});

// The board's first load and "Carregar mais" (30, then 20 in the app; 3, then 2 here), and Eu's
// delivered tasks on demand. Last here: it adds tasks.
describe('paging a column and Eu’s deliveries', () => {
  test('an open column pages in board order with a bigger first page, and counts them all', async () => {
    const backlog = [open[0]!];
    for (let index = 0; index < 6; index++) backlog.push(await taskIn(null));
    const path = `/tasks?stageId=${backlogId}&order=position`;

    const first = await ok('member', 'GET', `${path}&limit=3`);
    const second = await ok('member', 'GET', `${path}&limit=2&cursor=${first.nextCursor}`);
    const last = await ok('member', 'GET', `${path}&limit=2&cursor=${second.nextCursor}`);

    expect(numbers(first)).toEqual(backlog.slice(0, 3));
    expect(numbers(second)).toEqual(backlog.slice(3, 5));
    expect(numbers(last)).toEqual(backlog.slice(5));
    expect(last.nextCursor).toBeNull();
    expect((await counts())[backlogId]).toBe(backlog.length);
  });

  test('Eu’s deliveries come a page at a time, newest first, only the person’s', async () => {
    const mine = delivered.filter((_, index) => index % 2 === 0).reverse();
    const path = `/tasks?assignedTo=${member.id}&stageKind=done&order=newestInStage`;

    const first = await ok('member', 'GET', `${path}&limit=2`);
    const second = await ok('member', 'GET', `${path}&limit=2&cursor=${first.nextCursor}`);

    expect([...numbers(first), ...numbers(second)]).toEqual(mine);
    expect(second.nextCursor).toBeNull();
  });

  test('someone who cannot see the board gets none of its deliveries', async () => {
    const path = `/tasks?assignedTo=${member.id}&stageKind=done&order=newestInStage&limit=30`;
    expect(numbers(await ok('outsider', 'GET', path))).toEqual([]);
  });
});
