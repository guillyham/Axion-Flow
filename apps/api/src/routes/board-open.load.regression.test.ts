// Load: opening a big sprint board. The owner's Sprint 161 has thousands of tasks over many
// columns and took far too long to open (2026-12-09). This builds a board like it, made up: 15
// columns, 5,000 tasks with long descriptions, tags, one or two people each, comments and chains,
// next to a 20,000-task history board of the same company, and times every request the board
// screen sends when it opens, as an administrator and as a member of the board, against budgets
// that keep it from slowing down again. Each test prints what it measured, so the numbers can be
// checked again (docs/reports/2026-12-09-board-load.md).
//
// Raw inserts: 25,000 tasks through commands would take many minutes, and the commands are not
// what is tested here.
import {
  boardMembers,
  tags,
  taskAssignees,
  taskComments,
  taskFollowups,
  taskTags,
  taskTypes,
  tasks,
  timeEntries,
  type Db,
} from '@rr/db';
import { newId, positionBetween } from '@rr/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createBoard, createStage } from '../commands/boards.js';
import { createColumnRule } from '../commands/column-rules.js';
import { executeCommand, type CommandDef } from '../commands/bus.js';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const BACKLOG_TASKS = 600;
const OPEN_COLUMNS = 12;
const TASKS_PER_OPEN_COLUMN = 150;
const DELIVERED_TASKS = 2_300;
const ABORTED_TASKS = 100;
const HISTORY_TASKS = 20_000;
const PEOPLE = 20;
const TAGS = 40;
/** What the board asks for first in every column (apps/web/src/api.ts COLUMN_FIRST_PAGE). */
const COLUMN_FIRST_PAGE = 30;
const TRIES = 5;

// Budgets, in milliseconds, well above what a developer machine measures (docs/reports/
// 2026-12-09-board-load.md: a column's cards in about 10 ms, the blocked count in 0.7 s, the board's
// first requests together in about 100 ms), so a busy machine passes and a slow query does not.
/** A request that reads a page or a few rows: the board, a column, the counts. */
const QUICK_MS = 250;
/** Every card's time on the board: one sum per task with time, 2,500 of them here. */
const TIME_MS = 500;
/**
 * The ⚠'s blocked tasks (the count, and since 2026-12-10 the list the cards' ⚠ read): each reads
 * the description of every open task, 2,400 of them here.
 */
const BLOCKED_COUNT_MS = 1_000;
/** The board's first requests together, the blocked count left out (it waits for them). */
const WHOLE_BOARD_MS = 1_000;
/** A column's first page as cards: 30 of them came to 24 KB; whole tasks to 120 KB. */
const CARD_PAGE_MAX_BYTES = 40_000;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let cookies: { admin: string; member: string };
let boardId: string;
let columns: { id: string; name: string; isDone: boolean }[];

/** `count` position keys in order, as a stage that received them one after the other has. */
function positionKeys(count: number): string[] {
  const keys: string[] = [];
  let last: string | null = null;
  for (let index = 0; index < count; index++) {
    last = positionBetween(last, null);
    keys.push(last);
  }
  return keys;
}

async function insertInChunks<Row>(rows: Row[], insert: (chunk: Row[]) => Promise<unknown>) {
  for (let from = 0; from < rows.length; from += 1_000) {
    await insert(rows.slice(from, from + 1_000));
  }
}

/** A description as long as real ones get: a few kilobytes of paragraphs and a list. */
function longDescription(number: number): string {
  const paragraph =
    '<p>Contexto da tarefa com detalhes do pedido, critérios de aceite e observações do cliente. ' +
    `Referência interna ${number}. Ver também o histórico de conversas anteriores.</p>`;
  const list = '<ul>' + '<li>Passo a verificar antes da entrega</li>'.repeat(12) + '</ul>';
  return paragraph.repeat(14) + list;
}

async function run<I, O>(def: CommandDef<I, O>, input: unknown): Promise<O> {
  const context = { actor: actorFor(admin), now: new Date() };
  return (await executeCommand(db, context, def, input)).result;
}

type Column = { id: string; name: string; isDone: boolean; count: number };

/** The sprint: Backlog, twelve open columns, Entregue and Abortada. */
async function createSprint(name: string): Promise<{ boardId: string; columns: Column[] }> {
  const { board, stages } = await run(createBoard, { name });
  const result: Column[] = [
    { id: stages[0]!.id, name: 'Backlog', isDone: false, count: BACKLOG_TASKS },
  ];
  for (let index = 1; index <= OPEN_COLUMNS; index++) {
    const timeBehaviour = index % 2 === 0 ? 'counting' : 'not_counting';
    const stage = await run(createStage, {
      boardId: board.id,
      name: `Etapa ${index}`,
      timeBehaviour,
    });
    result.push({ id: stage.id, name: stage.name, isDone: false, count: TASKS_PER_OPEN_COLUMN });
  }
  const delivered = await run(createStage, {
    boardId: board.id,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  result.push({ id: delivered.id, name: 'Entregue', isDone: true, count: DELIVERED_TASKS });
  const aborted = await run(createStage, {
    boardId: board.id,
    name: 'Abortada',
    timeBehaviour: 'done',
    isAborted: true,
  });
  result.push({ id: aborted.id, name: 'Abortada', isDone: true, count: ABORTED_TASKS });
  return { boardId: board.id, columns: result };
}

type World = {
  companyId: string;
  projectId: string;
  peopleIds: string[];
  tagIds: string[];
  typeIds: string[];
};

/** Tasks straight into the tables, with everything a busy board's tasks carry. */
async function fillBoard(world: World, board: string, filled: Column[], firstNumber: number) {
  const now = Date.now();
  const taskRows: (typeof tasks.$inferInsert)[] = [];
  for (const column of filled) {
    for (const position of positionKeys(column.count)) {
      const number = firstNumber + taskRows.length;
      const at = new Date(now - (taskRows.length + 1) * 60_000);
      taskRows.push({
        id: newId(),
        companyId: world.companyId,
        number,
        title: `Tarefa ${number} ${number % 7 === 0 ? 'faturamento' : 'integração do cliente'}`,
        boardId: board,
        stageId: column.id,
        position,
        projectId: world.projectId,
        typeId: world.typeIds[number % world.typeIds.length]!,
        description: longDescription(number),
        estimateMinutes: number % 4 === 0 ? null : 30 + (number % 8) * 30,
        isUrgent: number % 40 === 0,
        desiredDueAt: number % 3 === 0 ? new Date(now + (number % 20) * 86_400_000) : null,
        enteredStageAt: at,
        createdBy: world.peopleIds[number % world.peopleIds.length]!,
        createdAt: at,
        updatedAt: at,
      });
    }
  }
  await insertInChunks(taskRows, (chunk) => db.insert(tasks).values(chunk));

  const assignees = taskRows.flatMap((row, index) => {
    const first = { taskId: row.id!, userId: world.peopleIds[index % PEOPLE]!, position: 0 };
    if (index % 3 !== 0) return [first];
    const second = { taskId: row.id!, userId: world.peopleIds[(index + 7) % PEOPLE]!, position: 1 };
    return [first, second];
  });
  await insertInChunks(assignees, (chunk) => db.insert(taskAssignees).values(chunk));

  const tagLinks = taskRows.flatMap((row, index) =>
    Array.from({ length: index % 4 }, (_, offset) => ({
      taskId: row.id!,
      tagId: world.tagIds[(index + offset * 11) % TAGS]!,
    })),
  );
  await insertInChunks(tagLinks, (chunk) => db.insert(taskTags).values(chunk));

  const comments = taskRows.flatMap((row, index) =>
    Array.from({ length: index % 6 }, (_, offset) => ({
      id: newId(),
      companyId: world.companyId,
      taskId: row.id!,
      authorId: world.peopleIds[(index + offset) % PEOPLE]!,
      body: `<p>Comentário ${offset + 1}: andamento, dúvidas e respostas sobre a tarefa.</p>`,
      mentions: [],
    })),
  );
  await insertInChunks(comments, (chunk) => db.insert(taskComments).values(chunk));

  // One task in ten is a main task with two steps to come.
  const steps = taskRows
    .filter((_, index) => index % 10 === 0)
    .flatMap((row) =>
      world.typeIds.slice(0, 2).map((typeId, position) => ({
        id: newId(),
        companyId: world.companyId,
        taskId: row.id!,
        position,
        typeId,
      })),
    );
  await insertInChunks(steps, (chunk) => db.insert(taskFollowups).values(chunk));

  const entries = taskRows
    .filter((_, index) => index % 2 === 0)
    .map((row, index) => ({
      id: newId(),
      companyId: world.companyId,
      taskId: row.id!,
      userId: world.peopleIds[index % PEOPLE]!,
      source: 'manual' as const,
      workedOn: '2026-12-01',
      durationSeconds: 600 + (index % 30) * 60,
    }));
  await insertInChunks(entries, (chunk) => db.insert(timeEntries).values(chunk));
}

async function seed() {
  ({ admin, member } = await seedCompany(db));
  const companyId = admin.companyId;
  const projectId = await createTestProject(db, admin);
  const people = [member];
  for (let index = 1; index < PEOPLE; index++) {
    people.push(await createTestUser(db, admin, { name: `Pessoa ${index}` }));
  }
  const tagRows = Array.from({ length: TAGS }, (_, index) => ({
    id: newId(),
    companyId,
    name: `Etiqueta ${index + 1}`,
    color: '#7C3AED',
  }));
  await db.insert(tags).values(tagRows);
  const typeRows = await db
    .insert(taskTypes)
    .values(
      ['Revisão', 'Teste', 'Desenvolvimento', 'Suporte'].map((name) => ({
        companyId,
        name,
        shortName: name.toUpperCase(),
        isChainable: true,
      })),
    )
    .returning();
  const world: World = {
    companyId,
    projectId,
    peopleIds: people.map((person) => person.id),
    tagIds: tagRows.map((tag) => tag.id),
    typeIds: typeRows.map((type) => type.id),
  };

  const history = await run(createBoard, { name: 'Operação contínua' });
  const historyDone = await run(createStage, {
    boardId: history.board.id,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  await fillBoard(
    world,
    history.board.id,
    [{ id: historyDone.id, name: 'Entregue', isDone: true, count: HISTORY_TASKS }],
    1,
  );

  const sprint = await createSprint('Sprint grande');
  await fillBoard(world, sprint.boardId, sprint.columns, 100_001);
  await db
    .insert(boardMembers)
    .values(people.map((person) => ({ companyId, boardId: sprint.boardId, userId: person.id })));
  // The board's alerts count the open tasks a column rule would refuse.
  await run(createColumnRule, {
    boardId: sprint.boardId,
    stageId: sprint.columns.at(-2)!.id,
    requirement: { kind: 'description_text', text: 'Changelog' },
    taskTypeIds: null,
  });
  boardId = sprint.boardId;
  columns = sprint.columns;
}

/** The request's fastest of TRIES, and its body's size. */
async function timed(cookie: string, path: string) {
  let fastest = Number.POSITIVE_INFINITY;
  let bytes = 0;
  let body: unknown;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const startedAt = performance.now();
    const res = await app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
    fastest = Math.min(fastest, performance.now() - startedAt);
    expect(res.statusCode, res.body).toBe(200);
    bytes = res.rawPayload.length;
    body = res.json();
  }
  return { ms: Math.round(fastest), bytes, body };
}

/**
 * Prints a measurement. Straight to stdout: Vitest's worker threads drop `console.log` here, and
 * the numbers are what this file is for.
 */
function print(line: string): void {
  process.stdout.write(`${line}
`);
}

/** The first page of a column, as the board asks for it (columnTasks.ts). */
function columnPath(
  column: { id: string; isDone: boolean },
  extra: Record<string, string> = {},
  route = '/tasks/cards',
) {
  const order = column.isDone ? 'newestInStage' : 'position';
  const query = new URLSearchParams({
    stageId: column.id,
    limit: String(COLUMN_FIRST_PAGE),
    order,
    ...extra,
  });
  return `${route}?${query}`;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  await seed();
  cookies = { admin: await loginAs(app, admin), member: await loginAs(app, member) };
  await db.execute(
    sql`ANALYZE tasks, task_assignees, task_tags, task_comments, task_followups, board_stages, boards, time_entries`,
  );
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await app.inject({
    method: 'GET',
    url: `/api/v1/boards/${boardId}`,
    headers: { cookie: cookies.admin },
  });
}, 900_000);

afterAll(async () => {
  await t.close();
});

type Measured = { request: string; ms: number; kb: number; budgetMs: number };

/** Prints the measurements as a table, the slowest request's budget beside each. */
function printTable(who: string, rows: Measured[]): void {
  print(`
${who}:`);
  for (const row of rows) {
    const ms = `${String(row.ms).padStart(6)} ms`;
    const budget = `(at most ${row.budgetMs} ms)`;
    print(`  ${row.request.padEnd(40)} ${ms} ${String(row.kb).padStart(8)} KB  ${budget}`);
  }
}

describe.each(['admin', 'member'] as const)('opening a 5,000-task sprint as %s', (who) => {
  test('every request the board sends stays within its budget', async () => {
    const cookie = cookies[who];
    const rows: Measured[] = [];
    const record = async (request: string, path: string, budgetMs: number) => {
      const result = await timed(cookie, path);
      rows.push({ request, ms: result.ms, kb: Math.round(result.bytes / 102.4) / 10, budgetMs });
      return result;
    };
    await record('GET /boards/:id', `/boards/${boardId}`, QUICK_MS);
    for (const column of columns) {
      const page = await record(`GET /tasks/cards ${column.name}`, columnPath(column), QUICK_MS);
      // Cards, not whole tasks: a page of 30 with a description each was 120 KB.
      expect(page.bytes).toBeLessThan(CARD_PAGE_MAX_BYTES);
    }
    await record(
      'GET /tasks/cards Etapa 1, Só as minhas',
      columnPath(columns[1]!, { assignedTo: member.id }),
      QUICK_MS,
    );
    await record('GET /boards/:id/task-counts', `/boards/${boardId}/task-counts`, QUICK_MS);
    await record('GET /boards/:id/time', `/boards/${boardId}/time`, TIME_MS);
    await record(
      'GET /boards/:id/blocked-task-count',
      `/boards/${boardId}/blocked-task-count`,
      BLOCKED_COUNT_MS,
    );
    await record(
      'GET /boards/:id/blocked-tasks',
      `/boards/${boardId}/blocked-tasks`,
      BLOCKED_COUNT_MS,
    );
    // For comparison only: the whole tasks the board asked for before 2026-12-09.
    const full = await timed(cookie, columnPath(columns[0]!, {}, '/tasks'));
    printTable(who, rows);
    print(
      `  (GET /tasks Backlog, whole tasks: ${full.ms} ms, ${Math.round(full.bytes / 1024)} KB)`,
    );
    for (const row of rows) expect(row.ms, row.request).toBeLessThan(row.budgetMs);
  });

  // What the screen sends as it opens: the board, every column's first page, the counts and the
  // cards' time. The ⚠'s blocked count waits until the columns have come (useBoardAlerts.ts).
  test('the board’s first requests, all at once, stay within their budget', async () => {
    const cookie = cookies[who];
    const paths = [
      `/boards/${boardId}`,
      ...columns.map((column) => columnPath(column)),
      `/boards/${boardId}/task-counts`,
      `/boards/${boardId}/time`,
    ];
    let fastest = Number.POSITIVE_INFINITY;
    let bytes = 0;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const startedAt = performance.now();
      const responses = await Promise.all(
        paths.map((path) =>
          app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } }),
        ),
      );
      fastest = Math.min(fastest, performance.now() - startedAt);
      bytes = responses.reduce((sum, res) => sum + res.rawPayload.length, 0);
      for (const res of responses) expect(res.statusCode, res.body).toBe(200);
    }
    print(
      `${who}: ${paths.length} requests at once: ${Math.round(fastest)} ms, ${Math.round(bytes / 1024)} KB (at most ${WHOLE_BOARD_MS} ms)`,
    );
    expect(fastest).toBeLessThan(WHOLE_BOARD_MS);
  });
});
