// Load: history questions on a company the size of the real one (Runrun.it: 58,554 tasks). Counts
// and hours cover every task that names the topic or passes the filters, not only the few hundred
// an answer reads, so they are added up in PostgreSQL; each answer must still come back within a
// second and a half. Each test prints what it measured, so the numbers can be checked again.
//
// Raw inserts: 58,554 tasks through commands would take many minutes, and the commands are not
// what is tested here.
import { boardStages, boards, tasks, timeEntries, type Db } from '@rr/db';
import { newId, positionBetween } from '@rr/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

const TASKS = 58_554;
const BOARDS = 12;
/** The most one answer may take, in milliseconds. */
const BUDGET_MS = 1_500;
// The fastest of a few tries a moment apart: other test runs on the machine can slow one request;
// a slow query is slow every time.
const TRIES = 5;
const PAUSE_BETWEEN_TRIES_MS = 1_000;
/** Task titles by kind, one after the other, so each kind's count is known. */
const TITLES = [
  'Conciliar boleto do convênio',
  'Emitir nota fiscal de serviço',
  'Corrigir erro no login',
  'Integração de pagamentos',
  'Ajustar relatório mensal',
];
const BOLETO_TASKS = Math.ceil(TASKS / TITLES.length);

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;

async function insertInChunks<Row>(rows: Row[], insert: (chunk: Row[]) => Promise<unknown>) {
  for (let from = 0; from < rows.length; from += 1_000) {
    await insert(rows.slice(from, from + 1_000));
  }
}

/** Boards named "Sprint 1"…, each with an open and a done column. */
async function seedBoards(companyId: string) {
  const result: { id: string; openStageId: string; doneStageId: string }[] = [];
  for (let index = 0; index < BOARDS; index++) {
    const boardId = newId();
    await db.insert(boards).values({ id: boardId, companyId, name: `Sprint ${index + 1}` });
    const open = positionBetween(null, null);
    const stages = [
      {
        id: newId(),
        companyId,
        boardId,
        name: 'Backlog',
        timeBehaviour: 'not_counting' as const,
        position: open,
      },
      {
        id: newId(),
        companyId,
        boardId,
        name: 'Entregue',
        timeBehaviour: 'done' as const,
        position: positionBetween(open, null),
      },
    ];
    await db.insert(boardStages).values(stages);
    result.push({ id: boardId, openStageId: stages[0]!.id, doneStageId: stages[1]!.id });
  }
  return result;
}

/** The tasks, most delivered, and ten minutes of time on three in four of them. */
async function seedTasks(companyId: string, userId: string) {
  const boardList = await seedBoards(companyId);
  const taskRows = Array.from({ length: TASKS }, (_, index) => {
    const board = boardList[index % BOARDS]!;
    return {
      id: newId(),
      companyId,
      number: index + 1,
      title: `${TITLES[index % TITLES.length]} ${index + 1}`,
      description: index % 3 === 0 ? '<p>Conferir com o financeiro antes de entregar.</p>' : null,
      boardId: board.id,
      stageId: index % 5 === 0 ? board.openStageId : board.doneStageId,
      position: `a${index}`,
    };
  });
  await insertInChunks(taskRows, (chunk) => db.insert(tasks).values(chunk));
  const worked = taskRows.filter((_, index) => index % 4 !== 3);
  await insertInChunks(worked, (chunk) =>
    db.insert(timeEntries).values(
      chunk.map((row) => ({
        id: newId(),
        companyId,
        taskId: row.id,
        userId,
        source: 'manual' as const,
        workedOn: '2025-06-02',
        durationSeconds: 600,
      })),
    ),
  );
}

async function timedAnswer(question: string) {
  const url = `/api/v1/ask?${new URLSearchParams({ q: question })}`;
  const request = () => app.inject({ method: 'GET', url, headers: { cookie } });
  let fastest = Number.POSITIVE_INFINITY;
  let response: Awaited<ReturnType<typeof request>> | undefined;
  for (let attempt = 0; attempt < TRIES && fastest >= BUDGET_MS; attempt++) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, PAUSE_BETWEEN_TRIES_MS));
    const startedAt = performance.now();
    response = await request();
    fastest = Math.min(fastest, Math.round(performance.now() - startedAt));
    expect(response.statusCode, response.body).toBe(200);
  }
  console.log(`${question}: ${fastest} ms`);
  return { body: response!.json(), elapsed: fastest };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  await seedTasks(admin.companyId, admin.id);
  await db.execute(sql`ANALYZE tasks, time_entries, boards, board_stages`);
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await app.inject({ method: 'GET', url: '/api/v1/ask?q=boleto', headers: { cookie } });
}, 600_000);

afterAll(async () => {
  await t.close();
});

test('a topic answer counts every task naming it within the budget', async () => {
  const { body, elapsed } = await timedAnswer('quais tarefas de boleto?');
  expect(body.matchCount).toBe(BOLETO_TASKS);
  expect(elapsed).toBeLessThan(BUDGET_MS);
});

test('hours on a topic add up every task naming it within the budget', async () => {
  const { body, elapsed } = await timedAnswer('quantas horas de boleto?');
  expect(body.totals.taskCount).toBeGreaterThan(BOLETO_TASKS / 2);
  expect(elapsed).toBeLessThan(BUDGET_MS);
});

test('two topic words with synonyms answer within the budget', async () => {
  const { body, elapsed } = await timedAnswer('quem mais trabalhou em erro de login?');
  expect(body.totals.people).toHaveLength(1);
  expect(elapsed).toBeLessThan(BUDGET_MS);
});

test.each([
  ['a board and a status', 'quais tarefas entregues no quadro sprint 3?'],
  ['a board, a status and a topic', 'quais tarefas de nota fiscal entregues no quadro sprint 3?'],
  ['hours on a board', 'quantas horas no quadro sprint 3?'],
  ['hours in a year', 'quantas horas em 2025?'],
  ['a status over the whole company', 'quais tarefas entregues?'],
  ['tasks on a board', 'quais tarefas do quadro sprint 3?'],
])('%s answers within the budget', async (_name, question) => {
  const { body, elapsed } = await timedAnswer(question);
  expect(body.matchCount).toBeGreaterThan(200);
  expect(elapsed).toBeLessThan(BUDGET_MS);
});
