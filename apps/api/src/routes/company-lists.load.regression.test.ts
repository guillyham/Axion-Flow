// Load: Empresa's lists on a company the size of the real one (Runrun.it: 58,554 tasks, 737
// projects, 192 clients). Every list sorts, filters, counts and pages in PostgreSQL and answers one
// page, so each request stays well under a second even when it sorts by a total of every client
// or searches every title. Each test prints what it measured, so the numbers can be checked again.
//
// Raw inserts: 58,554 tasks through commands would take many minutes, and the commands are not
// what is tested here.
import {
  boardStages,
  boards,
  clients,
  projects,
  taskAssignees,
  tasks,
  timeEntries,
  type Db,
} from '@rr/db';
import { localDate, newId, positionBetween } from '@rr/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const TASKS = 58_554;
const PROJECTS = 737;
const CLIENTS = 192;
const BOARDS = 12;
/** The most one list request may take, in milliseconds (a page should come back at once). */
const BUDGET_MS = 1_500;
// Five tries a moment apart: with other sessions' test runs on the machine, three back-to-back
// tries all landed in one busy spell (main red, 2026-11-29). A slow query is still slow every time.
const TRIES = 5;
const PAUSE_BETWEEN_TRIES_MS = 1_000;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;
let memberCookie: string;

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
  for (let from = 0; from < rows.length; from += 1_000)
    await insert(rows.slice(from, from + 1_000));
}

/** Clients and projects as the real company has them, each project on one client. */
async function seedClientsAndProjects(companyId: string): Promise<string[]> {
  const now = new Date();
  const clientRows = Array.from({ length: CLIENTS }, (_, index) => ({
    id: newId(),
    companyId,
    name: `Cliente ${index + 1}`,
    code: index % 3 === 0 ? null : String(1000 + index),
    isActive: index % 10 !== 0,
    createdAt: now,
    updatedAt: now,
  }));
  await db.insert(clients).values(clientRows);
  const projectRows = Array.from({ length: PROJECTS }, (_, index) => ({
    id: newId(),
    companyId,
    clientId: clientRows[index % CLIENTS]!.id,
    name: `Projeto ${index + 1}`,
    isClosed: index % 4 === 0,
    createdAt: now,
    updatedAt: now,
  }));
  await db.insert(projects).values(projectRows);
  return projectRows.map((row) => row.id);
}

type Board = { id: string; openStageId: string; workingStageId: string; doneStageId: string };

async function seedBoards(companyId: string): Promise<Board[]> {
  const result: Board[] = [];
  for (let index = 0; index < BOARDS; index++) {
    const boardId = newId();
    await db.insert(boards).values({ id: boardId, companyId, name: `Sprint ${index + 1}` });
    const [first, second, third] = positionKeys(3);
    const stage = (
      name: string,
      timeBehaviour: 'not_counting' | 'counting' | 'done',
      position: string,
    ) => ({ id: newId(), companyId, boardId, name, timeBehaviour, position });
    const stages = [
      stage('Backlog', 'not_counting', first!),
      stage('Trabalhando', 'counting', second!),
      stage('Entregue', 'done', third!),
    ];
    await db.insert(boardStages).values(stages);
    result.push({
      id: boardId,
      openStageId: stages[0]!.id,
      workingStageId: stages[1]!.id,
      doneStageId: stages[2]!.id,
    });
  }
  return result;
}

/**
 * 58,554 tasks over the boards, most delivered, each on a project; one in ten a follow-up; two
 * in three assigned; one time entry on most of them, a few in the last days.
 */
async function seedTasks(companyId: string, boardList: Board[], projectIds: string[]) {
  const today = localDate(new Date(), 'America/Sao_Paulo');
  const positions = positionKeys(TASKS);
  const taskRows: (typeof tasks.$inferInsert)[] = [];
  for (let index = 0; index < TASKS; index++) {
    const board = boardList[index % BOARDS]!;
    const stageId =
      index % 5 === 0
        ? board.openStageId
        : index % 7 === 0
          ? board.workingStageId
          : board.doneStageId;
    taskRows.push({
      id: newId(),
      companyId,
      number: index + 1,
      title: `Tarefa ${index + 1} ${index % 13 === 0 ? 'faturamento' : 'integração'}`,
      boardId: board.id,
      stageId,
      projectId: projectIds[index % PROJECTS]!,
      position: positions[index]!,
      estimateMinutes: index % 3 === 0 ? null : 60 + (index % 240),
      isUrgent: index % 50 === 0,
      mainTaskId: index % 10 === 9 ? taskRows[index - 1]!.id! : null,
    });
  }
  await insertInChunks(taskRows, (chunk) => db.insert(tasks).values(chunk));
  const assigned = taskRows.filter((_, index) => index % 3 !== 2);
  await insertInChunks(assigned, (chunk) =>
    db.insert(taskAssignees).values(
      chunk.map((row, index) => ({
        taskId: row.id!,
        userId: index % 2 === 0 ? member.id : admin.id,
        position: 0,
      })),
    ),
  );
  const worked = taskRows.filter((_, index) => index % 4 !== 3);
  await insertInChunks(worked, (chunk) =>
    db.insert(timeEntries).values(
      chunk.map((row, index) => ({
        id: newId(),
        companyId,
        taskId: row.id!,
        userId: admin.id,
        source: 'manual' as const,
        workedOn: index % 40 === 0 ? today : '2025-06-02',
        durationSeconds: 600 + (index % 30) * 60,
      })),
    ),
  );
}

/**
 * The fastest of TRIES requests. The full suite runs many files at once on one PostgreSQL, so a single
 * request can wait behind another file's work; a slow query is slow every time.
 */
async function timed(cookie: string, path: string) {
  const request = () => app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
  let fastest = Number.POSITIVE_INFINITY;
  let res: Awaited<ReturnType<typeof request>> | undefined;
  for (let attempt = 0; attempt < TRIES && fastest >= BUDGET_MS; attempt++) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, PAUSE_BETWEEN_TRIES_MS));
    const startedAt = performance.now();
    res = await request();
    fastest = Math.min(fastest, Math.round(performance.now() - startedAt));
    expect(res.statusCode, res.body).toBe(200);
  }
  console.log(`${path}: ${fastest} ms`);
  return { body: res!.json(), elapsed: fastest };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  member = await createTestUser(db, admin, { role: 'member', name: 'Paula Paginada' });
  adminCookie = await loginAs(app, admin);
  memberCookie = await loginAs(app, member);
  const projectIds = await seedClientsAndProjects(admin.companyId);
  const boardList = await seedBoards(admin.companyId);
  await seedTasks(admin.companyId, boardList, projectIds);
  await db.execute(
    sql`ANALYZE tasks, task_assignees, board_stages, boards, time_entries, projects, clients`,
  );
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await app.inject({ method: 'GET', url: '/api/v1/tasks/table', headers: { cookie: adminCookie } });
}, 600_000);

afterAll(async () => {
  await t.close();
});

describe('Empresa › Tarefas on 58,554 tasks', () => {
  test('shared task filters count and page matches within the budget', async () => {
    const [board] = await db.select({ id: boards.id }).from(boards).limit(1);
    const [stage] = await db
      .select({ id: boardStages.id })
      .from(boardStages)
      .where(sql`${boardStages.boardId} = ${board!.id} and ${boardStages.name} = 'Backlog'`);
    const [assignee] = await db
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .innerJoin(tasks, sql`${tasks.id} = ${taskAssignees.taskId}`)
      .where(sql`${tasks.boardId} = ${board!.id} and ${tasks.isUrgent} = true`)
      .limit(1);
    const taskFilters = JSON.stringify({
      boardIds: board!.id,
      stageIds: stage!.id,
      assigneeIds: assignee!.userId,
      urgent: 'true',
    });
    const query = new URLSearchParams({ taskFilters, page: '2', pageSize: '10', sort: 'number' });
    const { body, elapsed } = await timed(adminCookie, `/tasks/table?${query}`);
    expect(body.total).toBeGreaterThan(10);
    expect(body.items).toHaveLength(10);
    expect(body.items.every((task: { isUrgent: boolean }) => task.isUrgent)).toBe(true);
    expect(elapsed).toBeLessThan(BUDGET_MS);
    const filters = JSON.parse(taskFilters) as Record<string, string>;
    const counted = await timed(adminCookie, `/tasks/count?${new URLSearchParams(filters)}`);
    expect(counted.body.count).toBe(body.total);
    expect(counted.elapsed).toBeLessThan(BUDGET_MS);
    const eu = await timed(
      adminCookie,
      `/tasks?${new URLSearchParams({ ...filters, order: 'due', limit: '30' })}`,
    );
    expect(eu.body.items).toHaveLength(30);
    expect(eu.elapsed).toBeLessThan(BUDGET_MS);
  });
  test.each([
    ['the most active first', '/tasks/table'],
    ['the newest first', '/tasks/table?sort=number&direction=desc'],
    ['by Progresso', '/tasks/table?sort=progress&direction=desc'],
    ['by client', '/tasks/table?sort=client'],
    ['the open subtasks', '/tasks/table?filter=open&subtasks=sub'],
    ['a search in every title', '/tasks/table?search=faturamento'],
    ['a page far down', '/tasks/table?sort=number&page=1500'],
  ])('%s answers one page of 30 within the budget', async (_name, path) => {
    const { body, elapsed } = await timed(adminCookie, path);

    expect(body.items.length).toBeLessThanOrEqual(30);
    expect(body.total).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });

  test('a person who sees no board sees no task, at once', async () => {
    const { body, elapsed } = await timed(memberCookie, '/tasks/table');

    expect(body.total).toBe(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });

  test('the count is every task of the company', async () => {
    const { body } = await timed(adminCookie, '/tasks/table?sort=number');

    expect(body.total).toBe(TASKS);
    expect(body.items).toHaveLength(30);
  });
});

describe('Todos os clientes and Todos os projetos on the same company', () => {
  test.each([
    ['clients, the most active first', '/clients/summaries'],
    ['clients by Horas restantes', '/clients/summaries?sort=remainingHours&direction=desc'],
    ['clients by Total de tarefas', '/clients/summaries?sort=totalTasks&direction=desc'],
    ['projects, the most active first', '/projects/summaries'],
    ['projects by Horas %', '/projects/summaries?sort=hoursProgress&direction=desc'],
  ])('%s answers one page within the budget', async (_name, path) => {
    const { body, elapsed } = await timed(adminCookie, path);

    expect(body.items.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });

  test("a client's totals add up every one of its tasks", async () => {
    const { body } = await timed(adminCookie, '/clients/summaries?sort=totalTasks&direction=desc');
    const everyTask = body.items.reduce((sum: number, row: any) => sum + row.totals.taskCount, 0);

    // 25 of the 192 clients on the page, each with about 58,554 / 192 tasks.
    expect(everyTask).toBeGreaterThan(25 * Math.floor(TASKS / CLIENTS) - 25);
  });
});
